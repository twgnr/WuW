// Seewarnungen und Überfälle auf Schiffe von der NGA (US National Geospatial-Intelligence Agency,
// Maritime Safety Information, msi.nga.mil, ohne Schlüssel, gemeinfrei):
// - Navigationswarnungen NAVAREA IV (Westatlantik), NAVAREA XII (Ostpazifik) und die weltweiten
//   HYDROLANT, HYDROPAC, HYDROARC. Die Lage steht nur im Fließtext („17-49.50N 077-08.10W“) –
//   Flächen, Linien, Kreise und Punkte werden hier herausgelesen.
// - ASAM (Anti-Shipping Activity Messages): Piraterie, Überfälle, verdächtige Annäherungen.
// Die MSI-Schnittstelle ist zeitweise wegen Wartung abgeschaltet. Dann helfen die „Daily Memorandum“-
// Textdateien, die NGA auf der Wartungsseite weiter anbietet (täglich, alle gültigen Warnungen),
// und für ASAM der zuletzt erfolgreich geladene Stand auf der Platte.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { cached, fetchWithTimeout, mark } from './sources.js';
import { L } from '../i18n-core.js';

const MSI = 'https://msi.nga.mil';
const r3 = (v) => Math.round(v * 1000) / 1000;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// NGA-Kürzel der Gebiete (Schnittstelle) bzw. Dateinamen der Tagesübersicht
const AREAS = {
  4: 'NAVAREA IV', 12: 'NAVAREA XII', A: 'HYDROLANT', P: 'HYDROPAC', C: 'HYDROARC',
};
const DAILY = [['IV', 'NAVAREA IV'], ['XII', 'NAVAREA XII'], ['LAN', 'HYDROLANT'], ['PAC', 'HYDROPAC'], ['ARC', 'HYDROARC']];

// Die MSI-Wartungsseite kommt als HTML mit Status 503 – als eigener Fehlertext erkennbar machen.
async function msi(path, opts = {}) {
  try {
    return await fetchWithTimeout(`${MSI}${path}`, { timeout: 60000, headers: { Accept: 'application/json' }, ...opts });
  } catch (err) {
    if (/HTTP 503/.test(err.message)) throw new Error(L('NGA MSI in Wartung (HTTP 503)', 'NGA MSI under maintenance (HTTP 503)'));
    throw err;
  }
}

function readDisk(file) {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null; } catch { return null; }
}
function writeDisk(dir, file, data) {
  try { mkdirSync(dir, { recursive: true }); writeFileSync(file, JSON.stringify(data)); } catch { /* nur Rückfall */ }
}

// ───────────────────────── Zeiten ─────────────────────────

// Datum-Zeit-Gruppe „251439Z NOV 26“ bzw. „251439Z NOV 2026“
function dtg(ddhhmm, mon, yy) {
  const m = MONTHS.indexOf(String(mon).toUpperCase());
  if (m < 0 || !/^\d{6}$/.test(ddhhmm)) return null;
  let y = Number(yy);
  if (!Number.isFinite(y)) return null;
  if (y < 100) y += 2000;
  return Date.UTC(y, m, Number(ddhhmm.slice(0, 2)), Number(ddhhmm.slice(2, 4)), Number(ddhhmm.slice(4, 6)));
}

// Zeitpunkt ohne Jahr (und evtl. ohne Monat) nahe einem Bezugszeitpunkt
function near(ddhhmm, mon, ref) {
  const d = new Date(ref);
  let m = mon ? MONTHS.indexOf(mon) : d.getUTCMonth();
  if (m < 0) m = d.getUTCMonth();
  let t = Date.UTC(d.getUTCFullYear(), m, Number(ddhhmm.slice(0, 2)), Number(ddhhmm.slice(2, 4)), Number(ddhhmm.slice(4, 6)));
  if (t < ref - 200 * 86400_000) t = Date.UTC(d.getUTCFullYear() + 1, m, Number(ddhhmm.slice(0, 2)), Number(ddhhmm.slice(2, 4)), Number(ddhhmm.slice(4, 6)));
  return t;
}

// Gültigkeit: „CANCEL THIS MSG 092045Z DEC 26.“ und Wirkzeit „262200Z NOV TO 091945Z DEC“
function times(text, issued) {
  const c = text.match(/CANCEL THIS MSG\s+(\d{6})Z\s+([A-Z]{3})\s+(\d{2,4})/);
  const cancel = c ? dtg(c[1], c[2], c[3]) : null;
  let from = null, to = null;
  const w = text.match(/\b(\d{6})Z(?:\s+([A-Z]{3}))?(?:\s+\d{2,4})?\s+(?:TO|UNTIL|THRU)\s+(\d{6})Z(?:\s+([A-Z]{3}))?/);
  if (w && issued) {
    const mon2 = MONTHS.includes(w[4]) ? w[4] : null;
    const mon1 = MONTHS.includes(w[2]) ? w[2] : mon2;
    to = near(w[3], mon2, issued);
    from = near(w[1], mon1, issued);
    if (from > to) from = near(w[1], mon1, issued - 40 * 86400_000); // Monatswechsel ohne eigene Angabe
    if (from > to) from = null;
  }
  return { cancel, from, to };
}

// ───────────────────────── Lage aus dem Text ─────────────────────────

// „17-49.50N 077-08.10W“, „57-27N 008-21W“, „20-03-44N 072-58-02W“ (Grad-Minuten-Sekunden)
const COORD = /(\d{1,2})-(\d{2}(?:\.\d+)?)(?:-(\d{2}(?:\.\d+)?))?\s*([NS])[\s,]*(\d{1,3})-(\d{2}(?:\.\d+)?)(?:-(\d{2}(?:\.\d+)?))?\s*([EW])/g;
const HAS_COORD = new RegExp(COORD.source);
const WORDS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9, TEN: 10, ELEVEN: 11, TWELVE: 12, FIFTEEN: 15, TWENTY: 20, THIRTY: 30, FIFTY: 50, HUNDRED: 100 };
const UNITS = { MILE: 1852, MILES: 1852, NM: 1852, 'NAUTICAL MILE': 1852, 'NAUTICAL MILES': 1852, METER: 1, METERS: 1, METRES: 1, KM: 1000, KILOMETER: 1000, KILOMETERS: 1000, CABLE: 185.2, CABLES: 185.2, YARD: 0.9144, YARDS: 0.9144 };
const RADIUS = new RegExp(`\\b(\\d+(?:\\.\\d+)?|${Object.keys(WORDS).join('|')})[\\s-]*(NAUTICAL MILES?|MILES?|NM|METERS?|METRES|KM|KILOMETERS?|CABLES?|YARDS?)(?:\\s+RADIUS)?\\s+(?:OF|AROUND|FROM)\\b|RADIUS\\s+OF\\s+(\\d+(?:\\.\\d+)?|${Object.keys(WORDS).join('|')})\\s+(NAUTICAL MILES?|MILES?|NM|METERS?|METRES|KM|KILOMETERS?|CABLES?|YARDS?)`, 'g');

function toDeg(d, m, s, h) {
  const v = Number(d) + Number(m) / 60 + (s ? Number(s) / 3600 : 0);
  return h === 'S' || h === 'W' ? -v : v;
}

// Letzte Gebietsangabe im Text vor einer Koordinatenreihe → Art der Geometrie
function modeOf(ctx) {
  let best = null, at = -1;
  const take = (re, mode) => {
    for (const m of ctx.matchAll(re)) {
      if (m.index >= at) { at = m.index; best = typeof mode === 'function' ? mode(m) : mode; }
    }
  };
  take(/BOUND(?:ED)?\s+BY|AREAS?\s+(?:ENCLOSED|BETWEEN|DEFINED)|POLYGON/g, { kind: 'area' });
  take(/TRA?C?KLINES?|JOINING|\bALONG\b|\bROUTE\b|\bLINE\s+(?:FROM|BETWEEN)/g, { kind: 'line' });
  take(RADIUS, (m) => {
    const n = m[1] ?? m[3], unit = (m[2] ?? m[4]).replace(/S$/, '');
    const v = WORDS[n] ?? Number(n);
    const f = UNITS[unit] ?? UNITS[`${unit}S`] ?? 1852;
    return { kind: 'circle', r: Math.max(100, Math.round(v * f)) };
  });
  return best;
}

function unwrap(pts) {
  let prev = null;
  return pts.map(([lon0, lat]) => {
    let lon = lon0;
    if (prev != null) { while (lon - prev > 180) lon -= 360; while (lon - prev < -180) lon += 360; }
    prev = lon;
    return [r3(lon), r3(lat)];
  });
}

export function parseGeometry(text) {
  const polys = [], lines = [], circles = [], points = [];
  const runs = [];
  let cur = null;
  for (const m of text.matchAll(COORD)) {
    if (Number(m[2]) >= 60 || Number(m[6]) >= 60 || (m[3] && Number(m[3]) >= 60) || (m[7] && Number(m[7]) >= 60)) continue;
    const lat = toDeg(m[1], m[2], m[3], m[4]), lon = toDeg(m[5], m[6], m[7], m[8]);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const gapFrom = cur ? cur.end : 0;
    const gap = text.slice(gapFrom, m.index);
    // Nur Trennzeichen (Komma, Bindestrich, „AND“, „TO“) zwischen zwei Koordinaten: gleiche Reihe
    if (cur && /^[\s,;\-]*(?:(?:AND|TO|THEN)[\s,;\-]*)?$/.test(gap)) {
      cur.pts.push([lon, lat]); cur.end = m.index + m[0].length;
    } else {
      cur = { pts: [[lon, lat]], ctx: gap, end: m.index + m[0].length };
      runs.push(cur);
    }
  }
  // Art der Reihe: Stichwort davor; sonst die des Absatzes (Unterpunkte „A.“, „B.“ erben).
  // Ein neuer Hauptpunkt („2. “) setzt zurück.
  let mode = null;
  for (const run of runs) {
    const own = modeOf(run.ctx);
    if (own) mode = own;
    else if (/(?:^|\s)\d{1,2}\.\s/.test(run.ctx)) mode = null;
    const pts = unwrap(run.pts);
    const k = mode?.kind;
    // Fläche geschlossen angegeben: letzten Punkt weglassen
    if (pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts.pop();
    if (k === 'area' && pts.length >= 3) polys.push(pts);
    else if ((k === 'area' || k === 'line') && pts.length >= 2) lines.push(pts);
    else if (k === 'circle') for (const p of pts) circles.push([p[0], p[1], mode.r]);
    else for (const p of pts) points.push(p);
  }
  return { polys, lines, circles, points };
}

// ───────────────────────── Einordnung ─────────────────────────
// Reihenfolge zählt: Das erste Muster, das passt, bestimmt die Art.
const CATS = [
  ['debris', /SPACE DEBRIS|SPACE VEHICLE|RE-?ENTRY|SATELLITE DEBRIS/],
  ['rocket', /ROCKET|MISSILE|BOOSTER|LAUNCH(?:ING)? OPERATIONS|SPACE LAUNCH|STAGES? (?:FALL|IMPACT)/],
  ['gunnery', /GUNNERY|FIRING|LIVE FIRE|EXERCISES?\b|ORDNANCE DISPOSAL|DEMOLITION|DETONATION|TORPEDO|MILITARY OPERATIONS|NAVAL OPERATIONS/],
  ['mines', /\bMINE[SD]?\b|MINEFIELD|UNEXPLODED|\bUXO\b|EXPLOSIVE|DANGER(?:OUS)? (?:AREA )?.*AMMUNITION/],
  ['security', /PIRACY|PIRATE|ARMED ROBBERY|HIJACK|ATTACK|HOSTILE|ARMED CONFLICT|WAR RISK|UNMANNED (?:SURFACE|AERIAL)|\bDRONES?\b|COMBAT|SECURITY INCIDENT|MILITARY ACTIVIT|PORTS OF UKRAINE|UKRAINIAN PORTS/],
  ['restrict', /PROHIBITED|AREA TO BE AVOIDED|RESTRICTED AREA|EXCLUSION ZONE|SAFETY ZONE|CLOSED TO (?:ALL )?(?:NAVIGATION|SHIPPING|VESSELS)/],
  ['gnss', /\bGPS\b|\bGNSS\b|JAMMING|SPOOFING|INTERFERENCE/],
  ['hazops', /HAZARDOUS OPERATIONS/],
  ['sar', /OVERDUE|PERSONS? (?:ON BOARD|IN (?:THE )?WATER)|MAN OVERBOARD|SEARCH AND RESCUE|DISTRESS|EPIRB|SINKING|MAYDAY|MISSING (?:VESSEL|PERSON|DIVER|FISHERM|BOAT|SAILOR|CREW)|DISABLED|ABANDONED SHIP/],
  ['hazard', /ADRIFT|DERELICT|WRECK|OBSTRUCTION|SUNKEN|SUBMERGED|SHOAL|DANGEROUS|DEBRIS|ICEBERG|\bICE\b|DRIFTING|AGROUND|CONTAINERS? (?:LOST|OVERBOARD)|\bSANK\b|\bSUNK\b|FOUL GROUND|DEPTHS? (?:OF [\d.]+ METERS? )?REPORTED|LESS THAN CHARTED|VOLCANIC|DISCOLORED WATER|LAND FORMED|\bWELL(?:HEAD)?\b|TROPICAL STORM|TYPHOON|HURRICANE|CYCLONE/],
  ['ops', /CABLE|PIPELINE|SURVEY|DRILLING|\bRIG\b|DREDG|PLATFORM|TOWING|\bTOW\b|SEISMIC|OPERATIONS|RESEARCH|WIND FARM|CONSTRUCTION|BUOY (?:DEPLOYED|ESTABLISHED)|MOORING/],
  ['aton', /BUOY|LIGHT|BEACON|RACON|\bAIS\b|DAYMARK|LIGHTHOUSE|\bLT\b|LIGHTED|UNLIT|LEADING/],
  ['comms', /NAVTEX|\bRADIO\b|COMMUNICATION|\bDSC\b|MF\/HF|\bVHF\b|\bMRCC\b|\bMCTS\b|REMOTE (?:SITE|STATION)|\bSTATION\b/],
];
const category = (body) => CATS.find(([, re]) => re.test(body))?.[0] ?? 'other';

// Kurzbeschreibung: Anfang des ersten Punkts bis zur ersten Lage-, Zeit- oder Gebietsangabe
function summary(body) {
  const t = body.replace(/^\s*(?:1\.\s*)?(?:A\.\s*)?/, '').replace(/\s+/g, ' ');
  const cut = t.search(/\d{1,3}-\d{2}(?:\.\d+)?[NSEW]|\b\d{4}(?:\d\d)?Z\b|\bIN AREAS?\b|\bIN VICINITY\b|\bIN \d|\bAT \d|\bBY:|:|\s[A-Z]\.\s|\. /);
  const s = (cut > 0 ? t.slice(0, cut) : t).replace(/[\s,.:;-]+$/, '').trim();
  return s.length > 90 ? `${s.slice(0, 88)}…` : s;
}

// Eine Warnung: Kopfzeilen (Zeit, Kennung), Gebietszeilen („SOUTH PACIFIC.“, „NEW ZEALAND.“), Text
function warning({ area, num, year, issued, text, authority }, now) {
  const lines = text.replace(/\r/g, '').split('\n');
  const region = [];
  let k = 0;
  while (k < lines.length) {
    const l = lines[k].trim();
    if (!l) { k++; continue; }
    // Kopf: „251439Z NOV 26“, „HYDROLANT 237/26(54).“, Seekartenverweise „DNC 09.“
    if (/^\d{6}Z [A-Z]{3} \d{2,4}$/.test(l) || /^(NAVAREA\s+[IVX]+|HYDRO[A-Z]+)\s+\d+\/\d+(\([\d,\s]+\))?\.?$/.test(l) || /^DNC\s+\d+\.?$/.test(l)) { k++; continue; }
    if (region.length < 4 && l.length <= 48 && /\.$/.test(l) && !/^\d+\./.test(l) && !HAS_COORD.test(l)) {
      if (!/^CHARTS?\b/.test(l)) region.push(l.replace(/\.$/, ''));
      k++; continue;
    }
    break;
  }
  const body = lines.slice(k).join('\n').trim();
  const flat = body.replace(/\s+/g, ' ');
  const { cancel, from, to } = times(flat, issued);
  const geo = parseGeometry(body);
  const any = geo.polys.length + geo.lines.length + geo.circles.length + geo.points.length;
  return {
    id: `${area} ${num}/${String(year).slice(-2)}`, area, num, year, issued,
    cat: category(flat.replace(/CANCEL [^.]*\./g, '')), title: summary(body), region,
    from, to, cancel, authority: authority ?? null,
    text: body.length > 2500 ? `${body.slice(0, 2500)} …` : body,
    ...geo, placed: any > 0,
    expired: (cancel != null && cancel < now) || (to != null && to < now - 3600_000),
  };
}

// Schnittstelle: {"broadcast-warn":[{ msgYear|year, msgNumber|number, navArea, issueDate "251439Z NOV 2026", text, authority }]}
async function fromApi() {
  const j = await msi('/api/publications/broadcast-warn?output=json&status=active');
  const rows = j?.['broadcast-warn'];
  if (!Array.isArray(rows)) throw new Error(L('unerwartetes Format', 'unexpected format'));
  return rows.map((w) => {
    const [, d, mon, y] = String(w.issueDate ?? '').match(/(\d{6})Z\s+([A-Z]{3})\s+(\d{2,4})/) ?? [];
    return {
      area: AREAS[w.navArea] ?? `NAVAREA ${w.navArea}`, num: w.msgNumber ?? w.number, year: w.msgYear ?? w.year,
      issued: d ? dtg(d, mon, y) : null, text: String(w.text ?? ''), authority: w.authority,
    };
  }).filter((w) => w.num != null && w.year != null && w.text);
}

// Tagesübersicht: Textdatei je Gebiet, Warnungen durch Leerzeile + Datum-Zeit-Gruppe getrennt
async function fromDaily() {
  const files = await Promise.allSettled(DAILY.map(([f]) => fetchWithTimeout(`${MSI}/apology_objects/DailyMem${f}.txt`, { as: 'text', timeout: 30000 })));
  if (files.every((f) => f.status === 'rejected')) throw files[0].reason;
  const out = [];
  files.forEach((f, i) => {
    if (f.status !== 'fulfilled') return;
    const name = DAILY[i][1];
    for (const block of f.value.replace(/\r/g, '').split(/\n(?=\d{6}Z [A-Z]{3} \d{2}\n)/).slice(1)) {
      const head = block.match(/^(\d{6})Z ([A-Z]{3}) (\d{2})\n\s*(NAVAREA [IVX]+|HYDRO\w+) (\d+)\/(\d{2})/);
      if (!head) continue;
      out.push({ area: head[4] === name ? name : head[4], num: Number(head[5]), year: 2000 + Number(head[6]), issued: dtg(head[1], head[2], head[3]), text: block });
    }
  });
  return out;
}

export function navWarnings() {
  return cached('navwarn', 30 * 60_000, async () => {
    let raw, via = 'api';
    let apiErr = null;
    try {
      raw = await fromApi();
    } catch (err) {
      apiErr = err;
      try {
        raw = await fromDaily();
        via = 'daily';
      } catch (err2) {
        mark('nga-msi', false, L(`${err.message}; Tagesübersicht: ${err2.message}`, `${err.message}; daily memorandum: ${err2.message}`));
        throw err;
      }
    }
    const now = Date.now();
    const seen = new Set();
    const all = [];
    for (const r of raw) {
      const w = warning(r, now);
      if (seen.has(w.id)) continue;
      seen.add(w.id);
      all.push(w);
    }
    const live = all.filter((w) => !w.expired);
    const list = live.filter((w) => w.placed).map(({ placed, expired, ...w }) => w);
    const unplaced = live.filter((w) => !w.placed).map((w) => w.id);
    const skipped = unplaced.length;
    const asOf = via === 'daily' ? Math.max(0, ...all.map((w) => w.issued ?? 0)) || null : now;
    mark('nga-msi', true, L(`${list.length} Warnungen mit Lage, ${skipped} ohne${via === 'daily' ? ' (Tagesübersicht, Schnittstelle: ' + apiErr.message + ')' : ''}`,
      `${list.length} warnings with location, ${skipped} without${via === 'daily' ? ' (daily memorandum, API: ' + apiErr.message + ')' : ''}`));
    return { list, skipped, unplaced, expired: all.length - live.length, via, asOf };
  }, { swr: true });
}

// ───────────────────────── ASAM ─────────────────────────
// Schnittstelle: {"asam":[{ reference "2022-200", date "2022-09-07", latitude, longitude, position,
// navArea, subreg, hostility, victim, description }]}. Gezeigt werden die letzten zwölf Monate.

function asamKind(a) {
  const t = `${a.hostility ?? ''} ${a.description ?? ''}`.toUpperCase();
  if (/HIJACK|KIDNAP|HOSTAGE|TOOK CONTROL|TAKEN CONTROL|SEIZED/.test(t)) return 'hijack';
  if (/FIRED|ATTACK|MISSILE|RPG|PROJECTILE|EXPLOSION|DRONE|UNMANNED|SHOT AT|GUNFIRE|SHOOTING/.test(t)) return 'attack';
  if (/BOARD|ROBBER|ROBBED|THIE|THEFT|STOLE|INTRUDER|BURGL/.test(t)) return 'boarding';
  if (/APPROACH|SUSPICIOUS|ATTEMPT|CHASED|FOLLOWED/.test(t)) return 'approach';
  return 'other';
}

export function asamIncidents(cacheDir) {
  const file = join(cacheDir, 'nga-asam.json');
  return cached('asam', 12 * 60 * 60_000, async () => {
    const now = new Date();
    const since = new Date(now.getTime() - 365 * 86400_000);
    const day = (d) => d.toISOString().slice(0, 10);
    let rows = null, stale = null;
    try {
      const j = await msi(`/api/publications/asam?output=json&sort=date&minOccurDate=${day(since)}&maxOccurDate=${day(now)}`);
      if (!Array.isArray(j?.asam)) throw new Error(L('unerwartetes Format', 'unexpected format'));
      rows = j.asam;
    } catch (err) {
      const disk = readDisk(file);
      if (!disk?.list) { mark('nga-asam', false, err.message); throw err; }
      mark('nga-asam', false, L(`${err.message} – zeige Stand vom ${new Date(disk.t).toLocaleDateString('de-DE')}`, `${err.message} – showing data as of ${new Date(disk.t).toLocaleDateString('en-GB')}`));
      stale = disk;
    }
    if (stale) {
      const cut = Date.now() - 365 * 86400_000;
      return { list: stale.list.filter((a) => a.time >= cut), asOf: stale.t, stale: true };
    }
    const cut = since.getTime();
    const list = [];
    for (const a of rows) {
      const time = Date.parse(`${a.date}T00:00:00Z`);
      const lat = Number(a.latitude), lon = Number(a.longitude);
      if (!Number.isFinite(time) || time < cut || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      const desc = String(a.description ?? '').trim();
      list.push({
        id: String(a.reference ?? `${a.date}:${lat}:${lon}`), time, lat: r3(lat), lon: r3(lon), kind: asamKind(a),
        hostility: a.hostility ?? null, victim: a.victim ?? null, navArea: a.navArea ?? null, subreg: a.subreg ?? null,
        text: desc.length > 1500 ? `${desc.slice(0, 1500)} …` : desc,
      });
    }
    list.sort((a, b) => b.time - a.time);
    writeDisk(cacheDir, file, { t: Date.now(), list });
    mark('nga-asam', true, L(`${list.length} Vorfälle (12 Monate)`, `${list.length} incidents (12 months)`));
    return { list, asOf: Date.now(), stale: false };
  }, { swr: true });
}
