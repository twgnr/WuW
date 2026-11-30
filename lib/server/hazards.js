// Gefahren: Tropenstürme (GDACS), Vulkane (Smithsonian Global Volcanism Program) und
// Tsunami-Meldungen der beiden US-Warnzentren (NTWC Alaska, PTWC Hawaii). Ohne Schlüssel.
import { cached, fetchWithTimeout, mark } from './sources.js';
import { L } from '../i18n-core.js';

const r3 = (v) => Math.round(v * 1000) / 1000;

function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');
}
const stripTags = (html) => decodeEntities(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const tag = (xml, name) => xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? null;

// ───────────────────────── Tropenstürme (GDACS) ─────────────────────────
// GDACS bündelt die Warnungen aller Zentren (NHC, JTWC, …) weltweit. Je Sturm liefert die
// Geometrie: Zugbahn mit Kategorie, Bahnpunkte mit Zeit und den Unsicherheitskegel.

const CATS = {
  TD: L('Tropisches Tief', 'Tropical depression'), TS: L('Tropensturm', 'Tropical storm'), HU: L('Hurrikan/Taifun', 'Hurricane/typhoon'),
  ST: L('Supertaifun', 'Super typhoon'), PT: L('Posttropisch', 'Post-tropical'), EX: L('Außertropisch', 'Extratropical'),
};

// "03/11 18:00 UTC" – Tag/Monat ohne Jahr; das Jahr kommt vom Beginn des Sturms.
function gdacsTime(label, fromIso) {
  const m = String(label).match(/(\d\d)\/(\d\d) (\d\d):(\d\d)/);
  if (!m) return null;
  const from = new Date(`${fromIso}Z`);
  let t = Date.UTC(from.getUTCFullYear(), Number(m[2]) - 1, Number(m[1]), Number(m[3]), Number(m[4]));
  if (t < from.getTime() - 180 * 86400_000) t = Date.UTC(from.getUTCFullYear() + 1, Number(m[2]) - 1, Number(m[1]), Number(m[3]), Number(m[4]));
  return t;
}

function centroid(ring) {
  let x = 0, y = 0;
  for (const [lon, lat] of ring) { x += lon; y += lat; }
  return [x / ring.length, y / ring.length];
}

async function stormGeometry(p) {
  const g = await fetchWithTimeout(p.url.geometry, { timeout: 30000 });
  const points = [], lines = [], cone = [];
  for (const f of g.features ?? []) {
    const c = f.properties?.Class ?? '';
    const geo = f.geometry;
    if (c.startsWith('Line_') && geo?.type === 'LineString') {
      lines.push({ cat: f.properties.polygonlabel, coords: geo.coordinates.map(([lo, la]) => [r3(lo), r3(la)]) });
    } else if (c.startsWith('Point_Polygon_Point') && geo?.type === 'Polygon') {
      const [lon, lat] = centroid(geo.coordinates[0]);
      points.push({ lon: r3(lon), lat: r3(lat), t: gdacsTime(f.properties.polygonlabel, p.fromdate) });
    } else if (c === 'Poly_Cones') {
      const polys = geo.type === 'Polygon' ? [geo.coordinates] : geo.type === 'MultiPolygon' ? geo.coordinates : [];
      for (const poly of polys) cone.push(poly[0].map(([lo, la]) => [r3(lo), r3(la)]));
    }
  }
  points.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
  return { points, lines, cone };
}

// past: zusätzlich die zuletzt beendeten Stürme (zum Ausprobieren, wenn gerade keiner aktiv ist).
export function storms(past = false) {
  return cached(`storms:${past ? 1 : 0}`, 30 * 60_000, async () => {
    try {
      const j = await fetchWithTimeout('https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC', { timeout: 30000 });
      const all = (j.features ?? []).map((f) => f.properties).filter((p) => p?.url?.geometry);
      const pick = all.filter((p) => p.iscurrent === 'true');
      if (past) pick.push(...all.filter((p) => p.iscurrent !== 'true').slice(0, 3));
      const list = [];
      for (const p of pick) {
        try {
          const geo = await stormGeometry(p);
          const lastObs = Date.parse(`${p.todate}Z`);
          const now = geo.points.filter((x) => x.t != null && x.t <= lastObs).at(-1) ?? geo.points[0];
          if (!now) continue;
          list.push({
            id: `${p.eventid}`, name: p.eventname, alert: p.alertlevel, current: p.iscurrent === 'true',
            severity: p.severitydata?.severitytext ?? '', maxWind: p.severitydata?.severity ?? null,
            from: p.fromdate, to: p.todate, lastObs, countries: (p.affectedcountries ?? []).map((c) => c.countryname).join(', '),
            source: p.source ?? '', link: p.url.report ?? null,
            lat: now.lat, lon: now.lon, cats: CATS, ...geo,
          });
        } catch { /* einzelner Sturm ohne Geometrie – weglassen */ }
      }
      const nActive = list.filter((s) => s.current).length;
      mark('gdacs', true, L(`${nActive} aktive Stürme`, `${nActive} active storms`));
      return list;
    } catch (err) {
      mark('gdacs', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── Vulkane (Smithsonian GVP) ─────────────────────────
// Alle Vulkane mit Ausbrüchen seit der letzten Eiszeit (etwa 1300) und dazu der wöchentliche
// Aktivitätsbericht von Smithsonian und USGS: Wer darin steht, gilt als aktiv.

function holocene() {
  return cached('volcanoes:all', 7 * 24 * 60 * 60_000, async () => {
    const url = 'https://webservices.volcano.si.edu/geoserver/GVP-VOTW/ows?service=WFS&version=2.0.0&request=GetFeature'
      + '&typeName=GVP-VOTW:Smithsonian_VOTW_Holocene_Volcanoes&outputFormat=application/json'
      + '&propertyName=Volcano_Number,Volcano_Name,Country,Primary_Volcano_Type,Last_Eruption_Year,Elevation,GeoLocation';
    const j = await fetchWithTimeout(url, { timeout: 60000 });
    return (j.features ?? []).filter((f) => f.geometry?.coordinates).map((f) => {
      const p = f.properties;
      // Nummer, Name, Land, Typ, letzter Ausbruch (Jahr, negativ = v. Chr.), Höhe m, Breite, Länge
      return [p.Volcano_Number, p.Volcano_Name, p.Country, p.Primary_Volcano_Type, p.Last_Eruption_Year ?? null, p.Elevation ?? null, r3(f.geometry.coordinates[1]), r3(f.geometry.coordinates[0])];
    });
  }, { swr: true });
}

function weeklyReport() {
  return cached('volcanoes:weekly', 6 * 60 * 60_000, async () => {
    const xml = await fetchWithTimeout('https://volcano.si.edu/news/WeeklyVolcanoRSS.xml', { as: 'text', timeout: 30000 });
    const out = [];
    for (const item of xml.split('<item>').slice(1)) {
      const title = decodeEntities(tag(item, 'title') ?? '');
      const vn = Number(item.match(/vn_(\d+)/)?.[1]);
      const pt = tag(item, 'georss:point')?.trim().split(/\s+/).map(Number);
      const m = title.match(/^(.*?) \((.*?)\) - Report for (.*?) - (.*)$/);
      out.push({
        vn: Number.isFinite(vn) ? vn : null, name: m?.[1] ?? title, country: m?.[2] ?? '', period: m?.[3] ?? '', kind: m?.[4] ?? '',
        text: stripTags(tag(item, 'description')).slice(0, 1200),
        lat: pt?.[0] ?? null, lon: pt?.[1] ?? null,
      });
    }
    return out;
  }, { swr: true });
}

export function volcanoes() {
  return cached('volcanoes', 6 * 60 * 60_000, async () => {
    const [all, weekly] = await Promise.allSettled([holocene(), weeklyReport()]);
    if (all.status === 'rejected' && weekly.status === 'rejected') {
      mark('gvp', false, all.reason?.message);
      throw all.reason;
    }
    const list = all.status === 'fulfilled' ? all.value.data : [];
    const active = weekly.status === 'fulfilled' ? weekly.value.data : [];
    mark('gvp', true, L(`${list.length} Vulkane, ${active.length} im Wochenbericht`, `${list.length} volcanoes, ${active.length} in the weekly report`));
    return { list, active };
  });
}

// ───────────────────────── Tsunami-Meldungen (NOAA) ─────────────────────────
// Je Warnzentrum ein Atom-Feed mit der jüngsten Meldung. Stufen: Warning, Advisory, Watch, Threat, Information.

const LEVELS = {
  warning: L('Warnung', 'Warning'), advisory: L('Vorwarnung', 'Advisory'), watch: L('Beobachtung', 'Watch'), threat: L('Gefahr', 'Threat'),
  information: 'Information', cancellation: L('Aufgehoben', 'Cancelled'),
};

export function tsunamis() {
  return cached('tsunami', 5 * 60_000, async () => {
    const feeds = [['NTWC (Alaska)', 'https://www.tsunami.gov/events/xml/PAAQAtom.xml'], ['PTWC (Hawaii)', 'https://www.tsunami.gov/events/xml/PHEBAtom.xml']];
    const results = await Promise.allSettled(feeds.map(([, u]) => fetchWithTimeout(u, { as: 'text', timeout: 20000 })));
    const out = [];
    results.forEach((r, k) => {
      if (r.status !== 'fulfilled') return;
      for (const entry of r.value.split('<entry>').slice(1)) {
        const lat = Number(tag(entry, 'geo:lat')), lon = Number(tag(entry, 'geo:long'));
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const summary = tag(entry, 'summary') ?? '';
        const field = (name) => stripTags(summary.match(new RegExp(`${name}:?\\s*</strong>([\\s\\S]*?)<br`))?.[1] ?? '');
        const category = field('Category');
        const level = Object.keys(LEVELS).find((l) => category.toLowerCase().includes(l)) ?? 'information';
        const link = entry.match(/<link[^>]*rel="alternate"[^>]*href="([^"]+)"/)?.[1] ?? null;
        out.push({
          id: tag(entry, 'id')?.trim() ?? `${k}:${lat}:${lon}`,
          center: feeds[k][0], title: stripTags(tag(entry, 'title') ?? ''), time: Date.parse(tag(entry, 'updated') ?? ''),
          lat, lon, level, levelText: LEVELS[level], magnitude: field('Preliminary Magnitude'),
          note: stripTags(summary.match(/Note:\s*<\/b>([\s\S]*?)<br/)?.[1] ?? ''),
          link: link && /^https:\/\//.test(link) ? link : 'https://www.tsunami.gov/',
        });
      }
    });
    if (!out.length && results.every((r) => r.status === 'rejected')) {
      mark('tsunami', false, results[0].reason?.message);
      throw results[0].reason;
    }
    mark('tsunami', true, L(`${out.length} Meldungen`, `${out.length} messages`));
    return out;
  });
}
