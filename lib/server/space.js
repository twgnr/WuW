// Sonnensystem: Bahnelemente der Kleinkörper und Bahnen von Raumsonden, beide von der NASA/JPL, ohne Schlüssel.
// - Small-Body Database: potenziell gefährliche Asteroiden (PHA), alle hellen Asteroiden (H < 9, darunter
//   die Zwergplaneten) und die nummerierten periodischen Kometen. Bahnelemente verschieben sich durch
//   Störungen der Planeten nur langsam – ein Abruf im Monat genügt; die Positionen rechnet der Browser.
// - Horizons: Raumsonden manövrieren, deshalb fertig berechnete Positionen (heliozentrisch, ICRF),
//   täglich von 30 Tagen zurück bis ein Jahr voraus. Der Browser rechnet dazwischen weich weiter.
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cached, fetchWithTimeout, mark } from './sources.js';
import { L } from '../i18n-core.js';

const DAY = 86400_000;
const jdToMs = (jd) => (jd - 2440587.5) * DAY;

function diskCached(file, maxAge, load) {
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < maxAge) {
    try { return JSON.parse(readFileSync(file, 'utf8')); } catch { /* kaputt – neu laden */ }
  }
  return load().then((data) => { writeFileSync(file, JSON.stringify(data)); return data; }).catch((err) => {
    // lieber alte Daten als gar keine
    if (existsSync(file)) { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { /* weiter */ } }
    throw err;
  });
}

// ───────────────────────── Kleinkörper (SBDB) ─────────────────────────

const SBDB = 'https://ssd-api.jpl.nasa.gov/sbdb_query.api';
const SB_FIELDS = 'full_name,a,e,i,om,w,ma,epoch,q,tp,H,diameter,per_y,pha,neo,class';
// „Hell“ (H < 9) sind fast nur große Transneptun-Objekte; den Hauptgürtel und die Trojaner deshalb
// eigens bis H < 13 (etwa 7.600 Objekte) – sonst wäre der Asteroidengürtel kaum zu sehen.
const SB_SETS = [
  ['pha', { 'sb-kind': 'a', 'sb-group': 'pha' }],
  ['bright', { 'sb-kind': 'a', 'sb-cdata': '{"AND":["H|LT|9"]}' }],
  ['belt', { 'sb-kind': 'a', 'sb-class': 'MBA,IMB,OMB,TJN', 'sb-cdata': '{"AND":["H|LT|13"]}' }],
  ['comet', { 'sb-kind': 'c', 'sb-ns': 'n' }],
];
// Version 3: volle Genauigkeit. Ohne full-prec rundet die SBDB auf vier Stellen (a = 2,766 statt
// 2,7655526) – das allein verschiebt Ceres nach 20 Jahren um gut 2 Mio. km.
const SB_VERSION = 3; // bei geänderter Auswahl erhöhen: verwirft den Plattenspeicher
// zehn signifikante Stellen genügen (Bahnfehler daraus weit unter einem Kilometer pro Jahrzehnt)
const num = (v) => (v == null || v === '' ? null : Number(Number(v).toPrecision(10)));

// Je Objekt ein kompaktes Feld:
// [Name, Art (a/c), a AE, e, i°, Ω°, ω°, M° zur Epoche (oder null), Epoche JD, Perihelzeit JD, H, Durchmesser km, Umlauf Jahre, PHA, NEO, Klasse]
export function smallBodies(cacheDir) {
  mkdirSync(cacheDir, { recursive: true });
  return cached(`space:bodies:${SB_VERSION}`, 24 * 3600_000, async () => {
    try {
      const data = await diskCached(join(cacheDir, `sbdb-v${SB_VERSION}.json`), 30 * DAY, async () => {
        const seen = new Map();
        for (const [, params] of SB_SETS) {
          const q = new URLSearchParams({ fields: SB_FIELDS, 'full-prec': '1', ...params });
          const j = await fetchWithTimeout(`${SBDB}?${q}`, { timeout: 90000 });
          const f = Object.fromEntries((j.fields ?? []).map((k, i) => [k, i]));
          for (const r of j.data ?? []) {
            const name = String(r[f.full_name] ?? '').trim();
            const e = num(r[f.e]);
            // nur geschlossene Bahnen; ohne große Halbachse lässt sich nichts rechnen
            if (!name || seen.has(name) || !(e < 1) || !(num(r[f.a]) > 0)) continue;
            seen.set(name, [
              name, params['sb-kind'], num(r[f.a]), e, num(r[f.i]), num(r[f.om]), num(r[f.w]), num(r[f.ma]), num(r[f.epoch]),
              num(r[f.tp]), num(r[f.H]), num(r[f.diameter]), num(r[f.per_y]), r[f.pha] === 'Y' ? 1 : 0, r[f.neo] === 'Y' ? 1 : 0, r[f.class] ?? null,
            ]);
          }
        }
        return { t: Date.now(), list: [...seen.values()] };
      });
      mark('sbdb', true, L(`${data.list.length} Kleinkörper`, `${data.list.length} small bodies`));
      return data;
    } catch (err) {
      mark('sbdb', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── Raumsonden (Horizons) ─────────────────────────

export const CRAFT = [
  ['-31', 'Voyager 1', L('Start 1977, seit 2012 im interstellaren Raum – das am weitesten entfernte Objekt von Menschenhand.', 'Launched 1977, in interstellar space since 2012 – the most distant human-made object.')],
  ['-32', 'Voyager 2', L('Start 1977, einzige Sonde bei Uranus und Neptun, seit 2018 im interstellaren Raum.', 'Launched 1977, the only probe to visit Uranus and Neptune, in interstellar space since 2018.')],
  ['-98', 'New Horizons', L('Flog 2015 an Pluto und 2019 an Arrokoth vorbei, jetzt im Kuipergürtel.', 'Flew past Pluto in 2015 and Arrokoth in 2019, now in the Kuiper belt.')],
  ['-96', 'Parker Solar Probe', L('Fliegt der Sonne so nah wie nichts zuvor – im Perihel schneller als 190 km/s.', 'Flies closer to the Sun than anything before – faster than 190 km/s at perihelion.')],
  ['-170', 'James Webb Space Telescope', L('Weltraumteleskop am Lagrange-Punkt L2, 1,5 Mio. km hinter der Erde.', 'Space telescope at Lagrange point L2, 1.5 million km beyond Earth.')],
  ['-61', 'Juno', L('Umkreist seit 2016 Jupiter.', 'In orbit around Jupiter since 2016.')],
  ['-159', 'Europa Clipper', L('Unterwegs zum Jupitermond Europa, Ankunft 2030.', 'En route to Jupiter\'s moon Europa, arriving 2030.')],
  ['-255', 'Psyche', L('Unterwegs zum Metall-Asteroiden (16) Psyche, Ankunft 2029.', 'En route to the metal asteroid (16) Psyche, arriving 2029.')],
  ['-121', 'BepiColombo', L('Europäisch-japanische Merkursonde.', 'European-Japanese Mercury probe.')],
  ['-144', 'Solar Orbiter', L('Europäische Sonnensonde mit Blick auf die Pole der Sonne.', 'European solar probe with a view of the Sun\'s poles.')],
  ['-28', 'JUICE', L('Europäische Sonde zu den Jupitermonden Ganymed, Kallisto und Europa, Ankunft 2031.', 'European probe to Jupiter\'s moons Ganymede, Callisto and Europa, arriving 2031.')],
  ['-49', 'Lucy', L('Besucht die Trojaner-Asteroiden auf der Jupiterbahn.', 'Visits the Trojan asteroids in Jupiter\'s orbit.')],
  ['-64', 'OSIRIS-APEX', L('Brachte 2023 Proben von Bennu zur Erde, jetzt unterwegs zu Apophis (2029).', 'Returned samples from Bennu to Earth in 2023, now en route to Apophis (2029).')],
  ['-91', 'Hera', L('Europäische Sonde zum Doppelasteroiden Didymos/Dimorphos (DART-Einschlag).', 'European probe to the binary asteroid Didymos/Dimorphos (DART impact).')],
];

const HORIZONS = 'https://ssd.jpl.nasa.gov/api/horizons.api';
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const MONTHS = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
// "A.D. 2027-APR-11 00:01:09.1855" → ms
function hzDate(s) {
  const m = String(s).match(/(\d{4})-([A-Z]{3})-(\d{2})/i);
  return m ? Date.UTC(+m[1], MONTHS[m[2].toUpperCase()], +m[3]) : null;
}

async function craftTrack(id, from, to) {
  const q = new URLSearchParams({
    format: 'json', COMMAND: `'${id}'`, EPHEM_TYPE: 'VECTORS', CENTER: "'500@10'", REF_PLANE: 'FRAME', VEC_TABLE: '1',
    CSV_FORMAT: 'YES', OUT_UNITS: 'KM-S', OBJ_DATA: 'NO', START_TIME: `'${isoDay(from)}'`, STOP_TIME: `'${isoDay(to)}'`, STEP_SIZE: "'1d'",
  });
  const j = await fetchWithTimeout(`${HORIZONS}?${q}`, { timeout: 45000 });
  const r = String(j.result ?? j.error ?? '');
  const body = r.split('$$SOE')[1]?.split('$$EOE')[0];
  if (!body) {
    // Bahnvorhersage endet früher oder beginnt später: Zeitraum kürzen und noch einmal
    const after = r.match(/No ephemeris for target .*? after (A\.D\. [^\s]+)/);
    const before = r.match(/No ephemeris for target .*? prior to (A\.D\. [^\s]+)/);
    const end = after && hzDate(after[1]);
    const start = before && hzDate(before[1]);
    if (end && end - DAY > from + DAY && end - DAY < to) return craftTrack(id, from, end - DAY);
    if (start && start + DAY < to && start + DAY > from) return craftTrack(id, start + DAY, to);
    throw new Error(r.slice(0, 160) || L('leere Antwort', 'empty response'));
  }
  const pos = [];
  let t0 = null;
  for (const line of body.trim().split('\n')) {
    const c = line.split(',').map((s) => s.trim());
    const jd = Number(c[0]), x = Number(c[2]), y = Number(c[3]), z = Number(c[4]);
    if (![jd, x, y, z].every(Number.isFinite)) continue;
    // TDB läuft der UTC um etwa 69 s voraus – für die Anzeige ohne Belang, trotzdem abziehen
    t0 ??= jdToMs(jd) - 69_184;
    pos.push([Math.round(x), Math.round(y), Math.round(z)]);
  }
  return { t0, step: DAY, pos };
}

// ───────────────────────── Planeten-Ephemeriden (Horizons) ─────────────────────────
// Lage und Geschwindigkeit der Planeten 1950–2100 (heliozentrisch, ICRF), so genau wie JPL selbst rechnet.
// Schrittweite je nach Umlaufzeit; der Browser interpoliert mit Hermite-Polynomen (Fehler unter ~1.000 km).
// Ändert sich nicht – einmal laden, auf der Platte behalten.
export const EPHEM_RANGE = ['1950-01-01', '2100-01-01'];
const PLANET_STEPS = [['mercury', '199', 4], ['venus', '299', 8], ['earth', '3', 8], ['mars', '499', 16], ['jupiter', '599', 32], ['saturn', '699', 64], ['uranus', '799', 128], ['neptune', '899', 128]];

async function vectors(command, start, stop, step, withVel, center = '500@10') {
  const q = new URLSearchParams({
    format: 'json', COMMAND: `'${command}'`, EPHEM_TYPE: 'VECTORS', CENTER: `'${center}'`, REF_PLANE: 'FRAME', VEC_TABLE: withVel ? '2' : '1',
    CSV_FORMAT: 'YES', OUT_UNITS: 'KM-S', OBJ_DATA: 'NO', START_TIME: `'${start}'`, STOP_TIME: `'${stop}'`, STEP_SIZE: `'${step}'`,
  });
  const j = await fetchWithTimeout(`${HORIZONS}?${q}`, { timeout: 120000 });
  const r = String(j.result ?? j.error ?? '');
  const body = r.split('$$SOE')[1]?.split('$$EOE')[0];
  if (!body) throw new Error(r.match(/(No ephemeris[^\n]*|No matches[^\n]*|ERROR[^\n]*)/)?.[1] ?? L('Horizons: leere Antwort', 'Horizons: empty response'));
  const pos = [], vel = [];
  let t0 = null;
  for (const line of body.trim().split('\n')) {
    const c = line.split(',').map((s) => s.trim());
    const jd = Number(c[0]);
    if (!Number.isFinite(jd)) continue;
    t0 ??= jdToMs(jd) - 69_184;
    pos.push(Math.round(Number(c[2])), Math.round(Number(c[3])), Math.round(Number(c[4])));
    // km/s mit Millimeter-Auflösung pro Sekunde
    if (withVel) vel.push(Math.round(Number(c[5]) * 1e6) / 1e6, Math.round(Number(c[6]) * 1e6) / 1e6, Math.round(Number(c[7]) * 1e6) / 1e6);
  }
  return { t0, pos, vel: withVel ? vel : null };
}

export function planetEphemeris(cacheDir) {
  mkdirSync(cacheDir, { recursive: true });
  return cached('space:planets', 7 * DAY, async () => {
    const data = await diskCached(join(cacheDir, 'planets-1950-2100.json'), 3650 * DAY, async () => {
      const out = {};
      for (const [key, id, step] of PLANET_STEPS) {
        const v = await vectors(id, EPHEM_RANGE[0], EPHEM_RANGE[1], `${step}d`, true);
        out[key] = { t0: v.t0, step: step * DAY, pos: v.pos, vel: v.vel };
      }
      return { range: EPHEM_RANGE.map((d) => Date.parse(`${d}T00:00:00Z`)), planets: out };
    });
    mark('horizons', true, L('Planeten-Ephemeriden 1950–2100', 'Planet ephemerides 1950–2100'));
    return data;
  }, { swr: true });
}

// ───────────────────────── Monde von Jupiter und Saturn (Horizons) ─────────────────────────
// Je Mond: Lage relativ zum Planeten (ICRF) ±15 Tage um heute, genau wie JPL (Schritt je nach
// Umlaufzeit), dazu die oskulierenden Bahnelemente von heute – damit rechnet der Browser weiter, wenn der
// Zeitraffer das Fenster verlässt (dann auf einige Grad genau, die Monde stören sich gegenseitig).
// [Horizons-ID, Name, Planet, Radius km, Farbe, Schritt in Stunden]
export const MOONS = [
  ['501', 'Io', 'jupiter', 1821.6, '#e9d36b', 1], ['502', 'Europa', 'jupiter', 1560.8, '#d8c9a8', 1],
  ['503', L('Ganymed', 'Ganymede'), 'jupiter', 2634.1, '#a99c8a', 2], ['504', L('Kallisto', 'Callisto'), 'jupiter', 2410.3, '#6f6457', 4],
  ['601', 'Mimas', 'saturn', 198.2, '#c9c9c9', 1], ['602', 'Enceladus', 'saturn', 252.1, '#f4f7fa', 1],
  ['603', 'Tethys', 'saturn', 531.1, '#dedede', 1], ['604', 'Dione', 'saturn', 561.4, '#d0d0d0', 2],
  ['605', 'Rhea', 'saturn', 763.8, '#c6c6c6', 2], ['606', 'Titan', 'saturn', 2574.7, '#dca54c', 6],
  ['607', 'Hyperion', 'saturn', 135, '#b3a28f', 6], ['608', 'Iapetus', 'saturn', 734.5, '#8b7b69', 12],
];
const PLANET_CENTER = { jupiter: '500@599', saturn: '500@699' };

async function moonElements(id, center, day) {
  const q = new URLSearchParams({
    format: 'json', COMMAND: `'${id}'`, EPHEM_TYPE: 'ELEMENTS', CENTER: `'${center}'`, REF_PLANE: 'FRAME', CSV_FORMAT: 'YES',
    OUT_UNITS: 'KM-S', OBJ_DATA: 'NO', START_TIME: `'${day}'`, STOP_TIME: `'${day} 00:01'`, STEP_SIZE: "'1d'",
  });
  const j = await fetchWithTimeout(`${HORIZONS}?${q}`, { timeout: 45000 });
  const row = String(j.result ?? '').split('$$SOE')[1]?.split('$$EOE')[0]?.trim().split('\n')[0];
  if (!row) throw new Error(L('Horizons: keine Bahnelemente', 'Horizons: no orbital elements'));
  // JDTDB, Datum, EC, QR, IN, OM, W, Tp, N (°/s), MA, TA, A, AD, PR
  const c = row.split(',').map((s) => Number(s.trim()));
  return { epoch: jdToMs(c[0]) - 69_184, e: c[2], i: c[4], om: c[5], w: c[6], n: c[8], ma: c[9], a: c[11] };
}

export function moons(cacheDir) {
  mkdirSync(cacheDir, { recursive: true });
  return cached('space:moons', 12 * 3600_000, async () => {
    const data = await diskCached(join(cacheDir, 'moons.json'), DAY, async () => {
      const now = Date.now();
      const day = isoDay(now);
      const list = [];
      // Nacheinander, Horizons mag keine vielen gleichzeitigen Abfragen
      for (const [id, name, planet, r, color, stepH] of MOONS) {
        try {
          const center = PLANET_CENTER[planet];
          const v = await vectors(id, isoDay(now - 15 * DAY), isoDay(now + 15 * DAY), `${stepH}h`, false, center);
          const el = await moonElements(id, center, day);
          list.push({ id, name, planet, r: r * 1000, color, t0: v.t0, step: stepH * 3600_000, pos: v.pos, el });
        } catch { /* einzelner Mond fehlt – die anderen trotzdem */ }
      }
      if (!list.length) throw new Error(L('Horizons: keine Monde abrufbar', 'Horizons: no moons available'));
      return { t: now, list };
    });
    mark('horizons', true, L(`${data.list.length} Monde`, `${data.list.length} moons`));
    return data;
  }, { swr: true });
}

// ───────────────────────── Ephemeride eines Kleinkörpers (Horizons) ─────────────────────────
// Für das ausgewählte Objekt: JPLs vollständiges Modell (alle Planeten, große Asteroiden, Relativität,
// bei Kometen das ausströmende Gas). Fein (1 Tag) für ein Jahr zurück bis fünf Jahre voraus, grob
// (10 Tage) für 1950–2100.
function horizonsCommand(name) {
  const comet = name.match(/^(\d+[PDI])\//) ?? name.match(/^([PCDXI]\/\d{4} [A-Z]+\d*)/);
  if (comet) return `DES=${comet[1]}; CAP;`;
  const num = name.match(/^(\d+)\s/);
  if (num) return `${num[1]};`;
  const des = name.match(/\(([^)]+)\)/)?.[1] ?? name;
  return `DES=${des};`;
}

export function smallBodyEphemeris(name) {
  const clean = String(name ?? '').trim().slice(0, 80);
  if (!clean) throw Object.assign(new Error(L('name nötig', 'name required')), { status: 400 });
  return cached(`space:ephem:${clean}`, DAY, async () => {
    const cmd = horizonsCommand(clean);
    const now = Date.now();
    const [fine, coarse] = await Promise.all([
      vectors(cmd, isoDay(now - 365 * DAY), isoDay(now + 5 * 365 * DAY), '1d', false),
      vectors(cmd, EPHEM_RANGE[0], EPHEM_RANGE[1], '10d', false),
    ]);
    return { name: clean, fine: { t0: fine.t0, step: DAY, pos: fine.pos }, coarse: { t0: coarse.t0, step: 10 * DAY, pos: coarse.pos } };
  });
}

export function spacecraft(cacheDir) {
  mkdirSync(cacheDir, { recursive: true });
  return cached('space:craft', 6 * 3600_000, async () => {
    const data = await diskCached(join(cacheDir, 'horizons.json'), DAY, async () => {
      const now = Date.now();
      const list = [];
      let failed = 0;
      // Nacheinander: Horizons bittet darum, nicht viele Abfragen gleichzeitig zu stellen.
      for (const [id, name, desc] of CRAFT) {
        try {
          const tr = await craftTrack(id, now - 30 * DAY, now + 365 * DAY);
          if (tr.pos.length >= 2) list.push({ id, name, desc, ...tr });
        } catch { failed++; }
      }
      if (!list.length) throw new Error(L('Horizons: keine Sonde abrufbar', 'Horizons: no spacecraft available'));
      return { t: now, list, failed };
    });
    mark('horizons', true, L(`${data.list.length} Raumsonden`, `${data.list.length} spacecraft`));
    return data;
  }, { swr: true });
}
