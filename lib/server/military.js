// Weitere Militär-Ebenen: Luftalarm in der Ukraine, Brände an der Front (NASA FIRMS),
// Militärausgaben (Weltbank/SIPRI) und Militärstützpunkte (Wikidata).
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { cached, fetchWithTimeout, mark } from './sources.js';
import { frontline } from './conflict.js';
import { L } from '../i18n-core.js';

// Datei unter data/cache, die nur alle `maxAge` neu geladen wird. Scheitert das Laden, gilt die alte.
export async function diskJson(cacheDir, file, maxAge, loader) {
  const path = join(cacheDir, file);
  let old = null;
  try {
    const age = Date.now() - (await stat(path)).mtimeMs;
    old = JSON.parse(await readFile(path, 'utf8'));
    if (age < maxAge) return old;
  } catch { /* noch nicht gespeichert */ }
  try {
    const data = await loader();
    await mkdir(cacheDir, { recursive: true });
    await writeFile(path, JSON.stringify(data));
    return data;
  } catch (err) {
    if (old) return old;
    throw err;
  }
}

const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

// ───────────────────────── Luftalarm Ukraine ─────────────────────────
// Aktueller Alarmstatus je Oblast (ubilling.net.ua, gespeist aus den offiziellen Alarmkanälen),
// Grenzen der Oblaste von geoBoundaries (ODbL, aus OpenStreetMap).

const OBLASTS = {
  'Вінницька область': 'Vinnytsia Oblast', 'Волинська область': 'Volyn Oblast', 'Дніпропетровська область': 'Dnipropetrovsk Oblast',
  'Донецька область': 'Donetsk Oblast', 'Житомирська область': 'Zhytomyr Oblast', 'Закарпатська область': 'Zakarpattia Oblast',
  'Запорізька область': 'Zaporizhia Oblast', 'Івано-Франківська область': 'Ivano-Frankivsk Oblast', 'Київська область': 'Kyiv Oblast',
  'Кіровоградська область': 'Kirovohrad Oblast', 'Луганська область': 'Luhansk Oblast', 'Львівська область': 'Lviv Oblast',
  'Миколаївська область': 'Mykolaiv Oblast', 'Одеська область': 'Odessa Oblast', 'Полтавська область': 'Poltava Oblast',
  'Рівненська область': 'Rivne Oblast', 'Сумська область': 'Sumy Oblast', 'Тернопільська область': 'Ternopil Oblast',
  'Харківська область': 'Kharkiv Oblast', 'Херсонська область': 'Kherson Oblast', 'Хмельницька область': 'Khmelnytskyi Oblast',
  'Черкаська область': 'Cherkasy Oblast', 'Чернівецька область': 'Chernivtsi Oblast', 'Чернігівська область': 'Chernihiv Oblast',
  'м. Київ': 'Kyiv', 'Севастополь': 'Sevastopol', 'АР Крим': 'Autonomous Republic of Crimea',
};
const NAME_DE = {
  'Vinnytsia Oblast': 'Winnyzja', 'Volyn Oblast': 'Wolyn', 'Dnipropetrovsk Oblast': 'Dnipropetrowsk', 'Donetsk Oblast': 'Donezk',
  'Zhytomyr Oblast': 'Schytomyr', 'Zakarpattia Oblast': 'Transkarpatien', 'Zaporizhia Oblast': 'Saporischschja',
  'Ivano-Frankivsk Oblast': 'Iwano-Frankiwsk', 'Kyiv Oblast': 'Oblast Kyjiw', 'Kirovohrad Oblast': 'Kirowohrad', 'Luhansk Oblast': 'Luhansk',
  'Lviv Oblast': 'Lwiw', 'Mykolaiv Oblast': 'Mykolajiw', 'Odessa Oblast': 'Odessa', 'Poltava Oblast': 'Poltawa', 'Rivne Oblast': 'Riwne',
  'Sumy Oblast': 'Sumy', 'Ternopil Oblast': 'Ternopil', 'Kharkiv Oblast': 'Charkiw', 'Kherson Oblast': 'Cherson',
  'Khmelnytskyi Oblast': 'Chmelnyzkyj', 'Cherkasy Oblast': 'Tscherkassy', 'Chernivtsi Oblast': 'Czernowitz', 'Chernihiv Oblast': 'Tschernihiw',
  Kyiv: 'Kyjiw (Stadt)', Sevastopol: 'Sewastopol', 'Autonomous Republic of Crimea': 'Krim',
};

// „2026-07-01 14:05:00“ in Kyjiwer Ortszeit → ms. Der Versatz wird über Intl bestimmt, damit
// Sommer- (UTC+3) und Winterzeit (UTC+2) stimmen.
const KYIV = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Kiev', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
function kyivOffset(t) {
  const p = Object.fromEntries(KYIV.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
}
function kyivTime(s) {
  const naive = Date.parse(`${s.trim().replace(' ', 'T')}Z`); // Ortszeit, vorerst als UTC gelesen
  if (!Number.isFinite(naive)) return null;
  // zweimal, damit Zeiten nahe der Zeitumstellung den richtigen Versatz bekommen
  return naive - kyivOffset(naive - kyivOffset(naive));
}

function oblastShapes(cacheDir) {
  return cached('ukr:adm1', 7 * 86400_000, () => diskJson(cacheDir, 'ukr-oblasts.json', 180 * 86400_000, async () => {
    const meta = await fetchWithTimeout('https://www.geoboundaries.org/api/current/gbOpen/UKR/ADM1/', { timeout: 30000 });
    const geo = await fetchWithTimeout(meta.simplifiedGeometryGeoJSON, { timeout: 60000 });
    const out = [];
    for (const f of geo.features ?? []) {
      const g = f.geometry;
      const polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
      out.push({
        name: f.properties.shapeName,
        polys: polys.map((p) => p.map((ring) => ring.map(([x, y]) => [round(x), round(y)]))),
      });
    }
    if (out.length < 20) throw new Error(L('Oblastgrenzen unvollständig', 'Oblast boundaries incomplete'));
    return out;
  }));
}

/** Luftalarm je Oblast: { t, regions: [{ name, alert, since, permanent, polys }] } */
export function airAlerts(cacheDir) {
  return cached('airalerts', 20_000, async () => {
    try {
      const [shapes, j] = await Promise.all([
        oblastShapes(cacheDir),
        fetchWithTimeout('https://ubilling.net.ua/aerialalerts/', { timeout: 15000 }),
      ]);
      const status = new Map();
      for (const [uk, v] of Object.entries(j.states ?? {})) {
        const en = OBLASTS[uk];
        if (!en) continue;
        // Zeiten sind Kyjiwer Ortszeit ohne Zonenangabe (UTC+2, im Sommer UTC+3)
        const since = kyivTime(String(v.changed));
        status.set(en, { alert: Boolean(v.alertnow), since });
      }
      const regions = shapes.data.map((s) => {
        const st = status.get(s.name);
        // Daueralarm seit Monaten: besetzte Gebiete, dort meldet niemand mehr Entwarnung.
        const permanent = Boolean(st?.alert && st.since && Date.now() - st.since > 30 * 86400_000);
        return { name: L(NAME_DE[s.name] ?? s.name, s.name), en: s.name, alert: st?.alert ?? null, since: st?.since ?? null, permanent, polys: s.polys };
      });
      const active = regions.filter((r) => r.alert && !r.permanent).length;
      mark('airalerts', true, L(`${active} Oblaste mit Luftalarm`, `${active} oblasts with air raid alert`));
      return { t: Date.now(), regions };
    } catch (err) {
      mark('airalerts', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── Brände an der Front ─────────────────────────
// Wärmesignaturen der VIIRS-Satelliten (NOAA-20, NOAA-21) der letzten sieben Tage, die höchstens
// 20 km vom Rand der besetzten oder umkämpften Gebiete entfernt liegen – oft Beschuss, aber auch
// Feldbrände (vor allem im Spätsommer).

const FIRMS = 'https://firms.modaps.eosdis.nasa.gov/data/active_fire';
const FIRE_FILES = [['NOAA-20', `${FIRMS}/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Europe_7d.csv`], ['NOAA-21', `${FIRMS}/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Europe_7d.csv`]];
const NEAR_KM = 20;
const GRID = 0.2;

function segmentIndex(areas) {
  const grid = new Map();
  for (const a of areas) {
    for (const ring of a.rings) {
      for (let i = 1; i < ring.length; i++) {
        const [x1, y1] = ring[i - 1], [x2, y2] = ring[i];
        const key = `${Math.floor(((y1 + y2) / 2) / GRID)}:${Math.floor(((x1 + x2) / 2) / GRID)}`;
        let l = grid.get(key);
        if (!l) grid.set(key, (l = []));
        l.push([x1, y1, x2, y2]);
      }
    }
  }
  return grid;
}

// Abstand Punkt–Strecke in km (flach genähert, für 20 km genau genug)
function segKm(lon, lat, [x1, y1, x2, y2]) {
  const k = Math.cos((lat * Math.PI) / 180);
  const ax = (x1 - lon) * k, ay = y1 - lat, bx = (x2 - lon) * k, by = y2 - lat;
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy) * 111.2;
}

function nearestKm(grid, lon, lat) {
  const cy = Math.floor(lat / GRID), cx = Math.floor(lon / GRID);
  let best = Infinity;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      for (const s of grid.get(`${cy + dy}:${cx + dx}`) ?? []) best = Math.min(best, segKm(lon, lat, s));
    }
  }
  return best;
}

export function frontFires(cacheDir) {
  return cached('frontfires', 30 * 60_000, async () => {
    try {
      const front = (await frontline(cacheDir)).data;
      const grid = segmentIndex(front.areas);
      const texts = await Promise.allSettled(FIRE_FILES.map(([, url]) => fetchWithTimeout(url, { as: 'text', timeout: 45000 })));
      const points = [];
      texts.forEach((r, k) => {
        if (r.status !== 'fulfilled') return;
        const [head, ...lines] = r.value.trim().split('\n');
        const cols = head.split(',');
        const at = (name) => cols.indexOf(name);
        const iLat = at('latitude'), iLon = at('longitude'), iFrp = at('frp'), iDate = at('acq_date'), iTime = at('acq_time'), iConf = at('confidence'), iDn = at('daynight');
        for (const line of lines) {
          const f = line.split(',');
          const lat = Number(f[iLat]), lon = Number(f[iLon]);
          if (!(lat > 43 && lat < 53.5 && lon > 22 && lon < 41.5)) continue;
          if (f[iConf] === 'low' || f[iConf] === 'l') continue;
          const d = nearestKm(grid, lon, lat);
          if (d > NEAR_KM) continue;
          const tm = String(f[iTime]).padStart(4, '0');
          points.push([round(lat, 4), round(lon, 4), Number(f[iFrp]) || 0, `${f[iDate]}T${tm.slice(0, 2)}:${tm.slice(2)}:00Z`, FIRE_FILES[k][0], Math.round(d * 10) / 10, f[iDn]]);
        }
      });
      if (texts.every((r) => r.status !== 'fulfilled')) throw new Error(L('FIRMS nicht erreichbar', 'FIRMS unreachable'));
      points.sort((a, b) => a[3].localeCompare(b[3]));
      const days = new Map();
      for (const p of points) days.set(p[3].slice(0, 10), (days.get(p[3].slice(0, 10)) ?? 0) + 1);
      mark('firms/front', true, L(`${points.length} Wärmesignaturen an der Front (7 Tage)`, `${points.length} heat signatures at the front (7 days)`));
      return { t: Date.now(), frontT: front.t, nearKm: NEAR_KM, days: [...days].sort((a, b) => a[0].localeCompare(b[0])), points };
    } catch (err) {
      mark('firms/front', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── Militärausgaben (Weltbank, Daten von SIPRI) ─────────────────────────

const WB_INDICATORS = {
  gdp: 'MS.MIL.XPND.GD.ZS', // Anteil am BIP in %
  usd: 'MS.MIL.XPND.CD', // US-Dollar (laufende Preise)
  gov: 'MS.MIL.XPND.ZS', // Anteil an den Staatsausgaben in %
  pers: 'MS.MIL.TOTL.P1', // Streitkräfte (Personen)
};

/** { countries: { iso2: { gdp: [[Jahr, Wert]…], usd, gov, pers } }, updated } */
export function milSpending(cacheDir) {
  return cached('milspending', 24 * 3600_000, () => diskJson(cacheDir, 'worldbank-military.json', 7 * 86400_000, async () => {
    try {
      const wb = 'https://api.worldbank.org/v2';
      const list = await fetchWithTimeout(`${wb}/country?format=json&per_page=400`, { timeout: 30000 });
      const real = new Set(list[1].filter((c) => c.region?.value?.trim() !== 'Aggregates').map((c) => c.iso2Code));
      const countries = {};
      let updated = null;
      for (const [key, ind] of Object.entries(WB_INDICATORS)) {
        const j = await fetchWithTimeout(`${wb}/country/all/indicator/${ind}?format=json&per_page=20000&date=1995:2030`, { timeout: 60000 });
        updated = j[0]?.lastupdated ?? updated;
        for (const r of j[1] ?? []) {
          const cc = r.country?.id;
          if (!real.has(cc) || r.value == null) continue;
          const c = (countries[cc.toLowerCase()] ??= {});
          (c[key] ??= []).push([Number(r.date), key === 'gdp' || key === 'gov' ? round(r.value, 2) : Math.round(r.value)]);
        }
      }
      for (const c of Object.values(countries)) for (const s of Object.values(c)) s.sort((a, b) => a[0] - b[0]);
      mark('worldbank', true, L(`Militärausgaben für ${Object.keys(countries).length} Länder`, `Military spending for ${Object.keys(countries).length} countries`));
      return { updated, countries };
    } catch (err) {
      mark('worldbank', false, err.message);
      throw err;
    }
  }));
}

// ───────────────────────── Militärstützpunkte (Wikidata) ─────────────────────────

const BASE_TYPES = { Q245016: 0, Q695850: 1, Q1324633: 2 }; // Militärbasis, Luftwaffenstützpunkt, Marinestützpunkt

/** [[Kennung, Name, Art, Breite, Länge, Land]] – Art: 0 Basis, 1 Luftwaffe, 2 Marine */
export function militaryBases(cacheDir) {
  return cached('bases', 24 * 3600_000, () => diskJson(cacheDir, 'wikidata-bases.json', 30 * 86400_000, async () => {
    try {
      const sparql = `SELECT ?b ?bLabel ?coord ?cc ?type WHERE {
        VALUES ?type { wd:Q245016 wd:Q695850 wd:Q1324633 }
        ?b wdt:P31 ?type; wdt:P625 ?coord.
        FILTER NOT EXISTS { ?b wdt:P576 [] }
        FILTER NOT EXISTS { ?b wdt:P3999 [] }
        OPTIONAL { ?b wdt:P17 ?c. ?c wdt:P297 ?cc }
        SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". }
      }`;
      const j = await fetchWithTimeout(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`, {
        timeout: 90000, headers: { Accept: 'application/sparql-results+json' },
      });
      const seen = new Set();
      const out = [];
      for (const r of j.results?.bindings ?? []) {
        const id = r.b.value.split('/').pop();
        if (seen.has(id)) continue;
        const m = /Point\(([-\d.eE]+) ([-\d.eE]+)\)/.exec(r.coord?.value ?? '');
        if (!m) continue;
        const name = r.bLabel?.value ?? id;
        if (/^Q\d+$/.test(name)) continue; // ohne Namen
        seen.add(id);
        out.push([id, name, BASE_TYPES[r.type.value.split('/').pop()] ?? 0, round(Number(m[2]), 4), round(Number(m[1]), 4), r.cc?.value?.toLowerCase() ?? null]);
      }
      if (out.length < 500) throw new Error(L('zu wenige Stützpunkte in der Antwort', 'too few bases in the response'));
      mark('wikidata', true, L(`${out.length} Militärstützpunkte`, `${out.length} military bases`));
      return out;
    } catch (err) {
      mark('wikidata', false, err.message);
      throw err;
    }
  }));
}
