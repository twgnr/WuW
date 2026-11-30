// Konfliktlage: Frontverlauf in der Ukraine (DeepStateMap, mit Archiv seit 2022), Meldungen über
// Kämpfe und Gewalt weltweit (GDELT, automatisch aus Nachrichten) und – mit Zugang – geprüfte
// Konfliktereignisse von ACLED.
import { inflateRawSync } from 'node:zlib';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { cached, fetchWithTimeout, mark, shared } from './sources.js';
import { economy } from './economy.js';
import { L } from '../i18n-core.js';

// ───────────────────────── Frontverlauf Ukraine (DeepStateMap) ─────────────────────────
// DeepStateMap ist ein ukrainisches OSINT-Projekt; die Karte enthält auch politische
// Kennzeichnungen außerhalb des Kriegsgebiets. Übernommen werden nur die Lage im Kriegsgebiet:
// besetzt, seit 2014 besetzt (Krim, Teile von Donezk und Luhansk), unklar/umkämpft, Angriffsrichtungen.
const DS = 'https://deepstatemap.live/api/history';
const KINDS = {
  'status.occupied': 'occupied',
  'status.unknown': 'contested',
  'territories.crimea': 'occupied2014',
  'territories.ordlo': 'occupied2014',
  'territories.tuzla': 'occupied2014',
};
const R_KM = 6371.0088;

// Fläche eines Rings aus [Länge, Breite] in km² (Kugelnäherung).
function ringArea(ring) {
  let s = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [l1, p1] = ring[i], [l2, p2] = ring[i + 1];
    s += ((l2 - l1) * Math.PI / 180) * (2 + Math.sin(p1 * Math.PI / 180) + Math.sin(p2 * Math.PI / 180));
  }
  return Math.abs((s * R_KM * R_KM) / 2);
}

// Art eines Kartenelements. Neuere Stände tragen einen Schlüssel („geoJSON.status.occupied“),
// ältere (2022/23) nur den ukrainischen Namen.
function classify(name) {
  const key = /geoJSON\.([\w.-]+)/.exec(name)?.[1];
  if (key) return key === 'status.attack_direction' ? 'attack' : KINDS[key] ?? null;
  const first = name.split('///')[0].replace(/\s+/g, ' ').trim();
  if (/Крим|Crimea/i.test(name) && /Окупован|Occupied/i.test(name)) return 'occupied2014';
  if (/ОРДЛО|ORDLO|CADR/i.test(name)) return 'occupied2014';
  if (first === 'Окуповано') return 'occupied';
  if (first === 'Під питанням' || first === 'Статус невідомий') return 'contested';
  if (first.startsWith('Напрямок удару')) return 'attack';
  return null;
}
const flatGeoms = (g) => (!g ? [] : g.type === 'GeometryCollection' ? g.geometries.flatMap(flatGeoms) : [g]);

function parseFront(features, id, digits = 4) {
  const k = 10 ** digits;
  const r = (v) => Math.round(v * k) / k;
  const areas = [];
  const attacks = [];
  const km2 = { occupied: 0, occupied2014: 0, contested: 0 };
  for (const f of features ?? []) {
    const kind = classify(f.properties?.name ?? '');
    if (!kind) continue;
    for (const g of flatGeoms(f.geometry)) {
      if (kind === 'attack') {
        if (g.type === 'Point') attacks.push([r(g.coordinates[0]), r(g.coordinates[1])]);
        continue;
      }
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      for (const poly of polys) {
        const rings = poly.map((ring) => ring.map(([lon, lat]) => [r(lon), r(lat)])).filter((x) => x.length >= 4);
        if (!rings.length) continue;
        km2[kind] += Math.max(0, ringArea(rings[0]) - rings.slice(1).reduce((a, x) => a + ringArea(x), 0));
        areas.push({ kind, rings });
      }
    }
  }
  return { id: Number(id), t: Number(id) * 1000, areas, attacks, km2: Object.fromEntries(Object.entries(km2).map(([key, v]) => [key, Math.round(v)])) };
}

// Archivabrufe nacheinander und mit Abstand – DeepStateMap ist ein kleines Projekt.
let dsQueue = Promise.resolve();
function politely(fn) {
  const job = dsQueue.then(fn).finally(() => new Promise((res) => setTimeout(res, 800)));
  dsQueue = job.catch(() => {});
  return job;
}
const frames = (shared.dsFrames ??= new Map()); // id → Stand (nur die zuletzt genutzten)

/**
 * Stand der Front: ohne id der neueste, sonst ein Stand aus dem Archiv (wird unter data/cache gespeichert).
 * @param {string} cacheDir
 * @param {string | null} [id]
 */
export async function frontline(cacheDir, id = null) {
  if (!id) {
    return cached('frontline', 30 * 60_000, async () => {
      try {
        const j = await fetchWithTimeout(`${DS}/last`, { timeout: 30000 });
        const d = parseFront(j.map?.features, j.id);
        if (!d.areas.length) throw new Error(L('keine Gebiete in der Antwort', 'no areas in the response'));
        mark('deepstate', true, L(`${d.areas.length} Gebiete, Stand ${new Date(d.t).toLocaleDateString('de-DE')}`, `${d.areas.length} areas, as of ${new Date(d.t).toLocaleDateString('en-GB')}`));
        return d;
      } catch (err) {
        mark('deepstate', false, err.message);
        throw err;
      }
    }, { swr: true });
  }
  if (!/^\d{9,11}$/.test(String(id))) throw Object.assign(new Error(L('ungültige Kennung', 'invalid identifier')), { status: 400 });
  const d = await archived(cacheDir, String(id));
  return { data: d, age: 0 };
}

async function archived(cacheDir, id) {
  if (frames.has(id)) return frames.get(id);
  const dir = join(cacheDir, 'deepstate');
  const file = join(dir, `${id}.json`);
  let d = null;
  try { d = JSON.parse(await readFile(file, 'utf8')); } catch { /* noch nicht gespeichert */ }
  if (!d) {
    d = await politely(async () => {
      const j = await fetchWithTimeout(`${DS}/${id}/geojson`, { timeout: 45000 });
      return parseFront(j.features ?? j.map?.features, id, 3);
    });
    await mkdir(dir, { recursive: true });
    await writeFile(file, JSON.stringify(d));
  }
  frames.set(id, d);
  if (frames.size > 30) frames.delete(frames.keys().next().value);
  return d;
}

/** Alle Stände des Archivs als [Kennung, Zeit ms], älteste zuerst. */
export function frontHistory() {
  return cached('frontline:history', 3600_000, async () => {
    const list = await fetchWithTimeout(`${DS}/public`, { timeout: 45000 });
    return list.map((x) => [x.id, x.id * 1000]).filter(([id]) => Number.isFinite(id)).sort((a, b) => a[0] - b[0]);
  }, { swr: true });
}

// Flächenverlauf: je Monat der erste Stand, dazu der neueste. Wird im Hintergrund aufgebaut
// (ein Abruf alle paar Sekunden) und unter data/cache/deepstate/series.json gespeichert.
const series = (shared.dsSeries ??= { points: null, running: false, total: 0, error: null });

export async function frontSeries(cacheDir) {
  const file = join(cacheDir, 'deepstate', 'series.json');
  if (!series.points) {
    try { series.points = new Map(JSON.parse(await readFile(file, 'utf8'))); } catch { series.points = new Map(); }
  }
  const hist = (await frontHistory()).data;
  const byMonth = new Map();
  for (const [id, t] of hist) {
    const m = new Date(t).toISOString().slice(0, 7);
    if (!byMonth.has(m)) byMonth.set(m, id);
  }
  const want = [...byMonth.values()];
  if (hist.length && !want.includes(hist.at(-1)[0])) want.push(hist.at(-1)[0]);
  series.total = want.length;
  const missing = want.filter((id) => !series.points.has(String(id)));
  if (missing.length && !series.running) {
    series.running = true;
    (async () => {
      for (const id of missing) {
        try {
          const d = await archived(cacheDir, String(id));
          series.points.set(String(id), [d.t, d.km2.occupied, d.km2.occupied2014, d.km2.contested]);
          await mkdir(join(cacheDir, 'deepstate'), { recursive: true });
          await writeFile(file, JSON.stringify([...series.points]));
          series.error = null;
        } catch (err) {
          series.error = err.message;
        }
      }
      series.running = false;
    })();
  }
  const points = want.map((id) => series.points.get(String(id))).filter(Boolean).sort((a, b) => a[0] - b[0]);
  return { data: { total: series.total, done: points.length, running: series.running, error: series.error, points }, age: 0 };
}

// ───────────────────────── Kampf- und Gewaltmeldungen (GDELT) ─────────────────────────
// GDELT wertet alle 15 Minuten Nachrichten aus aller Welt aus und legt die erkannten Ereignisse
// mit Ort ab (CAMEO-Kodierung). Das ist automatisch und fehleranfällig – deshalb zählen nur
// genaue Orte (Stadt, Landmarke) und ein Ort erscheint erst ab zwei verschiedenen Artikeln.
const GDELT = 'https://data.gdeltproject.org/gdeltv2';
const SLOT = 15 * 60_000;
const WINDOW = 24 * 3600_000;
const MIN_REPORTS = 2;

const CODES = {
  183: L('Bombenanschlag', 'Bombing'), 1831: L('Selbstmordanschlag', 'Suicide bombing'), 1832: L('Autobombe', 'Car bombing'),
  1833: L('Sprengfalle', 'Roadside bombing'), 1834: L('Bombenanschlag', 'Bombing'),
  185: L('Attentatsversuch', 'Attempted assassination'), 186: L('Attentat', 'Assassination'),
  190: L('Militärische Gewalt', 'Military force'), 191: L('Blockade', 'Blockade'), 192: L('Besetzung', 'Occupation'),
  193: L('Gefechte mit Handfeuerwaffen', 'Small arms fighting'), 194: L('Artillerie / Panzer', 'Artillery / tanks'),
  195: L('Luftangriff', 'Airstrike'), 1951: L('Luftangriff mit Präzisionswaffen', 'Precision airstrike'),
  1952: L('Drohnenangriff', 'Drone strike'), 196: L('Bruch der Waffenruhe', 'Ceasefire violation'),
  200: L('Massengewalt', 'Unconventional mass violence'), 201: L('Vertreibung', 'Mass expulsion'), 202: L('Massentötung', 'Mass killing'),
  203: L('Ethnische Säuberung', 'Ethnic cleansing'), 204: L('Massenvernichtungswaffen', 'Weapons of mass destruction'),
  2041: L('Chemische / biologische Waffen', 'Chemical / biological weapons'), 2042: L('Atomwaffe', 'Nuclear weapons'),
};
const WAR_CODES = new Set(['194', '195', '1951', '1952', '196', '204', '2041', '2042']);
// Angriffe vor Ort: Bomben, Artillerie, Luft- und Drohnenangriffe
const KINETIC = /^(183|194|195)/;
const ARMED = new Set(['MIL', 'REB', 'INS', 'SEP', 'UAF']); // Streitkräfte, Rebellen, Aufständische, Separatisten, bewaffnete Gruppen
const g = (shared.gdelt ??= { files: new Map() }); // Zeitstempel → Ereignisse (eine Datei je 15 Minuten)

// Erste Datei aus einem ZIP (GDELT legt genau eine CSV hinein).
function unzipFirst(buf) {
  if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error(L('kein ZIP', 'not a ZIP'));
  let size = buf.readUInt32LE(18);
  const method = buf.readUInt16LE(8);
  const start = 30 + buf.readUInt16LE(26) + buf.readUInt16LE(28);
  if (!size) {
    // Größe steht nur im Inhaltsverzeichnis am Ende
    const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) throw new Error(L('ZIP ohne Verzeichnis', 'ZIP without directory'));
    size = buf.readUInt32LE(buf.readUInt32LE(eocd + 16) + 20);
  }
  const data = buf.subarray(start, start + size);
  return (method === 8 ? inflateRawSync(data) : data).toString('utf8');
}

const stampOf = (ms) => new Date(ms).toISOString().replace(/\D/g, '').slice(0, 14);
const msOf = (s) => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14));

function parseEvents(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const f = line.split('\t');
    if (f.length < 61) continue;
    const code = f[26];
    if (!(code.startsWith('19') || code.startsWith('20') || /^18[356]/.test(code))) continue;
    if (f[51] !== '3' && f[51] !== '4') continue; // nur Städte und Landmarken, keine Länder- oder Regionsmitten
    const lat = Number(f[56]), lon = Number(f[57]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
    const armed = [f[12], f[13], f[14], f[22], f[23], f[24]].some((t) => ARMED.has(t));
    // „Gewalt“, „Blockade“, „Besetzung“ sind ohne bewaffnete Akteure meist Kriminalität oder Wirtschaft.
    if ((code === '190' || code === '191' || code === '192') && !armed) continue;
    out.push({
      lat, lon, fid: f[58] || `${lat.toFixed(2)},${lon.toFixed(2)}`, place: f[52], cc: f[53], code, url: f[60]?.trim(),
      t: f[59] ? msOf(f[59]) : null, war: armed || WAR_CODES.has(code),
    });
  }
  return out;
}

async function loadFile(stamp) {
  const buf = await fetchWithTimeout(`${GDELT}/${stamp}.export.CSV.zip`, { as: 'buffer', timeout: 30000 });
  return parseEvents(unzipFirst(buf));
}

async function refreshGdelt() {
  const last = await fetchWithTimeout(`${GDELT}/lastupdate.txt`, { as: 'text' });
  const latest = /(\d{14})\.export\.CSV\.zip/.exec(last)?.[1];
  if (!latest) throw new Error(L('lastupdate.txt unverständlich', 'lastupdate.txt unreadable'));
  const latestMs = msOf(latest);
  const stamps = [];
  for (let t = latestMs; t > latestMs - WINDOW; t -= SLOT) stamps.push(stampOf(t));
  const want = new Set(stamps);
  for (const k of g.files.keys()) if (!want.has(k)) g.files.delete(k);
  const missing = stamps.filter((s) => !g.files.has(s));
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < missing.length) {
      const s = missing[next++];
      try {
        g.files.set(s, await loadFile(s));
      } catch (err) {
        // Fehlt eine ältere Datei endgültig, nicht ständig neu versuchen.
        if (/HTTP 404/.test(err.message) && latestMs - msOf(s) > 3600_000) g.files.set(s, []);
      }
    }
  }));
  return { loaded: [...g.files.keys()].length, total: stamps.length };
}

// Lesbarer Titel aus der Artikeladresse (GDELT liefert keine Überschriften).
function titleOf(url) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').map((p) => decodeURIComponent(p)).filter((p) => /[-_]/.test(p) && /[a-zA-Z]{3}/.test(p));
    const best = parts.sort((a, b) => b.length - a.length)[0];
    const host = u.hostname.replace(/^www\./, '');
    if (!best) return { title: host, host };
    const words = best.replace(/\.(s?html?|php|aspx?|cms)$/i, '').split(/[-_\s]+/)
      // Kennungen am Ende und lange Nummern weglassen (z. B. „…-e958-11f1-96ed“, „-20261126“)
      .filter((w) => w && !/^\d{5,}$/.test(w) && !/^(?=[a-z]*\d)[a-f0-9]{4,}$/i.test(w))
      .join(' ').trim();
    return { title: words ? words[0].toUpperCase() + words.slice(1) : host, host };
  } catch {
    return { title: url, host: '' };
  }
}

const near = (lat1, lon1, lat2, lon2, km) => {
  const dLat = (lat2 - lat1) * Math.PI / 180, dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.sqrt(a)) <= km;
};

function aggregate(capitals) {
  const spots = new Map();
  for (const list of g.files.values()) {
    for (const e of list) {
      let s = spots.get(e.fid);
      if (!s) { s = { fid: e.fid, place: e.place, cc: e.cc, lat: e.lat, lon: e.lon, urls: new Map(), codes: new Map(), war: 0, kinetic: 0, n: 0 }; spots.set(e.fid, s); }
      s.n++;
      if (e.war) s.war++;
      if (KINETIC.test(e.code)) s.kinetic++;
      s.codes.set(e.code, (s.codes.get(e.code) ?? 0) + 1);
      if (e.url && (!s.urls.has(e.url) || s.urls.get(e.url) < e.t)) s.urls.set(e.url, e.t);
    }
  }
  const kept = [];
  for (const s of spots.values()) {
    // Kriegsgeschehen ab zwei Artikeln; reine Gewalttaten (meist Kriminalität) erst ab vier.
    s.isWar = s.war / s.n >= 0.5;
    if (s.urls.size < (s.isWar ? MIN_REPORTS : 4)) continue;
    s.capital = capitals.some(([lat, lon]) => near(s.lat, s.lon, lat, lon, 35));
    kept.push(s);
  }
  // Hauptstädte erscheinen oft nur, weil dort über einen Krieg berichtet oder verhandelt wird.
  // Sie bleiben nur, wenn es im selben Land anderswo mindestens fünf Kampfmeldungen gibt
  // oder mindestens 30 % der Meldungen Angriffe vor Ort beschreiben (Kyjiw ja, Washington nein).
  const support = new Map();
  for (const s of kept) if (s.isWar && !s.capital && s.cc) support.set(s.cc, (support.get(s.cc) ?? 0) + s.urls.size);
  let dropped = 0;
  const out = [];
  for (const s of kept) {
    if (s.capital && (support.get(s.cc) ?? 0) < 5 && s.kinetic / s.n < 0.3) { dropped++; continue; }
    const parts = s.place.split(',').map((p) => p.trim()).filter(Boolean);
    const merged = new Map();
    for (const [c, n] of s.codes) {
      const k = CODES[c] ?? CODES[c.slice(0, 3)] ?? `CAMEO ${c}`;
      merged.set(k, (merged.get(k) ?? 0) + n);
    }
    const articles = [...s.urls.entries()].sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0)).slice(0, 6)
      .map(([url, t]) => ({ url, t, ...titleOf(url) }));
    out.push({
      id: String(s.fid), name: parts[0] ?? s.place, region: parts.length > 2 ? parts[1] : null, country: parts.at(-1) ?? '',
      lat: s.lat, lon: s.lon, reports: s.urls.size, kind: s.isWar ? 'war' : 'violence', capital: s.capital,
      kinds: [...merged.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3),
      last: articles[0]?.t ?? null, articles,
    });
  }
  return { list: out.sort((a, b) => b.reports - a.reports).slice(0, 400), dropped };
}

export function conflicts(cacheDir) {
  return cached('conflicts', 15 * 60_000, async () => {
    try {
      const [{ loaded, total }, eco] = await Promise.all([refreshGdelt(), economy(cacheDir).catch(() => null)]);
      const capitals = eco ? Object.values(eco.data).map((c) => c.cap).filter(Boolean) : [];
      const { list, dropped } = aggregate(capitals);
      mark('gdelt', true, L(`${list.length} Orte (${dropped} Hauptstädte ohne Kämpfe im Land ausgefiltert), ${loaded}/${total} Viertelstunden`,
        `${list.length} places (${dropped} capitals without fighting in the country filtered out), ${loaded}/${total} quarter hours`));
      return list;
    } catch (err) {
      mark('gdelt', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── ACLED (optional, Konto nötig) ─────────────────────────
// Geprüfte Konfliktereignisse (Gefechte, Explosionen und Fernangriffe, Gewalt gegen Zivilisten)
// mit Todeszahlen. ACLED aktualisiert wöchentlich, die Daten sind also einige Tage alt.
// Zugang: kostenloses myACLED-Konto, nur nicht-kommerzielle Nutzung, Quellennennung Pflicht.
export const acledEnabled = () => Boolean(process.env.ACLED_EMAIL && process.env.ACLED_PASSWORD);
const acledTok = (shared.acledToken ??= { access: null, refresh: null, exp: 0, refreshExp: 0 });
const ACLED_TYPES = {
  Battles: L('Gefechte', 'Battles'), 'Explosions/Remote violence': L('Explosionen / Fernangriffe', 'Explosions/Remote violence'),
  'Violence against civilians': L('Gewalt gegen Zivilisten', 'Violence against civilians'),
};
const ACLED_SUB = {
  'Armed clash': L('Bewaffneter Zusammenstoß', 'Armed clash'), 'Government regains territory': L('Regierung erobert Gebiet zurück', 'Government regains territory'),
  'Non-state actor overtakes territory': L('Bewaffnete Gruppe erobert Gebiet', 'Non-state actor overtakes territory'),
  'Shelling/artillery/missile attack': L('Beschuss / Artillerie / Raketen', 'Shelling/artillery/missile attack'),
  'Air/drone strike': L('Luft- / Drohnenangriff', 'Air/drone strike'), 'Remote explosive/landmine/IED': L('Sprengfalle / Mine', 'Remote explosive/landmine/IED'),
  'Suicide bomb': L('Selbstmordanschlag', 'Suicide bomb'), Grenade: L('Granate', 'Grenade'), 'Chemical weapon': L('Chemiewaffe', 'Chemical weapon'),
  'Attack': L('Angriff', 'Attack'), 'Abduction/forced disappearance': L('Entführung', 'Abduction/forced disappearance'), 'Sexual violence': L('Sexuelle Gewalt', 'Sexual violence'),
};

async function acledToken() {
  if (acledTok.access && Date.now() < acledTok.exp) return acledTok.access;
  const ask = async (form) => {
    const res = await fetch('https://acleddata.com/oauth/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form), signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(L(`ACLED-Anmeldung fehlgeschlagen (HTTP ${res.status})`, `ACLED login failed (HTTP ${res.status})`));
    return res.json();
  };
  let j = null;
  if (acledTok.refresh && Date.now() < acledTok.refreshExp) {
    try { j = await ask({ refresh_token: acledTok.refresh, grant_type: 'refresh_token', client_id: 'acled' }); } catch { j = null; }
  }
  j ??= await ask({ username: process.env.ACLED_EMAIL, password: process.env.ACLED_PASSWORD, grant_type: 'password', client_id: 'acled', scope: 'authenticated' });
  acledTok.access = j.access_token;
  acledTok.exp = Date.now() + ((j.expires_in ?? 86400) - 300) * 1000;
  if (j.refresh_token) { acledTok.refresh = j.refresh_token; acledTok.refreshExp = Date.now() + 13 * 86400_000; }
  return acledTok.access;
}

export function acledEvents() {
  if (!acledEnabled()) throw Object.assign(new Error(L('ACLED_EMAIL / ACLED_PASSWORD fehlen', 'ACLED_EMAIL / ACLED_PASSWORD missing')), { status: 400 });
  return cached('acled', 3 * 3600_000, async () => {
    try {
      const day = (ms) => new Date(ms).toISOString().slice(0, 10);
      const params = new URLSearchParams({
        _format: 'json', event_date: `${day(Date.now() - 21 * 86400_000)}|${day(Date.now())}`, event_date_where: 'BETWEEN',
        event_type: Object.keys(ACLED_TYPES).join('|'),
        fields: 'event_id_cnty|event_date|event_type|sub_event_type|actor1|actor2|country|admin1|location|latitude|longitude|fatalities|notes|source',
        limit: '5000',
      });
      const rows = [];
      let cursor = '0';
      for (let page = 0; page < 8 && cursor != null; page++) {
        params.set('cursor', cursor);
        let j = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          const res = await fetch(`https://acleddata.com/api/acled/read?${params}`, {
            headers: { Authorization: `Bearer ${await acledToken()}`, Accept: 'application/json' }, signal: AbortSignal.timeout(60000),
          });
          if (res.status === 401 && attempt === 0) { acledTok.access = null; continue; }
          if (!res.ok) {
            // ACLED erklärt Ablehnungen im Text (etwa: Zugangsstufe erlaubt keine aktuellen Daten)
            let why = '';
            try { const b = await res.json(); why = String(b?.message ?? b?.error ?? b?.messages?.[0] ?? '').slice(0, 200); } catch { /* kein JSON */ }
            // 403 trotz gültiger Anmeldung: die Zugangsstufe des Kontos umfasst keine aktuellen Daten
            const hint = res.status === 403 ? L(' (Zugangsstufe des ACLED-Kontos erlaubt keine Daten der letzten Wochen)', ' (ACLED account access level does not include data from recent weeks)') : '';
            throw new Error(`HTTP ${res.status}${why ? ` – ${why}` : ''}${hint}`);
          }
          j = await res.json();
          break;
        }
        rows.push(...(j?.data ?? []));
        cursor = j?.next_cursor != null ? String(j.next_cursor) : null;
      }
      // Nach Ort bündeln
      const spots = new Map();
      for (const e of rows) {
        const lat = Number(e.latitude), lon = Number(e.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const key = `${e.country}|${e.admin1}|${e.location}`;
        let s = spots.get(key);
        if (!s) { s = { id: `acled:${key}`, name: e.location, region: e.admin1 || null, country: e.country, lat, lon, n: 0, fatalities: 0, subs: new Map(), events: [] }; spots.set(key, s); }
        s.n++;
        s.fatalities += Number(e.fatalities) || 0;
        const sub = ACLED_SUB[e.sub_event_type] ?? e.sub_event_type;
        s.subs.set(sub, (s.subs.get(sub) ?? 0) + 1);
        s.events.push(e);
      }
      const list = [...spots.values()].map((s) => {
        const ev = s.events.sort((a, b) => String(b.event_date).localeCompare(String(a.event_date)));
        return {
          id: s.id, name: s.name, region: s.region, country: s.country, lat: s.lat, lon: s.lon,
          reports: s.n, fatalities: s.fatalities, kind: 'acled', last: Date.parse(ev[0].event_date),
          kinds: [...s.subs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3),
          events: ev.slice(0, 5).map((e) => ({
            date: e.event_date, type: ACLED_SUB[e.sub_event_type] ?? e.sub_event_type, fatalities: Number(e.fatalities) || 0,
            actors: [e.actor1, e.actor2].filter(Boolean).join(' – '), notes: String(e.notes ?? '').slice(0, 400), source: e.source ?? '',
          })),
        };
      }).sort((a, b) => b.reports + b.fatalities / 5 - (a.reports + a.fatalities / 5)).slice(0, 1500);
      mark('acled', true, L(`${rows.length} Ereignisse (21 Tage) an ${list.length} Orten`, `${rows.length} events (21 days) at ${list.length} places`));
      return list;
    } catch (err) {
      mark('acled', false, err.message);
      throw err;
    }
  }, { swr: true });
}
