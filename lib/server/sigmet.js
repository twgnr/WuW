// SIGMETs weltweit vom US-Flugwetterdienst (aviationweather.gov, ohne Schlüssel): internationale
// SIGMETs aller Wetterdienste und die US-Inlands-SIGMETs samt Convective SIGMETs in einer Liste.
// Der Endpunkt /sigmet vereint beides; fällt er aus, werden die älteren Endpunkte /isigmet und
// /airsigmet zusammengeführt. Die Seite speichert selbst 3 min zwischen – wir fragen alle 5 min.
import { cached, fetchWithTimeout, mark } from './sources.js';
import { L } from '../i18n-core.js';

const AWC = 'https://aviationweather.gov/api/data';
const r3 = (v) => Math.round(v * 1000) / 1000;
const NM = 1852;

// Leere Antwort (HTTP 204) heißt „gerade keine“, nicht Fehler.
async function awc(path) {
  const text = await fetchWithTimeout(`${AWC}/${path}`, { as: 'text', timeout: 30000 });
  if (!text.trim()) return [];
  const j = JSON.parse(text);
  if (!Array.isArray(j)) throw new Error(j?.error ?? L('unerwartetes Format', 'unexpected format'));
  return j;
}

// Gefahrencode vereinheitlichen; zur Not aus dem Rohtext.
function hazardCode(h, raw) {
  const u = String(h ?? '').toUpperCase();
  if (/^CONV/.test(u)) return 'CONV';
  if (/^(TS|TSGR)$/.test(u)) return 'TS';
  if (/^(TURB|MTW|ICE|VA|TC|DS|SS)$/.test(u)) return u;
  if (/RDOACT|RADIOACT/.test(u) || /RDOACT CLD/.test(raw)) return 'RDOACT';
  if (/ASH/.test(u) || /\bVA CLD\b|VOLCANIC ASH/.test(raw)) return 'VA';
  if (/\bTC\b/.test(raw)) return 'TC';
  if (/\bEMBD TS|FRQ TS|OBSC TS|SQL TS|\bTS\b/.test(raw)) return 'TS';
  return u || 'OTHER';
}

// Längen stetig machen, damit Flächen über die Datumsgrenze nicht um die Erde laufen.
function unwrap(ring) {
  const out = [];
  let prev = null;
  for (const [lon0, lat] of ring) {
    let lon = lon0;
    if (prev != null) { while (lon - prev > 180) lon -= 360; while (lon - prev < -180) lon += 360; }
    out.push([r3(lon), r3(lat)]);
    prev = lon;
  }
  return out;
}

// Koordinaten der Quelle: [{lon,lat}, …] oder [[{lon,lat}, …], …] (mehrere Teilflächen).
function geometry(coords, raw) {
  const polys = [], lines = [], circles = [];
  if (!Array.isArray(coords) || !coords.length) return { polys, lines, circles };
  const rings = Array.isArray(coords[0]) ? coords : [coords];
  for (const r of rings) {
    const pts = [];
    for (const c of r) {
      const lon = Number(c?.lon), lat = Number(c?.lat);
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90) continue;
      const last = pts.at(-1);
      if (last && last[0] === lon && last[1] === lat) continue; // doppelte Punkte
      pts.push([lon, lat]);
    }
    const ring = unwrap(pts);
    const closed = ring.length > 2 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1];
    const open = closed ? ring.slice(0, -1) : ring;
    if (open.length >= 3) polys.push(open);
    else if (open.length === 2) lines.push(open);
    else if (open.length === 1) {
      // Einzelpunkt, z. B. „WI 30NM OF N1234 E05678“; sonst 20 NM als Anhalt
      const m = raw.match(/WI\s+(\d+)\s*(NM|KM)\s+OF/);
      const rad = m ? Number(m[1]) * (m[2] === 'KM' ? 1000 : NM) : 20 * NM;
      circles.push([open[0][0], open[0][1], Math.round(rad)]);
    }
  }
  return { polys, lines, circles };
}

const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

// Ein Eintrag des Endpunkts /sigmet bzw. /isigmet
function fromSigmet(x, now) {
  const raw = String(x.rawSigmet ?? '').trim();
  const to = num(x.validTimeTo) != null ? x.validTimeTo * 1000 : null;
  if (to != null && to < now) return null;
  const geo = geometry(x.coords, raw);
  if (!geo.polys.length && !geo.lines.length && !geo.circles.length) return null;
  const hazard = hazardCode(x.hazard, raw);
  const qual = String(x.qualifier ?? '').trim();
  // Bei Vulkanasche steht im Qualifier der Vulkan: „ERUPTION MT SANGAY“, „CLD MT VOLCAN PURACE“
  const volcano = hazard === 'VA' && !/^(SEV|EMBD|FRQ|OCNL|OBSC|ISOL|SQL|HVY)\b/.test(qual)
    ? qual.replace(/^(ERUPTION|CLD|CLOUD)\s+/, '').replace(/^(MT|MOUNT|VOLCAN|VOLCANO)\s+/, '').replace(/^(VOLCAN|VOLCANO)\s+/, '').trim() || null
    : null;
  return {
    id: [x.icaoId, x.firId, x.seriesId, x.validTimeFrom].join(':'),
    office: x.icaoId ?? '', fir: x.firId ?? '', firName: String(x.firName ?? '').replace(new RegExp(`^${x.firId}\\s+`), ''),
    series: String(x.seriesId ?? '').trim(), type: x.sigmetType ?? null,
    hazard, qual: volcano ? null : qual || null, volcano,
    from: num(x.validTimeFrom) != null ? x.validTimeFrom * 1000 : null, to,
    base: num(x.base), top: num(x.top),
    dir: x.dir && x.dir !== '-' ? String(x.dir) : null, spd: num(x.spd), chng: x.chng || null,
    issued: Date.parse(x.issueTime ?? x.receiptTime ?? '') || null,
    domestic: /^WSUS\d/.test(raw), // US-Inlandsformat (SIGMET bzw. Convective SIGMET)
    ...geo, raw,
  };
}

// Ein Eintrag des älteren Endpunkts /airsigmet (nur Rückfall)
function fromAirSigmet(x, now) {
  if (x.airSigmetType && !/SIGMET/i.test(x.airSigmetType)) return null; // AIRMETs gehören nicht dazu
  const raw = String(x.rawAirSigmet ?? '').trim();
  return fromSigmet({
    icaoId: x.icaoId, firId: 'USA', firName: 'USA', seriesId: x.seriesId ?? x.alphaChar, sigmetType: null,
    hazard: /CONVECTIVE/i.test(x.airSigmetType ?? '') || /CONVECTIVE SIGMET/.test(raw) ? 'CONV' : x.hazard,
    qualifier: null, validTimeFrom: x.validTimeFrom, validTimeTo: x.validTimeTo,
    base: x.altitudeLow1 ?? x.altitudeLow2, top: x.altitudeHi2 ?? x.altitudeHi1,
    dir: x.movementDir != null ? String(x.movementDir) : null, spd: x.movementSpd, chng: null,
    issueTime: x.creationTime ?? x.receiptTime, coords: x.coords, rawSigmet: raw,
  }, now);
}

export function sigmets() {
  return cached('sigmet', 5 * 60_000, async () => {
    const now = Date.now();
    let list = [], via = 'sigmet';
    try {
      list = (await awc('sigmet?format=json')).map((x) => fromSigmet(x, now));
    } catch (err) {
      // Rückfall: beide älteren Endpunkte
      const [i, a] = await Promise.allSettled([awc('isigmet?format=json'), awc('airsigmet?format=json')]);
      if (i.status === 'rejected' && a.status === 'rejected') {
        mark('sigmet', false, err.message);
        throw err;
      }
      via = 'isigmet/airsigmet';
      list = [
        ...(i.status === 'fulfilled' ? i.value.map((x) => fromSigmet(x, now)) : []),
        ...(a.status === 'fulfilled' ? a.value.map((x) => fromAirSigmet(x, now)) : []),
      ];
    }
    const byId = new Map();
    for (const s of list) if (s && !byId.has(s.id)) byId.set(s.id, s);
    const out = [...byId.values()];
    // Vorhersage-Lage zum Ende der Gültigkeit: gleicher Text, Serie mit angehängtem „F“ (Vulkanasche, Tropensturm)
    const raws = new Map(out.map((s) => [`${s.fir}:${s.series}:${s.raw}`, s]));
    for (const s of out) s.fpos = /F$/.test(s.series) && raws.has(`${s.fir}:${s.series.slice(0, -1)}:${s.raw}`);
    out.sort((a, b) => (a.from ?? 0) - (b.from ?? 0));
    const va = out.filter((s) => s.hazard === 'VA' && !s.fpos).length;
    mark('sigmet', true, L(
      `${out.length} SIGMETs${va ? `, ${va} Vulkanasche` : ''}${via !== 'sigmet' ? ` (über ${via})` : ''}`,
      `${out.length} SIGMETs${va ? `, ${va} volcanic ash` : ''}${via !== 'sigmet' ? ` (via ${via})` : ''}`,
    ));
    return out;
  }, { swr: true });
}
