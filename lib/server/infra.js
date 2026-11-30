// Wirtschafts-Ebenen: Meerengen (IMF PortWatch), Unterseekabel (TeleGeography) und Pipelines
// (Global Energy Monitor, als Datei), Stromflüsse in Europa (energy-charts.info), Sanktionen
// (OpenSanctions) und Handelsverlauf zwischen zwei Ländern (UN Comtrade).
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cached, fetchWithTimeout, mark, shared } from './sources.js';
import { diskJson } from './military.js';
import { L } from '../i18n-core.js';

const r3 = (v) => Math.round(v * 1000) / 1000;
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// ───────────────────────── Meerengen (IMF PortWatch) ─────────────────────────
// Tägliche Durchfahrten aus AIS-Daten, berechnet vom IWF. Die Zahlen hinken einige Tage hinterher.

const PW = 'https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services';
const CHOKE_DE = {
  'Suez Canal': 'Suezkanal', 'Panama Canal': 'Panamakanal', 'Bosporus Strait': 'Bosporus', 'Bab el-Mandeb Strait': 'Bab al-Mandab',
  'Malacca Strait': 'Straße von Malakka', 'Strait of Hormuz': 'Straße von Hormus', 'Cape of Good Hope': 'Kap der Guten Hoffnung',
  'Gibraltar Strait': 'Straße von Gibraltar', 'Dover Strait': 'Straße von Dover', 'Oresund Strait': 'Öresund', 'Taiwan Strait': 'Taiwanstraße',
  'Korea Strait': 'Koreastraße', 'Tsugaru Strait': 'Tsugaru-Straße', 'Luzon Strait': 'Luzonstraße', 'Lombok Strait': 'Lombokstraße',
  'Ombai Strait': 'Ombai-Straße', 'Bohai Strait': 'Bohai-Straße', 'Torres Strait': 'Torres-Straße', 'Sunda Strait': 'Sundastraße',
  'Makassar Strait': 'Makassarstraße', 'Magellan Strait': 'Magellanstraße', 'Yucatan Channel': 'Yucatán-Straße',
  'Windward Passage': 'Windward-Passage', 'Mona Passage': 'Mona-Passage', 'Balabac Strait': 'Balabac-Straße', 'Bering Strait': 'Beringstraße',
  'Mindoro Strait': 'Mindoro-Straße', 'Kerch Strait': 'Straße von Kertsch',
};

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const avg = (list) => (list.length ? list.reduce((s, v) => s + v, 0) / list.length : null);

export function chokepoints() {
  return cached('chokepoints', 6 * 3600_000, async () => {
    try {
      const db = await fetchWithTimeout(`${PW}/PortWatch_chokepoints_database/FeatureServer/0/query?where=1%3D1&outFields=portid,portname,lat,lon,vessel_count_total,industry_top1,industry_top2,industry_top3&f=json`, { timeout: 30000 });
      // 400 Tage, damit der Vergleich mit dem Vorjahr möglich ist
      const since = day(Date.now() - 400 * 86400_000);
      const rows = [];
      for (let offset = 0; offset < 40000; offset += 10000) {
        const q = new URLSearchParams({
          where: `date >= '${since}'`, outFields: 'portid,date,n_total,n_tanker,n_container,n_dry_bulk,capacity',
          orderByFields: 'date', resultOffset: String(offset), resultRecordCount: '10000', f: 'json',
        });
        const j = await fetchWithTimeout(`${PW}/Daily_Chokepoints_Data/FeatureServer/0/query?${q}`, { timeout: 60000 });
        if (j.error) throw new Error(j.error.message ?? L('PortWatch-Fehler', 'PortWatch error'));
        rows.push(...(j.features ?? []).map((f) => f.attributes));
        if (!j.exceededTransferLimit && (j.features ?? []).length < 10000) break;
      }
      const by = new Map();
      for (const r of rows) {
        let l = by.get(r.portid);
        if (!l) by.set(r.portid, (l = []));
        l.push([r.date, r.n_total ?? 0, r.n_tanker ?? 0, r.n_container ?? 0, r.n_dry_bulk ?? 0, r.capacity ?? 0]);
      }
      const out = [];
      for (const { attributes: a } of db.features ?? []) {
        const s = (by.get(a.portid) ?? []).sort((x, y) => x[0].localeCompare(y[0]));
        if (!s.length) continue;
        const last = s.at(-1)[0];
        const lastMs = Date.parse(last);
        const win = (from, to) => s.filter(([d]) => d > day(from) && d <= day(to));
        const now7 = win(lastMs - 7 * 86400_000, lastMs);
        const prev7 = win(lastMs - 372 * 86400_000, lastMs - 365 * 86400_000);
        const a7 = avg(now7.map((x) => x[1])), p7 = avg(prev7.map((x) => x[1]));
        out.push({
          id: a.portid, name: CHOKE_DE[a.portname] ? L(CHOKE_DE[a.portname], a.portname) : a.portname, en: a.portname, lat: a.lat, lon: a.lon, last,
          avg7: a7 != null ? Math.round(a7 * 10) / 10 : null, prevYear7: p7 != null ? Math.round(p7 * 10) / 10 : null,
          change: a7 != null && p7 ? Math.round(((a7 - p7) / p7) * 1000) / 10 : null,
          tanker7: avg(now7.map((x) => x[2])), container7: avg(now7.map((x) => x[3])), bulk7: avg(now7.map((x) => x[4])),
          capacity7: avg(now7.map((x) => x[5])),
          goods: [a.industry_top1, a.industry_top2, a.industry_top3].filter(Boolean),
          // Wochenmittel für das Diagramm (etwa 57 Punkte)
          weekly: weeklyMeans(s),
        });
      }
      if (!out.length) throw new Error(L('keine Daten', 'no data'));
      mark('portwatch', true, L(`${out.length} Meerengen, Stand ${out[0].last}`, `${out.length} chokepoints, as of ${out[0].last}`));
      return out.sort((x, y) => (y.avg7 ?? 0) - (x.avg7 ?? 0));
    } catch (err) {
      mark('portwatch', false, err.message);
      throw err;
    }
  }, { swr: true });
}

function weeklyMeans(s) {
  const out = [];
  for (let i = s.length; i > 0; i -= 7) {
    const chunk = s.slice(Math.max(0, i - 7), i);
    out.unshift([chunk.at(-1)[0], Math.round(avg(chunk.map((x) => x[1])) * 10) / 10]);
  }
  return out;
}

// ───────────────────────── Unterseekabel und Pipelines ─────────────────────────
// Kabel: TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0). Pipelines: Global Energy Monitor
// gibt die Verläufe nur per Formular heraus – wer die GeoJSON-Dateien unter data/pipelines ablegt,
// sieht sie auf dem Globus (Gas- und Öl-Tracker, CC BY 4.0).

const TG = 'https://www.submarinecablemap.com/api/v3';

export function cables(cacheDir) {
  return cached('cables', 24 * 3600_000, () => diskJson(cacheDir, 'submarine-cables.json', 14 * 86400_000, async () => {
    try {
      const j = await fetchWithTimeout(`${TG}/cable/cable-geo.json`, { timeout: 60000 });
      const by = new Map();
      for (const f of j.features ?? []) {
        const p = f.properties;
        const g = f.geometry;
        const lines = g?.type === 'LineString' ? [g.coordinates] : g?.type === 'MultiLineString' ? g.coordinates : [];
        const c = by.get(p.id) ?? { id: p.id, name: p.name, color: p.color, lines: [] };
        for (const l of lines) c.lines.push(l.map(([x, y]) => [r3(x), r3(y)]));
        by.set(p.id, c);
      }
      mark('telegeography', true, L(`${by.size} Unterseekabel`, `${by.size} submarine cables`));
      return [...by.values()];
    } catch (err) {
      mark('telegeography', false, err.message);
      throw err;
    }
  }));
}

export function cableInfo(id) {
  if (!/^[a-z0-9-]{2,80}$/.test(String(id))) throw Object.assign(new Error(L('ungültige Kennung', 'invalid identifier')), { status: 400 });
  return cached(`cable:${id}`, 7 * 86400_000, () => fetchWithTimeout(`${TG}/cable/${id}.json`, { timeout: 30000 }));
}

/** Pipelines aus data/pipelines/*.geojson: [{ name, kind, status, lines }] */
export function pipelines(dataDir) {
  return cached('pipelines', 3600_000, async () => {
    const dir = join(dataDir, 'pipelines');
    let files = [];
    try { files = (await readdir(dir)).filter((f) => /\.(geo)?json$/i.test(f)); } catch { return { files: 0, list: [] }; }
    const list = [];
    for (const file of files) {
      try {
        const j = JSON.parse(await readFile(join(dir, file), 'utf8'));
        const oil = /oil|goit|crude/i.test(file);
        for (const f of j.features ?? []) {
          const p = f.properties ?? {};
          const g = f.geometry;
          const lines = g?.type === 'LineString' ? [g.coordinates] : g?.type === 'MultiLineString' ? g.coordinates : [];
          if (!lines.length) continue;
          const status = String(p.Status ?? p.status ?? '').toLowerCase();
          list.push({
            name: p.PipelineName ?? p.Name ?? p.name ?? 'Pipeline', kind: oil ? 'oil' : 'gas', status: status || null,
            owner: p.Owner ?? p.owner ?? null, countries: p.Countries ?? p.countries ?? null, capacity: p.Capacity ?? p.CapacityBcm_y ?? null,
            lines: lines.map((l) => l.filter((_, i) => i % 2 === 0 || i === l.length - 1).map(([x, y]) => [r3(x), r3(y)])),
          });
        }
      } catch { /* defekte Datei überspringen */ }
    }
    return { files: files.length, list };
  });
}

// ───────────────────────── Stromflüsse in Europa (energy-charts.info) ─────────────────────────
// Physikalische Flüsse über die Grenzen, Fraunhofer ISE (CC BY 4.0). Die Schnittstelle drosselt
// schnell – deshalb nacheinander mit Abstand und eine halbe Stunde im Speicher.

const POWER_COUNTRIES = ['de', 'fr', 'at', 'ch', 'nl', 'be', 'cz', 'dk', 'it', 'es', 'pl', 'se', 'no', 'hu', 'sk', 'si', 'pt'];
const EC_NAMES = {
  Austria: 'at', Belgium: 'be', Switzerland: 'ch', 'Czech Republic': 'cz', Czechia: 'cz', Germany: 'de', Denmark: 'dk', France: 'fr',
  Netherlands: 'nl', Poland: 'pl', Sweden: 'se', Norway: 'no', Italy: 'it', Spain: 'es', Portugal: 'pt', Hungary: 'hu', Slovakia: 'sk',
  Slovenia: 'si', Croatia: 'hr', Luxembourg: 'lu', 'Great Britain': 'gb', 'United Kingdom': 'gb', Lithuania: 'lt', Finland: 'fi',
  Estonia: 'ee', Latvia: 'lv', Romania: 'ro', Serbia: 'rs', Greece: 'gr', Bulgaria: 'bg', Ukraine: 'ua', Montenegro: 'me',
  'Bosnia and Herzegovina': 'ba', Albania: 'al', 'North Macedonia': 'mk', Ireland: 'ie', Malta: 'mt', Moldova: 'md', Turkey: 'tr',
};

export function powerFlows() {
  return cached('powerflows', 30 * 60_000, async () => {
    const pairs = new Map(); // "a|b" → { from, to, gw, t }
    let ok = 0;
    let t = null;
    for (const cc of POWER_COUNTRIES) {
      let j = null;
      for (let attempt = 0; attempt < 2 && !j; attempt++) {
        try { j = await fetchWithTimeout(`https://api.energy-charts.info/cbpf?country=${cc}`, { timeout: 30000 }); }
        catch (err) { if (/429/.test(err.message)) await sleep(5000); else break; }
      }
      await sleep(1500);
      if (!j?.countries) continue;
      ok++;
      for (const n of j.countries) {
        const other = EC_NAMES[n.name];
        if (!other || other === cc) continue;
        // letzter Wert, der nicht leer ist
        let i = n.data.length - 1;
        while (i >= 0 && n.data[i] == null) i--;
        if (i < 0) continue;
        const v = n.data[i];
        const key = [cc, other].sort().join('|');
        if (pairs.has(key)) continue;
        // positiv = Einfuhr nach cc
        pairs.set(key, v >= 0 ? { from: other, to: cc, gw: r3(v) } : { from: cc, to: other, gw: r3(-v) });
        t = Math.max(t ?? 0, (j.unix_seconds?.[i] ?? 0) * 1000);
      }
    }
    if (!ok) { mark('energy-charts', false, L('nicht erreichbar', 'unreachable')); throw new Error(L('energy-charts.info nicht erreichbar', 'energy-charts.info unreachable')); }
    mark('energy-charts', true, L(`${pairs.size} Grenzflüsse aus ${ok} Ländern`, `${pairs.size} cross-border flows from ${ok} countries`));
    return { t, countries: ok, flows: [...pairs.values()].filter((f) => f.gw >= 0.01).sort((a, b) => b.gw - a.gw) };
  }, { swr: true });
}

// ───────────────────────── Sanktionen (OpenSanctions) ─────────────────────────
// Zahl der sanktionierten Personen, Firmen, Schiffe … je Land aus allen erfassten Sanktionslisten.
// OpenSanctions ist für nicht-kommerzielle Nutzung frei (CC BY-NC 4.0).

export function sanctions() {
  return cached('sanctions', 24 * 3600_000, async () => {
    try {
      const idx = await fetchWithTimeout('https://data.opensanctions.org/datasets/latest/sanctions/index.json', { timeout: 30000 });
      const st = await fetchWithTimeout(idx.statistics_url, { timeout: 30000 });
      const countries = {};
      for (const c of st.targets?.countries ?? []) if (/^[a-z]{2}$/.test(c.code)) countries[c.code] = c.count;
      mark('opensanctions', true, L(`${idx.target_count ?? '?'} sanktionierte Ziele`, `${idx.target_count ?? '?'} sanctioned targets`));
      return { updated: idx.last_change ?? idx.updated_at ?? null, total: idx.target_count ?? null, sources: (idx.children ?? idx.datasets ?? []).length, countries };
    } catch (err) {
      mark('opensanctions', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── Handelsverlauf (UN Comtrade) ─────────────────────────
// Die Vorschau liefert nur ein Jahr je Abruf – der Verlauf wird deshalb im Hintergrund Jahr für
// Jahr aufgebaut; die Oberfläche fragt nach, bis er fertig ist.

const series = (shared.tradeSeries ??= new Map()); // "de|ru" → { years: Map, running, done, error }

export async function tradeSeries(iso, partner, query) {
  const a = String(iso ?? '').toLowerCase(), b = String(partner ?? '').toLowerCase();
  if (!/^[a-z]{2}$/.test(a) || !/^[a-z]{2}$/.test(b) || a === b) throw Object.assign(new Error(L('iso und partner nötig', 'iso and partner required')), { status: 400 });
  const key = `${a}|${b}`;
  let s = series.get(key);
  const thisYear = new Date().getUTCFullYear();
  const years = Array.from({ length: 10 }, (_, i) => thisYear - 10 + i); // die letzten zehn Jahre bis zum Vorjahr
  // neu aufbauen nach einer Woche, oder nach zehn Minuten, wenn nichts dabei herauskam
  if (!s || (!s.running && (Date.now() - s.t > 7 * 86400_000 || (![...s.years.values()].some(Boolean) && Date.now() - s.t > 10 * 60_000)))) {
    s = { years: new Map(), running: true, error: null, t: Date.now(), total: years.length };
    series.set(key, s);
    (async () => {
      for (const y of [...years].reverse()) {
        try { s.years.set(y, await query(a, b, y)); }
        catch (err) { s.error = err.message; if (err.code === 'NOT_REPORTING') break; }
      }
      s.running = false;
    })();
  }
  const points = [...s.years].filter(([, v]) => v).sort((x, y) => x[0] - y[0]).map(([y, v]) => [y, v.x, v.m]);
  return { iso: a, partner: b, running: s.running, done: s.years.size, total: s.total, error: s.error, points };
}
