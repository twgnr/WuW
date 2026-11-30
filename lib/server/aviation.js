// Luftfahrt-Zusatzdaten: Flugroute und Flugzeugfoto (adsbdb) sowie Flugwetter an Flughäfen
// (METAR des US-Flugwetterdienstes aviationweather.gov). Alle Quellen ohne Schlüssel.
import { gunzipSync } from 'node:zlib';
import { cached, fetchWithTimeout, mark } from './sources.js';
import { L } from '../i18n-core.js';

// ───────────────────────── Route und Foto (adsbdb) ─────────────────────────
// adsbdb ist ein freies Gemeinschaftsprojekt: Routen gehören zum Rufzeichen, nicht zum einzelnen
// Flug, und können veraltet sein. Antworten werden lange gespeichert, auch „unbekannt“.

const ADSBDB = 'https://api.adsbdb.com/v0';

async function adsbdb(path) {
  try {
    return await fetchWithTimeout(`${ADSBDB}/${path}`, { timeout: 10000 });
  } catch (err) {
    if (/HTTP 404/.test(err.message)) return null; // unbekannt – kein Fehler der Quelle
    throw err;
  }
}

const airport = (a) => a && ({
  icao: a.icao_code ?? null, iata: a.iata_code ?? null, name: a.name ?? '', city: a.municipality ?? '',
  country: a.country_name ?? '', lat: a.latitude, lon: a.longitude,
});

export function flightRoute(callsign) {
  const cs = String(callsign).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
  if (cs.length < 3) throw Object.assign(new Error(L('Rufzeichen zu kurz', 'Callsign too short')), { status: 400 });
  return cached(`route:${cs}`, 12 * 60 * 60_000, async () => {
    try {
      const j = await adsbdb(`callsign/${cs}`);
      mark('adsbdb', true);
      const r = j?.response?.flightroute;
      if (!r?.origin || !r?.destination) return { callsign: cs, known: false };
      return {
        callsign: cs, known: true,
        airline: r.airline?.name ?? null,
        flight: r.callsign_iata ?? null,
        origin: airport(r.origin), destination: airport(r.destination),
      };
    } catch (err) {
      mark('adsbdb', false, err.message);
      throw err;
    }
  });
}

export function aircraftInfo(hex) {
  const id = String(hex).toUpperCase().replace(/[^0-9A-F]/g, '').slice(0, 6);
  if (id.length !== 6) throw Object.assign(new Error(L('ICAO-Adresse ungültig', 'Invalid ICAO address')), { status: 400 });
  return cached(`aircraft:${id}`, 24 * 60 * 60_000, async () => {
    try {
      const j = await adsbdb(`aircraft/${id}`);
      mark('adsbdb', true);
      const a = j?.response?.aircraft;
      if (!a) return { id, known: false };
      const https = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null);
      return {
        id, known: true,
        type: [a.manufacturer, a.type].filter(Boolean).join(' ') || null,
        icaoType: a.icao_type ?? null,
        reg: a.registration ?? null,
        owner: a.registered_owner ?? null,
        country: a.registered_owner_country_name ?? null,
        photo: https(a.url_photo),
        thumb: https(a.url_photo_thumbnail),
      };
    } catch (err) {
      mark('adsbdb', false, err.message);
      throw err;
    }
  });
}

// ───────────────────────── Flughäfen mit METAR ─────────────────────────
// aviationweather.gov legt alle aktuellen METAR-Meldungen der Welt als eine Datei ab (minütlich
// erneuert, gzip, etwa 1 MB). Dazu einmal am Tag das Stationsverzeichnis für die Namen.

function parseCsvLine(line) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

function stationNames() {
  return cached('stations', 24 * 60 * 60_000, async () => {
    const buf = await fetchWithTimeout('https://aviationweather.gov/data/cache/stations.cache.json.gz', { as: 'buffer', timeout: 45000 });
    const list = JSON.parse((buf[0] === 0x1f ? gunzipSync(buf) : buf).toString('utf8'));
    const names = new Map();
    for (const s of list) if (s.icaoId) names.set(s.icaoId, { name: s.site ?? '', country: s.country ?? '', iata: s.iataId ?? null });
    return names;
  }, { swr: true });
}

const num = (v) => (v === '' || v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null);

export function metars() {
  return cached('metars', 10 * 60_000, async () => {
    try {
      const [buf, names] = await Promise.all([
        fetchWithTimeout('https://aviationweather.gov/data/cache/metars.cache.csv.gz', { as: 'buffer', timeout: 45000 }),
        stationNames().then((r) => r.data).catch(() => new Map()),
      ]);
      const text = (buf[0] === 0x1f ? gunzipSync(buf) : buf).toString('utf8');
      const lines = text.split(/\r?\n/).filter(Boolean);
      const headerAt = lines.findIndex((l) => l.startsWith('raw_text,'));
      if (headerAt < 0) throw new Error(L('unerwartetes Format', 'unexpected format'));
      const head = parseCsvLine(lines[headerAt]);
      const col = (n) => head.indexOf(n);
      const i = {
        raw: col('raw_text'), id: col('station_id'), time: col('observation_time'), lat: col('latitude'), lon: col('longitude'),
        temp: col('temp_c'), dew: col('dewpoint_c'), wdir: col('wind_dir_degrees'), wspd: col('wind_speed_kt'), gust: col('wind_gust_kt'),
        vis: col('visibility_statute_mi'), alt: col('altim_in_hg'), slp: col('sea_level_pressure_mb'), wx: col('wx_string'),
        cat: col('flight_category'), elev: col('elevation_m'),
      };
      // Mehrere Wolkenschichten tragen denselben Spaltennamen.
      const skyCols = head.flatMap((h, k) => (h === 'sky_cover' ? [k] : []));
      const list = [];
      for (const line of lines.slice(headerAt + 1)) {
        const c = parseCsvLine(line).map((v) => (v === 'null' ? '' : v));
        const lat = num(c[i.lat]), lon = num(c[i.lon]);
        const id = c[i.id];
        if (lat == null || lon == null || !id) continue;
        const sky = skyCols.map((k) => [c[k], num(c[k + 1])]).filter(([cov]) => cov);
        const st = names.get(id);
        // Kompakt: wird als Ganzes an den Browser geschickt (einige Tausend Stationen).
        list.push({
          id, name: st?.name ?? '', iata: st?.iata ?? null, lat, lon, cat: c[i.cat] || null, time: c[i.time],
          raw: c[i.raw], temp: num(c[i.temp]), dew: num(c[i.dew]), wdir: c[i.wdir] === 'VRB' ? 'VRB' : num(c[i.wdir]),
          wspd: num(c[i.wspd]), gust: num(c[i.gust]), vis: c[i.vis] || null, qnh: num(c[i.alt]) != null ? Math.round(num(c[i.alt]) * 33.8639) : null, slp: num(c[i.slp]),
          wx: c[i.wx] || null, sky, elev: num(c[i.elev]),
        });
      }
      mark('metar', true, L(`${list.length} Stationen`, `${list.length} stations`));
      return list;
    } catch (err) {
      mark('metar', false, err.message);
      throw err;
    }
  }, { swr: true });
}
