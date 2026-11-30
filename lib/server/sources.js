// Datenquellen: Abruf, Zwischenspeicher, Vereinheitlichung.
// Jede Quelle meldet ihren Zustand an `health`, damit die Oberfläche anzeigen kann, was gerade läuft.
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { L } from '../i18n-core.js';

export const UA = 'WhatsUpWorld/0.1 (lokale Lagebild-App)';

// Zustand an globalThis: Next lädt Module bei Änderungen neu und bündelt Routen getrennt.
export const shared = (globalThis.__wuw ??= { health: {}, cache: new Map(), geoQueue: Promise.resolve() });

export const health = shared.health;

export function mark(source, ok, info) {
  const h = (health[source] ??= { ok: null, lastOk: null, lastError: null, error: null });
  if (ok) { h.ok = true; h.lastOk = Date.now(); h.error = null; }
  else { h.ok = false; h.lastError = Date.now(); h.error = String(info ?? L('Fehler', 'Error')); }
  if (ok && info) h.info = info;
}

export async function fetchWithTimeout(url, { timeout = 15000, headers = {}, as = 'json' } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*', ...headers }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (as === 'buffer') return Buffer.from(await res.arrayBuffer());
    return as === 'text' ? await res.text() : await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Speicher mit Laufzeit, gemeinsamen laufenden Anfragen und Rückfall auf veraltete Daten.
// swr: abgelaufene Daten sofort liefern und im Hintergrund erneuern (für gedrosselte Quellen).
// Nach einem Fehlschlag wird die Quelle eine Weile (höchstens RETRY_MAX) nicht erneut gefragt:
// so lange gibt es die alten Daten oder denselben Fehler, statt die Quelle mit Abrufen zu fluten.
const cache = shared.cache;
const RETRY_MAX = 2 * 60_000;
// keep: wie lange der Eintrag nach dem Laden mindestens im Speicher bleibt (für den Rückfall).
export async function cached(key, ttlMs, loader, { swr = false, keep = null } = {}) {
  const hit = cache.get(key);
  const now = Date.now();
  const has = hit != null && hit.t > 0;
  if (has && now - hit.t < ttlMs) return { data: hit.data, stale: false, age: now - hit.t };
  const cooling = hit?.failT != null && now - hit.failT < Math.min(hit.ttl || ttlMs, RETRY_MAX);
  if (has && (swr || cooling)) {
    if (swr && !hit.pending && !cooling) cached(key, 0, loader).catch(() => {});
    return { data: hit.data, stale: true, age: now - hit.t, ...(hit.error ? { error: hit.error } : {}) };
  }
  if (hit?.pending) return hit.pending;
  if (cooling && hit.err) throw hit.err;
  // Die Hintergrund-Erneuerung ruft mit ttl 0 – Laufzeit und swr vom Eintrag übernehmen
  const ttl = ttlMs || hit?.ttl || 0;
  // Standard: mindestens die Laufzeit und 30 min; swr-Quellen einen Tag als Rückfall bei Störungen
  const hold = keep ?? hit?.hold ?? (swr ? Math.max(24 * 3600_000, 2 * ttl) : Math.max(30 * 60_000, ttl));
  const meta = { ttl, hold };
  const pending = (async () => {
    try {
      const data = await loader();
      cache.set(key, { t: Date.now(), data, ...meta });
      return { data, stale: false, age: 0 };
    } catch (err) {
      const failT = Date.now();
      if (has) {
        cache.set(key, { ...hit, ...meta, pending: null, failT, error: err.message });
        return { data: hit.data, stale: true, age: failT - hit.t, error: err.message };
      }
      cache.set(key, { t: 0, data: null, ...meta, failT, err, error: err.message });
      throw err;
    }
  })();
  cache.set(key, { ...(hit ?? { t: 0, data: null }), ...meta, pending });
  return pending;
}

// Alte Einträge regelmäßig entfernen, damit der Speicher bei vielen Kamerapositionen nicht wächst –
// aber nicht vor Ablauf ihrer Haltezeit (sonst würden lange Laufzeiten und der Rückfall ausgehebelt).
shared.sweep ??= setInterval(() => {
  const now = Date.now();
  for (const [k, v] of cache) {
    if (v.pending) continue;
    if (now - (v.t || v.failT || 0) > (v.hold ?? 30 * 60_000)) cache.delete(k);
  }
}, 5 * 60_000).unref();

// ───────────────────────── Satelliten ─────────────────────────

// CelesTrak aktualisiert alle zwei Stunden und sperrt Clients, die häufiger laden.
// Deshalb: Plattenspeicher mit zwei Stunden Laufzeit.
export const SAT_GROUPS = {
  stations: L('Raumstationen', 'Space stations'),
  visual: L('Hellste', 'Brightest'),
  'gps-ops': 'GPS',
  galileo: 'Galileo',
  glo: 'GLONASS',
  beidou: 'BeiDou',
  weather: L('Wetter', 'Weather'),
  resource: L('Erdbeob.', 'Earth obs.'),
  geo: L('Geostationär', 'Geostationary'),
  military: L('Militär', 'Military'),
  starlink: 'Starlink',
  oneweb: 'OneWeb',
};

const TLE_TTL = 2 * 60 * 60_000;

// Bahnelemente als OMM (CSV). Das alte TLE-Format kennt keine Katalognummern ab 100000 – solche
// Objekte fehlen darin, und CelesTrak verlangt für neue Abfragen CSV/JSON. Satellite.js rechnet mit
// json2satrec direkt aus diesen Feldern (Reihenfolge = OMM_KEYS).
export const OMM_KEYS = ['OBJECT_ID', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER',
  'MEAN_ANOMALY', 'NORAD_CAT_ID', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT'];

// Antwort: { keys, rows: [[Name, …Werte in der Reihenfolge von keys]] } – kompakt wie die TLE vorher.
export function satellites(cacheDir, group) {
  if (!Object.hasOwn(SAT_GROUPS, group)) throw Object.assign(new Error(L('Unbekannte Gruppe', 'Unknown group')), { status: 400 });
  mkdirSync(cacheDir, { recursive: true });
  const file = join(cacheDir, `celestrak-${group}.csv`);
  return cached(`sats:${group}`, TLE_TTL, async () => {
    let text = null;
    if (existsSync(file) && Date.now() - statSync(file).mtimeMs < TLE_TTL) {
      text = readFileSync(file, 'utf8');
    } else {
      try {
        text = await fetchWithTimeout(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=csv`, { as: 'text', timeout: 30000 });
        if (!/^OBJECT_NAME,/.test(text)) throw new Error(text.slice(0, 120) || L('Leere Antwort', 'Empty response'));
        writeFileSync(file, text);
        mark('celestrak', true, L(`Gruppe ${group}`, `Group ${group}`));
      } catch (err) {
        mark('celestrak', false, err.message);
        if (existsSync(file)) text = readFileSync(file, 'utf8'); // lieber alt als gar nichts
        else throw err;
      }
    }
    return { keys: OMM_KEYS, rows: parseOmmCsv(text) };
  });
}

// CSV nach RFC 4180 (Namen können Kommas in Anführungszeichen enthalten)
function parseOmmCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (ch === '"') quoted = false; else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field.trim()); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim()); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field.trim());
  if (row.some((f) => f !== '')) rows.push(row);
  const [head, ...body] = rows;
  if (!head) return [];
  const col = Object.fromEntries(head.map((h, k) => [h, k]));
  const iName = col.OBJECT_NAME;
  return body
    .filter((r) => r[col.EPOCH] && r[col.MEAN_MOTION] && r[col.NORAD_CAT_ID])
    .map((r) => [r[iName] ?? '', ...OMM_KEYS.map((k) => r[col[k]] ?? '')]);
}

// ───────────────────────── Erdbeben ─────────────────────────

// Zwei Quellen: USGS (weltweit, alle Magnituden in den USA) und das Europäisch-Mediterrane
// Seismologische Zentrum EMSC (weltweit, in Europa auch viele kleine Beben). Beide werden
// getrennt abgerufen und zwischengespeichert – fällt eine aus, liefert die andere weiter.
// Dubletten: gleiche Zeit ±60 s und weniger als 100 km Abstand → ein Ereignis. Angaben (Magnitude,
// Ort, Herd) kommen von der regional maßgeblichen Quelle: Europa/Mittelmeer EMSC, sonst USGS.

const QUAKE_DT = 60_000;
const QUAKE_KM = 100;
// EMSC-Beben ohne USGS-Gegenstück: in Europa ab M 2,0, anderswo ab M 2,5 (wie der USGS-Feed)
const EMSC_MIN_EU = 2.0;
const EMSC_MIN = 2.5;
// EMSC-Ereignistypen für Sprengungen in Steinbrüchen und Bergwerken: keine Erdbeben
const EMSC_SKIP = new Set(['km', 'sm', 'qb', 'sb']);

// Euro-Mediterraner Raum (grob das Zuständigkeitsgebiet des EMSC): Island bis Kaukasus, Nordafrika bis Nordkap
const euroMed = (lat, lon) => lat >= 27 && lat <= 72 && lon >= -32 && lon <= 50;

function kmBetween(a, b) {
  const r = Math.PI / 180;
  const s = Math.sin(((b.lat - a.lat) * r) / 2) ** 2
    + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(s)));
}

// EMSC schreibt die Regionen in Großbuchstaben („CENTRAL ITALY“) – lesbarer als „Central Italy“.
function titleCase(s) {
  if (!s) return null;
  return s.toLowerCase().replace(/[a-zà-ÿ]+/g, (w, i) => (i > 0 && (w === 'of' || w === 'the' || w === 'and') ? w : w[0].toUpperCase() + w.slice(1)));
}

function usgsQuakes(week) {
  return cached(week ? 'quakes:usgs:week' : 'quakes:usgs', week ? 10 * 60_000 : 60_000, async () => {
    try {
      const j = await fetchWithTimeout(`https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/${week ? 'all_week' : 'all_day'}.geojson`, { timeout: 30000 });
      const list = j.features.map((f) => ({
        id: f.id,
        mag: f.properties.mag,
        magType: f.properties.magType ?? null,
        place: f.properties.place,
        time: f.properties.time,
        url: f.properties.url,
        tsunami: f.properties.tsunami === 1,
        lon: f.geometry.coordinates[0],
        lat: f.geometry.coordinates[1],
        depth: f.geometry.coordinates[2],
      }));
      mark('usgs', true, L(`${list.length} Beben (${week ? '7 Tage' : '24 h'})`, `${list.length} quakes (${week ? '7 days' : '24 h'})`));
      return list;
    } catch (err) {
      mark('usgs', false, err.message);
      throw err;
    }
  });
}

function emscQuakes(week) {
  return cached(week ? 'quakes:emsc:week' : 'quakes:emsc', week ? 10 * 60_000 : 60_000, async () => {
    try {
      // Auf die Minute gerundet, damit wiederholte Abfragen gleich aussehen
      const start = new Date(Math.floor((Date.now() - (week ? 7 * 86400_000 : 86400_000)) / 60_000) * 60_000).toISOString().slice(0, 19);
      const j = await fetchWithTimeout(`https://www.seismicportal.eu/fdsnws/event/1/query?format=json&start=${start}&minmag=${EMSC_MIN_EU}&limit=20000`, { timeout: 30000 });
      if (!Array.isArray(j?.features)) throw new Error(L('unerwartete Antwort', 'unexpected response'));
      const list = [];
      for (const f of j.features) {
        const p = f.properties ?? {};
        if (EMSC_SKIP.has(p.evtype)) continue;
        const time = Date.parse(p.time);
        const lat = p.lat ?? f.geometry?.coordinates?.[1], lon = p.lon ?? f.geometry?.coordinates?.[0];
        if (!Number.isFinite(time) || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const unid = p.unid ?? f.id;
        list.push({
          id: unid,
          mag: p.mag ?? null,
          magType: p.magtype ?? null,
          place: titleCase(p.flynn_region),
          time,
          url: `https://www.seismicportal.eu/eventdetails.html?unid=${encodeURIComponent(unid)}`,
          lon, lat,
          depth: p.depth ?? (f.geometry?.coordinates?.[2] != null ? -f.geometry.coordinates[2] : null),
          agency: p.auth ?? null,
        });
      }
      mark('emsc', true, L(`${list.length} Beben (${week ? '7 Tage' : '24 h'})`, `${list.length} quakes (${week ? '7 days' : '24 h'})`));
      return list;
    } catch (err) {
      mark('emsc', false, err.message);
      throw err;
    }
  });
}

// Feste Kennung je Ereignis, auch wenn die zweite Quelle erst später dazukommt (sonst würde das
// Beben auf dem Globus neu angelegt und ein Alarm doppelt gemeldet). Schlüssel: „u:<USGS-ID>“, „e:<EMSC-ID>“.
const quakeIds = (shared.quakeIds ??= new Map());

function quakeId(u, e, primary) {
  const key = (s, id) => `${s}:${id}`;
  const known = (u && quakeIds.get(key('u', u.id))) ?? (e && quakeIds.get(key('e', e.id)));
  const id = known?.id ?? (primary === u ? u.id : `emsc_${e.id}`);
  const t = (primary ?? u ?? e).time;
  if (u) quakeIds.set(key('u', u.id), { id, t });
  if (e) quakeIds.set(key('e', e.id), { id, t });
  return id;
}

function mergeQuakes(usgs, emsc) {
  // Paare suchen: USGS nach Zeit sortiert, je EMSC-Beben das Zeitfenster per binärer Suche
  const us = [...usgs].sort((a, b) => a.time - b.time);
  const pairs = [];
  for (let k = 0; k < emsc.length; k++) {
    const e = emsc[k];
    let lo = 0, hi = us.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (us[m].time < e.time - QUAKE_DT) lo = m + 1; else hi = m; }
    for (let i = lo; i < us.length && us[i].time <= e.time + QUAKE_DT; i++) {
      const d = kmBetween(us[i], e);
      // Stärkere Beben in entlegenen Gebieten verorten die Dienste oft weiter auseinander:
      // ab M 4 bis 200 km, wenn die Magnituden nah beieinander liegen.
      const dm = Math.abs((us[i].mag ?? 0) - (e.mag ?? 0));
      const far = Math.min(us[i].mag ?? 0, e.mag ?? 0) >= 4 && dm <= 0.5 && d < 2 * QUAKE_KM;
      if (d < QUAKE_KM || far) pairs.push({ i, k, score: Math.abs(us[i].time - e.time) / QUAKE_DT + d / QUAKE_KM });
    }
  }
  // Jedes Beben höchstens einmal zuordnen, die besten Paare zuerst
  pairs.sort((a, b) => a.score - b.score);
  const uTaken = new Map(), eTaken = new Set();
  for (const p of pairs) {
    if (uTaken.has(p.i) || eTaken.has(p.k)) continue;
    uTaken.set(p.i, p.k); eTaken.add(p.k);
  }

  const out = [];
  // Kompakt halten (die Wochenliste hat Tausende Beben): Felder nur, wenn sie etwas sagen;
  // die Liste der Meldungen nur bei zwei Quellen – sonst setzt die Infoleiste sie aus source/url zusammen.
  const r3 = (v) => (v == null ? v : Math.round(v * 1000) / 1000);
  const r1 = (v) => (v == null ? v : Math.round(v * 10) / 10);
  const link = (source, q) => ({ source, url: q.url, mag: q.mag, magType: q.magType, place: q.place, ...(q.agency ? { agency: q.agency } : {}) });
  const build = (u, e) => {
    const primary = u && e ? (euroMed(e.lat, e.lon) ? e : u) : (u ?? e);
    const q = {
      id: quakeId(u, e, primary),
      mag: primary.mag ?? (primary === u ? e : u)?.mag ?? null,
      magType: primary.magType,
      place: primary.place ?? (primary === u ? e : u)?.place ?? null,
      time: primary.time,
      url: primary.url,
      lon: r3(primary.lon),
      lat: r3(primary.lat),
      depth: r1(primary.depth),
      source: primary === u ? 'USGS' : 'EMSC',
    };
    if (u?.tsunami) q.tsunami = true;
    if (primary === e && e.agency) q.agency = e.agency;
    if (u && e) q.links = [link(q.source, primary), link(primary === u ? 'EMSC' : 'USGS', primary === u ? e : u)];
    return q;
  };
  for (let i = 0; i < us.length; i++) out.push(build(us[i], uTaken.has(i) ? emsc[uTaken.get(i)] : null));
  for (let k = 0; k < emsc.length; k++) {
    if (eTaken.has(k)) continue;
    const e = emsc[k];
    // Ohne USGS-Gegenstück nur ab der regionalen Untergrenze
    if ((e.mag ?? 0) < (euroMed(e.lat, e.lon) ? EMSC_MIN_EU : EMSC_MIN)) continue;
    out.push(build(null, e));
  }
  return out.sort((a, b) => b.time - a.time);
}

// week: die letzten sieben Tage (für die Zeitreise), sonst die letzten 24 Stunden.
export function earthquakes(week = false) {
  return cached(week ? 'quakes:week' : 'quakes', week ? 10 * 60_000 : 60_000, async () => {
    const [u, e] = await Promise.allSettled([usgsQuakes(week), emscQuakes(week)]);
    if (u.status === 'rejected' && e.status === 'rejected') throw u.reason;
    // Kennungen älter als acht Tage vergessen
    const old = Date.now() - 8 * 86400_000;
    for (const [k, v] of quakeIds) if (v.t < old) quakeIds.delete(k);
    return mergeQuakes(u.status === 'fulfilled' ? u.value.data : [], e.status === 'fulfilled' ? e.value.data : []);
  });
}

// ───────────────────────── Naturereignisse (NASA EONET) ─────────────────────────

export function naturalEvents() {
  return cached('eonet', 15 * 60_000, async () => {
    try {
      const j = await fetchWithTimeout('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=30', { timeout: 30000 });
      const list = [];
      for (const e of j.events ?? []) {
        const g = e.geometry?.at(-1);
        if (!g) continue;
        let lon, lat;
        if (g.type === 'Point') [lon, lat] = g.coordinates;
        else if (g.type === 'Polygon') {
          const ring = g.coordinates[0];
          lon = ring.reduce((s, c) => s + c[0], 0) / ring.length;
          lat = ring.reduce((s, c) => s + c[1], 0) / ring.length;
        } else continue;
        list.push({
          id: e.id,
          title: e.title,
          cat: e.categories?.[0]?.id ?? 'other',
          catTitle: e.categories?.[0]?.title ?? L('Ereignis', 'Event'),
          date: g.date,
          lat,
          lon,
          track: (e.geometry ?? []).filter((x) => x.type === 'Point').map((x) => x.coordinates),
          link: e.sources?.[0]?.url ?? e.link,
        });
      }
      mark('eonet', true, L(`${list.length} Ereignisse`, `${list.length} events`));
      return list;
    } catch (err) {
      mark('eonet', false, err.message);
      throw err;
    }
  });
}

// ───────────────────────── Ortssuche (Nominatim) ─────────────────────────

// Nominatim erlaubt höchstens eine Anfrage pro Sekunde – Anfragen werden hintereinander gereiht.
export function geocode(q) {
  const key = `geo:${q.toLowerCase()}`;
  return cached(key, 24 * 60 * 60_000, () => {
    const job = shared.geoQueue.then(async () => {
      try {
        const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`;
        const j = await fetchWithTimeout(url, { headers: { 'Accept-Language': 'de' } });
        mark('nominatim', true);
        return j.map((r) => ({ name: r.display_name, lat: +r.lat, lon: +r.lon, bbox: r.boundingbox?.map(Number) }));
      } catch (err) {
        mark('nominatim', false, err.message);
        throw err;
      }
    });
    // Die Pause gilt nur für die nächste Anfrage, nicht für die Antwort dieser.
    shared.geoQueue = job.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 1100)));
    return job;
  });
}
