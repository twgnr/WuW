// Pegelstände der Bundeswasserstraßen: PEGELONLINE der Wasserstraßen- und Schifffahrtsverwaltung
// des Bundes (WSV), rund 750 Pegel mit Wasserstand, teils Abfluss und Wassertemperatur.
// Ohne Schlüssel, Lizenz DL-DE->Zero-2.0. Rohdaten, ungeprüft.
//
// Einordnung je Pegel nach den Kennwerten, die er hat:
// - Flüsse: MNW / MW / MHW (Mittel der Niedrig-, Tages-, Hochwasserstände), Hochwassermarken I–III,
//   HSW (höchster Schifffahrtswasserstand) und HHW (höchster bekannter Hochwasserstand).
// - Nordsee und Tideflüsse: Abstand zum mittleren Tidehochwasser (MThw); ab 1,5 m darüber spricht
//   das BSH von einer Sturmflut, ab 2,5 m von einer schweren, ab 3,5 m von einer sehr schweren.
// - Ostsee: Abstand zum Mittelwasser (MW); Sturmflut ab 1 m, schwere ab 1,5 m, sehr schwere ab 2 m.
//
// Die Sammelabfrage liefert keinen Trend. Der Server merkt sich deshalb die Werte der letzten
// Abrufe; für Pegel mit Hochwasser, deren Trend noch unbekannt ist, wird der Verlauf einzeln geholt.
import { cached, fetchWithTimeout, mark, shared } from './sources.js';
import { L } from '../i18n-core.js';

const BASE = 'https://www.pegelonline.wsv.de/webservices/rest-api/v2';
const HOUR = 3600_000;
const r4 = (v) => Math.round(v * 10000) / 10000;
const hist = (shared.gaugeHist ??= new Map()); // uuid -> [[t, cm], …] der letzten Stunden

// Großbuchstaben der WSV lesbar machen: "KÖLN" → "Köln", "TRIER UP" → "Trier UP", "LT KIEL" → "LT Kiel".
const KEEP = new Set(['WSA', 'WSV', 'WNA', 'NOK', 'DEK', 'MLK', 'ESK', 'SKS', 'OW', 'UW', 'OP', 'UP', 'LT']);
function cap(s) {
  return String(s ?? '').toLowerCase().replace(/[\p{L}\d]+/gu, (w) => {
    const u = w.toUpperCase();
    if (KEEP.has(u) || /\d/.test(w)) return u;
    return w[0].toUpperCase() + w.slice(1);
  });
}

// Stufen: sev 0 unauffällig/unbekannt, 1 deutlich erhöht, 2 Hochwasser, 3 starkes Hochwasser
// bzw. Sturmflut, 4 extrem. code steuert die Farbe im Browser.
function classify(v, cv, water, state) {
  if (v == null) return { code: 'none', sev: 0, text: L('kein aktueller Wert', 'no current reading') };
  if (state === 'commented') return { code: 'fault', sev: 0, text: L('Störung am Pegel', 'gauge malfunction') };
  if (state === 'out-dated') return { code: 'old', sev: 0, text: L('Wert veraltet (älter als 25 h)', 'reading outdated (older than 25 h)') };
  const above = (ref) => (ref != null && v >= ref);
  if (cv.MThw != null) {
    const d = v - cv.MThw;
    if (d >= 350) return { code: 'surge3', sev: 4, text: L('sehr schwere Sturmflut (≥ 3,5 m über MThw)', 'very severe storm surge (≥ 3.5 m above mean high tide, MThw)') };
    if (d >= 250) return { code: 'surge2', sev: 3, text: L('schwere Sturmflut (≥ 2,5 m über MThw)', 'severe storm surge (≥ 2.5 m above mean high tide, MThw)') };
    if (d >= 150) return { code: 'surge1', sev: 3, text: L('Sturmflut (≥ 1,5 m über MThw)', 'storm surge (≥ 1.5 m above mean high tide, MThw)') };
    if (d >= 100) return { code: 'high', sev: 2, text: L('erhöhtes Hochwasser (≥ 1 m über MThw)', 'elevated high water (≥ 1 m above mean high tide, MThw)') };
    if (above(cv.HThw)) return { code: 'extreme', sev: 4, text: L('über dem höchsten Tidehochwasser (HThw)', 'above the highest high tide on record (HThw)') };
    return { code: 'tide', sev: 0, text: L('Tidepegel, kein erhöhtes Hochwasser', 'tide gauge, no elevated high water') };
  }
  if (water === 'OSTSEE' && cv.MW != null) {
    const d = v - cv.MW;
    if (d >= 200) return { code: 'surge3', sev: 4, text: L('sehr schwere Sturmflut (≥ 2 m über MW)', 'very severe storm surge (≥ 2 m above mean water level, MW)') };
    if (d >= 150) return { code: 'surge2', sev: 3, text: L('schwere Sturmflut (≥ 1,5 m über MW)', 'severe storm surge (≥ 1.5 m above mean water level, MW)') };
    if (d >= 100) return { code: 'surge1', sev: 3, text: L('Sturmflut (≥ 1 m über MW)', 'storm surge (≥ 1 m above mean water level, MW)') };
    if (d >= 50) return { code: 'elevated', sev: 1, text: L('erhöht (≥ 0,5 m über MW)', 'elevated (≥ 0.5 m above mean water level, MW)') };
    if (d <= -100) return { code: 'low', sev: 1, text: L('Niedrigwasser (≥ 1 m unter MW)', 'low water (≥ 1 m below mean water level, MW)') };
    return { code: v >= cv.MW ? 'mean+' : 'mean-', sev: 0, text: v >= cv.MW ? L('über Mittelwasser', 'above mean water level') : L('unter Mittelwasser', 'below mean water level') };
  }
  if (above(cv.HHW)) return { code: 'extreme', sev: 4, text: L('über dem höchsten bekannten Hochwasser (HHW)', 'above the highest known flood level (HHW)') };
  if (above(cv.M_III)) return { code: 'extreme', sev: 4, text: L('über Hochwassermarke III', 'above flood mark III') };
  if (above(cv.M_II)) return { code: 'flood', sev: 3, text: L('über Hochwassermarke II', 'above flood mark II') };
  if (above(cv.HSW)) return { code: 'flood', sev: 3, text: L('über höchstem Schifffahrtswasserstand (HSW)', 'above the highest navigable water level (HSW)') };
  if (above(cv.M_I)) return { code: 'high', sev: 2, text: L('über Hochwassermarke I', 'above flood mark I') };
  if (above(cv.MHW)) return { code: 'high', sev: 2, text: L('über mittlerem Hochwasser (MHW)', 'above mean high water (MHW)') };
  if (cv.MW != null && cv.MHW != null && v >= (cv.MW + cv.MHW) / 2) return { code: 'elevated', sev: 1, text: L('deutlich über Mittelwasser', 'well above mean water level') };
  if (cv.MNW != null && v <= cv.MNW) return { code: 'low', sev: 1, text: L('Niedrigwasser (unter MNW)', 'low water (below mean low water, MNW)') };
  if (cv.MW != null) return { code: v >= cv.MW ? 'mean+' : 'mean-', sev: 0, text: v >= cv.MW ? L('über Mittelwasser', 'above mean water level') : L('unter Mittelwasser', 'below mean water level') };
  if (cv.HSW != null || cv.M_I != null) return { code: 'normal', sev: 0, text: L('unter den Hochwassermarken', 'below the flood marks') };
  return { code: 'unknown', sev: 0, text: L('keine Kennwerte', 'no reference levels') };
}

const KEYS = ['MNW', 'MW', 'MHW', 'NNW', 'HHW', 'HSW', 'M_I', 'M_II', 'M_III', 'MThw', 'MTnw', 'HThw', 'NTnw'];

// Werte in den Verlauf eines Pegels einsortieren (auch ältere aus einer Einzelabfrage).
function remember(id, points) {
  const h = hist.get(id) ?? [];
  const seen = new Set(h.map(([t]) => t));
  let added = false;
  for (const [t, v] of points) {
    if (!Number.isFinite(t) || v == null || seen.has(t)) continue;
    h.push([t, v]); seen.add(t); added = true;
  }
  if (added) h.sort((a, b) => a[0] - b[0]);
  const keepFrom = (h.at(-1)?.[0] ?? 0) - 6 * HOUR;
  while (h.length && h[0][0] < keepFrom) h.shift();
  hist.set(id, h);
}

// Änderung in cm je Stunde aus dem Verlauf: aktueller Wert gegen den jüngsten Wert, der
// mindestens 50 Minuten älter ist (höchstens drei Stunden).
function rate(points) {
  if (!points?.length) return null;
  const [t, v] = points.at(-1);
  for (let i = points.length - 2; i >= 0; i--) {
    const dt = t - points[i][0];
    if (dt >= 50 * 60_000) return dt <= 3 * HOUR ? Math.round(((v - points[i][1]) / (dt / HOUR)) * 10) / 10 : null;
  }
  return null;
}

async function measurements(id, period) {
  const list = await fetchWithTimeout(`${BASE}/stations/${id}/W/measurements.json?start=${period}`, { timeout: 20000 });
  return (Array.isArray(list) ? list : []).map((m) => [Date.parse(m.timestamp), m.value]).filter(([t, v]) => Number.isFinite(t) && v != null);
}

export function gauges() {
  return cached('gauges', 10 * 60_000, async () => {
    try {
      const list = await fetchWithTimeout(`${BASE}/stations.json?includeTimeseries=true&includeCurrentMeasurement=true&includeCharacteristicValues=true`, { timeout: 45000 });
      const out = [];
      for (const s of list) {
        if (s.latitude == null || s.longitude == null) continue;
        const ts = s.timeseries ?? [];
        const w = ts.find((t) => t.shortname === 'W');
        if (!w) continue;
        const m = w.currentMeasurement ?? {};
        const cv = {};
        for (const c of w.characteristicValues ?? []) if (KEYS.includes(c.shortname) && c.unit === 'cm' && Number.isFinite(c.value)) cv[c.shortname] = c.value;
        const v = Number.isFinite(m.value) ? Math.round(m.value) : null;
        const t = m.timestamp ? Date.parse(m.timestamp) : null;
        const water = s.water?.shortname ?? '';
        const cls = classify(v, cv, water, m.stateMnwMhw === 'commented' || m.stateMnwMhw === 'out-dated' ? m.stateMnwMhw : null);
        const q = ts.find((x) => x.shortname === 'Q')?.currentMeasurement;
        const wt = ts.find((x) => x.shortname === 'WT')?.currentMeasurement;
        remember(s.uuid, [[t, v]]);
        out.push({
          id: s.uuid, name: cap(s.longname || s.shortname), water: cap(s.water?.longname || water), km: s.km ?? null,
          agency: cap(s.agency), lat: r4(s.latitude), lon: r4(s.longitude), v, t, cv,
          zero: w.gaugeZero?.value ?? null, zeroUnit: w.gaugeZero?.unit ?? null,
          q: Number.isFinite(q?.value) ? q.value : null, wt: Number.isFinite(wt?.value) ? wt.value : null,
          tidal: cv.MThw != null, ...cls, rate: null,
        });
      }
      // Trend fehlt bei Hochwasser? Dann den Verlauf dieser Pegel einzeln holen (höchstens 40, je vier zugleich).
      const need = out.filter((g) => g.sev >= 2 && rate(hist.get(g.id)) == null).slice(0, 40);
      for (let i = 0; i < need.length; i += 4) {
        await Promise.allSettled(need.slice(i, i + 4).map(async (g) => {
          remember(g.id, await measurements(g.id, 'PT3H'));
        }));
      }
      for (const g of out) g.rate = rate(hist.get(g.id));
      // Pegel, die nicht mehr in der Liste stehen, vergessen
      const ids = new Set(out.map((g) => g.id));
      for (const k of hist.keys()) if (!ids.has(k)) hist.delete(k);
      const flooded = out.filter((g) => g.sev >= 2).length;
      mark('pegelonline', true, L(`${out.length} Pegel, ${flooded} mit Hochwasser`, `${out.length} gauges, ${flooded} with high water`));
      return out;
    } catch (err) {
      mark('pegelonline', false, err.message);
      throw err;
    }
  });
}

// Verlauf der letzten 24 Stunden für einen Pegel (für die Infoleiste), auf höchstens 96 Punkte verdichtet.
export async function gaugeSeries(id) {
  const sid = String(id ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(sid)) throw Object.assign(new Error(L('Ungültige Kennung', 'Invalid identifier')), { status: 400 });
  if (!(await gauges()).data.some((g) => g.id === sid)) throw Object.assign(new Error(L('Pegel unbekannt', 'Unknown gauge')), { status: 404 });
  return cached(`gauges:series:${sid}`, 10 * 60_000, async () => {
    const pts = await measurements(sid, 'P1D');
    const recent = (pts.at(-1)?.[0] ?? 0) - 3 * HOUR;
    remember(sid, pts.filter(([t]) => t >= recent));
    const step = Math.max(1, Math.ceil(pts.length / 96));
    const h = pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map(([t, v]) => [t, Math.round(v)]);
    let min = Infinity, max = -Infinity;
    for (const [, v] of pts) { min = Math.min(min, v); max = Math.max(max, v); }
    return { id: sid, h, rate: rate(pts), min: pts.length ? Math.round(min) : null, max: pts.length ? Math.round(max) : null };
  });
}
