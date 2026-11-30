// Ortsdosisleistung (ODL): Gamma-Strahlung in 1 m Höhe, Stundenmittel in µSv/h.
// - Deutschland: ODL-Messnetz des Bundesamts für Strahlenschutz (rund 1.700 Sonden) mit
//   kosmischem und terrestrischem Anteil. Datenlizenz Deutschland – Namensnennung 2.0.
// - Europa: EURDEP (Europäische Kommission, JRC), wie es das BfS auf demselben Geoserver
//   weitergibt. Die Länder liefern unterschiedlich spät – deshalb mehrere Stunden abfragen und je
//   Station den jüngsten Wert nehmen. Laut JRC nur zur Information.
// Ohne Schlüssel. Bezugswert je Station: Median aus sieben Stundenwerten derselben Tageszeit
// an den Vortagen – robust gegen einzelne Regenschauer, damit Erhöhungen auffallen.
import { cached, fetchWithTimeout, mark } from './sources.js';
import { L } from '../i18n-core.js';

const WFS = 'https://www.imis.bfs.de/ogc/opendata/ows?service=WFS&version=1.1.0&request=GetFeature&outputFormat=application/json';
const HOUR = 3600_000;
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 1000) / 1000);
const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
// Letzte volle Stunde (UTC); die Messwerte einer Stunde stehen kurz danach bereit.
const lastHour = () => Math.floor(Date.now() / HOUR) * HOUR - HOUR;

const wfs = (params) => fetchWithTimeout(`${WFS}&${params}`, { timeout: 45000 });
const cql = (s) => `CQL_FILTER=${encodeURIComponent(s)}`;

// Felder einer Station (Reihenfolge im Array):
// [id, Name, Breite, Länge, Wert µSv/h, Messende ms, Bezugswert, kosmischer Anteil, Zustand, Höhe m, PLZ, Messstellenkennung]
// Zustand: 0 in Betrieb, 1 defekt, 2 Testbetrieb. Kosmischer Anteil, Höhe, PLZ und Kennung nur für Deutschland.
export const ODL_FIELDS = ['id', 'name', 'lat', 'lon', 'value', 'time', 'ref', 'cosmic', 'status', 'height', 'plz', 'kenn'];
const STATUS = { 1: 0, 2: 1, 3: 2 };

function germany() {
  return cached('odl:de', 20 * 60_000, async () => {
    const j = await wfs('typeName=opendata:odlinfo_odl_1h_latest');
    const out = [];
    for (const f of j.features ?? []) {
      const p = f.properties, c = f.geometry?.coordinates;
      if (!p?.id || !c) continue;
      out.push({
        id: p.id, kenn: p.kenn, name: p.name, lat: c[1], lon: c[0], value: r3(p.value),
        time: p.end_measure ? Date.parse(p.end_measure) : null, cosmic: r3(p.value_cosmic),
        status: STATUS[p.site_status] ?? 1, height: p.height_above_sea ?? null, plz: p.plz ?? null,
      });
    }
    if (!out.length) throw new Error(L('Keine Sonden in der Antwort', 'No probes in the response'));
    return out;
  }, { swr: true });
}

// EURDEP: drei Stundenschnitte (vor 2, 4 und 7 Stunden), je Station der jüngste.
function europe() {
  return cached('odl:eu', 30 * 60_000, async () => {
    const h = lastHour();
    const hours = [h - HOUR, h - 3 * HOUR, h - 6 * HOUR];
    const results = await Promise.allSettled(hours.map((t) => wfs(`typeName=opendata:odl_brutto_1h&propertyName=id,locality_name,end_measure,value,geom&${cql(`source='EURDEP' AND end_measure='${iso(t)}'`)}`)));
    const byId = new Map();
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      for (const f of r.value.features ?? []) {
        const p = f.properties, c = f.geometry?.coordinates;
        if (!p?.id || !c || p.value == null || p.id.startsWith('DE')) continue;
        const t = Date.parse(p.end_measure);
        const old = byId.get(p.id);
        if (old && old.time >= t) continue;
        byId.set(p.id, { id: p.id, name: String(p.locality_name ?? p.id).trim(), lat: c[1], lon: c[0], value: r3(p.value), time: t });
      }
    }
    if (!byId.size && results.every((r) => r.status === 'rejected')) throw results[0].reason;
    return [...byId.values()];
  }, { swr: true });
}

// Bezugswert: Median der Werte zur selben Stunde an den letzten sieben Tagen (alle Netze).
function baseline() {
  return cached('odl:ref', 24 * HOUR, async () => {
    const h = lastHour() - HOUR;
    const vals = new Map();
    let ok = 0;
    // nacheinander, um den Dienst nicht mit sieben gleichzeitigen Abfragen zu belasten
    for (let k = 1; k <= 7; k++) {
      try {
        const j = await wfs(`typeName=opendata:odl_brutto_1h&propertyName=id,value&${cql(`end_measure='${iso(h - k * 24 * HOUR)}'`)}`);
        for (const f of j.features ?? []) {
          const p = f.properties;
          if (!p?.id || p.value == null) continue;
          if (!vals.has(p.id)) vals.set(p.id, []);
          vals.get(p.id).push(p.value);
        }
        ok++;
      } catch { /* einzelner Tag fehlt – Median aus den übrigen */ }
    }
    if (!ok) throw new Error(L('Bezugswerte nicht abrufbar', 'Reference values unavailable'));
    const ref = {};
    for (const [id, list] of vals) {
      if (list.length < 3) continue;
      list.sort((a, b) => a - b);
      const m = list.length >> 1;
      ref[id] = r3(list.length % 2 ? list[m] : (list[m - 1] + list[m]) / 2);
    }
    return ref;
  }, { swr: true });
}

export function radiation() {
  return cached('odl', 15 * 60_000, async () => {
    const [de, eu, ref] = await Promise.allSettled([germany(), europe(), baseline()]);
    if (de.status === 'fulfilled') {
      const n = de.value.data.filter((s) => s.value != null).length;
      mark('bfs-odl', true, L(`${n} Sonden`, `${n} probes`));
    }
    else mark('bfs-odl', false, de.reason?.message);
    if (eu.status === 'fulfilled') mark('eurdep', true, L(`${eu.value.data.length} Stationen außerhalb Deutschlands`, `${eu.value.data.length} stations outside Germany`));
    else mark('eurdep', false, eu.reason?.message);
    if (de.status === 'rejected' && eu.status === 'rejected') throw de.reason;
    const refs = ref.status === 'fulfilled' ? ref.value.data : {};
    const rows = [];
    for (const s of de.status === 'fulfilled' ? de.value.data : []) {
      rows.push([s.id, s.name, r2(s.lat), r2(s.lon), s.value, s.time, refs[s.id] ?? null, s.cosmic, s.status, s.height, s.plz, s.kenn ?? null]);
    }
    for (const s of eu.status === 'fulfilled' ? eu.value.data : []) {
      rows.push([s.id, s.name, r2(s.lat), r2(s.lon), s.value, s.time, refs[s.id] ?? null, null, 0, null, null, null]);
    }
    return { fields: ODL_FIELDS, rows, ref: ref.status === 'fulfilled', t: Date.now() };
  });
}

// Verlauf einer Station: die letzten 24 Stundenwerte; für deutsche Sonden zusätzlich
// Kennzahlen der letzten sieben Tage und das Mittel der Tageswerte des letzten Jahres.
const ID_RE = /^[A-Za-z0-9_.-]{2,40}$/;

function stats(values) {
  if (!values.length) return null;
  let min = Infinity, max = -Infinity, sum = 0;
  for (const v of values) { min = Math.min(min, v); max = Math.max(max, v); sum += v; }
  return { min: r3(min), max: r3(max), mean: r3(sum / values.length), n: values.length };
}

export async function radiationSeries(id) {
  const sid = String(id ?? '').trim();
  if (!ID_RE.test(sid)) throw Object.assign(new Error(L('Ungültige Kennung', 'Invalid identifier')), { status: 400 });
  // Nur Stationen, die gerade in der Liste stehen (die Kennung landet in einem Filter des Dienstes).
  const de = sid.startsWith('DE') ? (await germany()).data.find((s) => s.id === sid) : null;
  if (!de) {
    const eu = (await europe()).data;
    if (!eu.some((s) => s.id === sid)) throw Object.assign(new Error(L('Station unbekannt', 'Unknown station')), { status: 404 });
  }
  return cached(`odl:series:${sid}`, 20 * 60_000, async () => {
    const since = Date.now() - 24 * HOUR - 30 * 60_000;
    const pick = (j) => (j.features ?? [])
      .map((f) => [Date.parse(f.properties.end_measure), f.properties.value])
      .filter(([t, v]) => Number.isFinite(t) && v != null)
      .sort((a, b) => a[0] - b[0]);
    if (de) {
      if (!/^\d{5,12}$/.test(String(de.kenn))) throw new Error(L('Messstellenkennung fehlt', 'Station identifier missing'));
      const [hourly, daily] = await Promise.allSettled([
        wfs(`typeName=opendata:odlinfo_timeseries_odl_1h&viewparams=kenn:${de.kenn}&propertyName=end_measure,value`),
        wfs(`typeName=opendata:odlinfo_timeseries_odl_24h&viewparams=kenn:${de.kenn}&propertyName=end_measure,value`),
      ]);
      if (hourly.status === 'rejected') throw hourly.reason;
      const week = pick(hourly.value);
      const year = daily.status === 'fulfilled' ? pick(daily.value) : [];
      return {
        id: sid, h: week.filter(([t]) => t >= since).map(([t, v]) => [t, r3(v)]),
        week: stats(week.map(([, v]) => v)), year: stats(year.map(([, v]) => v)),
      };
    }
    const j = await wfs(`typeName=opendata:odl_brutto_1h&propertyName=end_measure,value&sortBy=end_measure&${cql(`id='${sid}' AND end_measure>'${iso(since)}'`)}`);
    return { id: sid, h: pick(j).map(([t, v]) => [t, r3(v)]), week: null, year: null };
  });
}
