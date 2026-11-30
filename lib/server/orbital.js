// Bahnsicherheit: Annäherungen zwischen Satelliten (CelesTrak SOCRATES Plus) und bevorstehende
// Wiedereintritte (Space-Track TIP, ohne Konto als Rückfall die Zerfallsliste von CelesTrak).
//
// Beide Quellen sind streng: CelesTrak sperrt Adressen, die zu oft oder nach Fehlerantworten
// weiter fragen; Space-Track sperrt Konten bei zu vielen Abfragen. Deshalb hier:
//  • jede Antwort außer HTTP 200 hält alle weiteren Abrufe bei der Quelle an (CelesTrak 1 h,
//    bei Serverfehlern 20 min; Space-Track 1 h), statt es gleich noch einmal zu versuchen;
//  • Ergebnisse liegen zusätzlich auf der Platte und überstehen einen Neustart;
//  • abgefragt wird nur, was sich geändert haben kann (siehe die einzelnen Abschnitte).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { UA, shared, cached, mark } from './sources.js';
import { L } from '../i18n-core.js';

const r2 = (v) => Math.round(v * 100) / 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readJson(file) {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null; } catch { return null; }
}
function writeJson(cacheDir, name, data) {
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(join(cacheDir, name), JSON.stringify(data));
}

function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&nbsp;/g, ' ').replace(/&mdash;|&ndash;/g, '–').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');
}
const cellText = (html) => decodeEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
// "2026-11-30 09:49:58.134" (UTC) → ms
const utc = (s) => { const t = Date.parse(`${String(s).trim().replace(' ', 'T')}Z`); return Number.isFinite(t) ? t : null; };

// Einfache CSV nach RFC 4180 (Anführungszeichen, Kommas in Feldern).
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  const [head, ...body] = rows;
  return head ? body.map((r) => Object.fromEntries(head.map((h, k) => [h.trim(), (r[k] ?? '').trim()]))) : [];
}

// Bahnelemente (OMM) kompakt für den Browser – genau die Felder, die satellite.js json2satrec liest.
const OMM_KEYS = ['OBJECT_ID', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'NORAD_CAT_ID', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT'];
const omm = (r) => (r && r.EPOCH && r.MEAN_MOTION ? Object.fromEntries(OMM_KEYS.map((k) => [k, r[k] ?? ''])) : null);

// Objektart aus den Kürzeln von CelesTrak (R/B, DEB, PAY±, UNK) bzw. Space-Track (OBJECT_TYPE).
const T_PAYLOAD = L('Nutzlast', 'Payload'), T_ROCKET = L('Raketenstufe', 'Rocket body'), T_DEBRIS = L('Trümmer', 'Debris'), T_UNKNOWN = L('unbekannt', 'unknown');
const TYPES = { PAYLOAD: T_PAYLOAD, 'ROCKET BODY': T_ROCKET, DEBRIS: T_DEBRIS, UNKNOWN: T_UNKNOWN, TBA: T_UNKNOWN };
function objectType(code, name = '') {
  const c = String(code ?? '').toUpperCase();
  if (TYPES[c]) return TYPES[c];
  if (c.startsWith('R/B') || /\bR\/B\b/.test(name)) return T_ROCKET;
  if (c.startsWith('DEB') || /\bDEB\b/.test(name)) return T_DEBRIS;
  if (c.startsWith('PAY')) return T_PAYLOAD;
  return T_UNKNOWN;
}

// ───────────────────────── CelesTrak: gemeinsame Drossel ─────────────────────────
// Laut Nutzungsregeln (celestrak.org/usage-policy.php): nach jeder Antwort außer 200 sofort aufhören,
// bei 5xx mindestens 15 Minuten Pause. Weiterleitungen (301) bedeuten eine veraltete Adresse –
// deshalb nicht still folgen, sondern als Fehler behandeln. Komprimiert abrufen.
const ct = (shared.celestrakOrbital ??= { blockedUntil: 0, reason: null });

async function celestrak(url, timeout = 30000) {
  if (Date.now() < ct.blockedUntil) {
    throw new Error(L(`CelesTrak pausiert bis ${new Date(ct.blockedUntil).toLocaleTimeString('de-DE')} (${ct.reason})`, `CelesTrak paused until ${new Date(ct.blockedUntil).toLocaleTimeString('en-GB')} (${ct.reason})`));
  }
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html,text/csv,application/json,*/*', 'Accept-Encoding': 'gzip, deflate, br' },
    redirect: 'manual', signal: AbortSignal.timeout(timeout),
  });
  if (res.status !== 200) {
    ct.blockedUntil = Date.now() + (res.status >= 500 ? 20 : 60) * 60_000;
    ct.reason = `HTTP ${res.status}`;
    throw new Error(L(`CelesTrak antwortet mit HTTP ${res.status} – Abrufe vorerst angehalten`, `CelesTrak responded with HTTP ${res.status} – requests paused for now`));
  }
  return res.text();
}

// ───────────────────────── Annäherungen (SOCRATES Plus) ─────────────────────────
// SOCRATES rechnet etwa alle 14 Stunden alle Paare für die nächsten sieben Tage durch (Schwelle 5 km).
// Ablauf, höchstens stündlich: das Verzeichnis jsonDir.php fragen (klein, zeigt den Stand des Laufs);
// nur bei einem neuen Lauf die Tabelle der 1.000 wahrscheinlichsten Begegnungen (etwa 0,8 MB, gepackt
// weniger) und für die ausgewählten Paare je einmal die dabei benutzten Bahnelemente (data.php).
// Die rohe CSV-Datei (über 20 MB) wird bewusst nicht geladen.
//
// Gut 90 % der Tabelle sind angedockte Raumschiffe (Relativgeschwindigkeit 0, Abstand 0,
// Wahrscheinlichkeit 1) – die werden ausgefiltert. Je Paar bleibt nur die kritischste Begegnung.
const SOC_BASE = 'https://celestrak.org/SOCRATES';
const SOC_MAX = 30;
const SOC_FILE = 'celestrak-socrates.json';
const DOCKED_SPEED = 0.01; // km/s – darunter fliegen beide Objekte gekoppelt oder im Verband
const STATUS = {
  '+': L('in Betrieb', 'operational'), '-': L('außer Betrieb', 'nonoperational'), P: L('teilweise in Betrieb', 'partially operational'),
  B: L('Reserve', 'backup'), S: L('Ersatz', 'spare'), X: L('erweiterte Mission', 'extended mission'), D: L('verglüht', 'decayed'), '?': L('unbekannt', 'unknown'),
};

function splitName(raw) {
  const m = raw.match(/^(.*?)\s*\[([^\]]*)\]\s*$/);
  const name = (m ? m[1] : raw).trim();
  const code = m?.[2]?.trim() ?? '?';
  return { name, status: STATUS[code] ?? code };
}

const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
function socTime(s) {
  const m = s?.match(/(\d{4}) (\w{3}) (\d\d) (\d\d):(\d\d):(\d\d)/);
  return m ? Date.UTC(+m[1], MONTHS[m[2]] ?? 0, +m[3], +m[4], +m[5], +m[6]) : null;
}

function parseSocrates(html) {
  const rows = html.split(/<tr[\s>]/i)
    .filter((r) => /onclick="openWindow(Data|Plot)\(/.test(r))
    .map((r) => [...r.split(/<\/tr>/i)[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((x) => cellText(x[1])));
  const out = [];
  for (let i = 0; i + 1 < rows.length; i += 2) {
    const a = rows[i], b = rows[i + 1];
    if (a.length < 7 || b.length < 6) continue;
    const o1 = splitName(a[2]), o2 = splitName(b[2]);
    out.push({
      a: { id: a[1], ...o1, dse: Number(a[3]) },
      b: { id: b[1], ...o2, dse: Number(b[3]) },
      tca: utc(a[4]), range: Number(a[5]), speed: Number(a[6]), prob: Number(b[4]), dilution: Number(b[5]),
    });
  }
  const iv = html.match(/Computation Interval:\s*Start = ([^,]+UTC),\s*Stop = ([^<]+UTC)/);
  const threshold = Number(html.match(/Computation Threshold:\s*([\d.]+)\s*km/)?.[1]) || null;
  return { list: out, start: socTime(iv?.[1]), stop: socTime(iv?.[2]), threshold };
}

function pickCritical(list, now) {
  const best = new Map();
  for (const c of list) {
    if (!Number.isFinite(c.tca) || c.tca < now || !(c.speed >= DOCKED_SPEED)) continue;
    const key = [c.a.id, c.b.id].sort().join('-');
    const prev = best.get(key);
    if (!prev || c.prob > prev.prob || (c.prob === prev.prob && c.range < prev.range)) best.set(key, c);
  }
  return [...best.values()].sort((x, y) => y.prob - x.prob || x.range - y.range || x.tca - y.tca).slice(0, SOC_MAX);
}

async function socratesRun(cacheDir) {
  const file = join(cacheDir, SOC_FILE);
  const disk = readJson(file);
  let mtime = null;
  try {
    const dir = JSON.parse(await celestrak(`${SOC_BASE}/jsonDir.php`, 20000));
    mtime = dir?.[0]?.FILE_MTIME ?? null;
  } catch (err) {
    if (disk) return { ...disk, error: err.message }; // lieber alt als gar nichts
    throw err;
  }
  const sameRun = disk && mtime && disk.mtime === mtime;
  if (sameRun && !disk.incomplete) return disk;

  // Derselbe Lauf, aber beim letzten Mal fehlten Bahnelemente: nur die nachholen, nicht die Tabelle.
  let run, picked;
  if (sameRun) {
    run = { start: disk.start, stop: disk.stop, threshold: disk.threshold, list: { length: disk.screened } };
    picked = disk.list;
  } else {
    const html = await celestrak(`${SOC_BASE}/table-socrates.php?NAME=,&ORDER=MAXPROB&MAX=1000`, 60000);
    run = parseSocrates(html);
    if (!run.list.length) throw new Error(L('SOCRATES-Tabelle leer oder Format geändert', 'SOCRATES table empty or format changed'));
    picked = pickCritical(run.list, Date.now());
  }

  // Bahnelemente je Paar: genau die, mit denen SOCRATES gerechnet hat. Nacheinander mit Pause;
  // beim ersten Fehler aufhören (die Drossel oben hält dann ohnehin alles an).
  let gpError = null;
  for (const c of picked) {
    if (c.a.omm && c.b.omm) continue;
    if (gpError) continue;
    try {
      const rows = parseCsv(await celestrak(`${SOC_BASE}/data.php?CATNR=${c.a.id},${c.b.id}`, 20000));
      c.a.omm = omm(rows.find((r) => r.NORAD_CAT_ID === c.a.id));
      c.b.omm = omm(rows.find((r) => r.NORAD_CAT_ID === c.b.id));
      if (c.a.omm) c.a.intl = c.a.omm.OBJECT_ID;
      if (c.b.omm) c.b.intl = c.b.omm.OBJECT_ID;
    } catch (err) {
      gpError = err.message;
    }
    await sleep(400);
  }
  const data = {
    mtime, fetched: sameRun ? disk.fetched : Date.now(), start: run.start, stop: run.stop, threshold: run.threshold,
    screened: run.list.length, incomplete: Boolean(gpError), list: picked,
  };
  writeJson(cacheDir, SOC_FILE, data);
  return gpError ? { ...data, error: L(`Bahnelemente unvollständig: ${gpError}`, `Orbit elements incomplete: ${gpError}`) } : data;
}

export function conjunctions(cacheDir) {
  return cached('conjunctions', 60 * 60_000, async () => {
    try {
      const d = await socratesRun(cacheDir);
      const now = Date.now();
      // Vergangene Begegnungen fallen heraus; eine Stunde danach noch zeigen („vor 20 min“).
      const list = d.list.filter((c) => c.tca > now - 3600_000 && c.a.omm && c.b.omm);
      if (d.error) mark('socrates', false, d.error);
      else mark('socrates', true, L(`${list.length} Annäherungen`, `${list.length} conjunctions`));
      return {
        run: { start: d.start, stop: d.stop, threshold: d.threshold, updated: d.mtime, fetched: d.fetched },
        error: d.error ?? null,
        list: list.map((c, k) => ({ id: `${c.a.id}-${c.b.id}`, rank: k + 1, ...c })),
      };
    } catch (err) {
      mark('socrates', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── Wiedereintritte: Space-Track (TIP) ─────────────────────────
// Space-Track.org (18th Space Defense Squadron) gibt für Objekte, deren Wiedereintritt Trümmer
// am Boden hinterlassen könnte, TIP-Meldungen (Tracking and Impact Prediction) heraus: Zeitpunkt
// mit Fenster (± Minuten) und Ort, über dem das Objekt 10 km Höhe erreicht – nicht der Aufschlagort.
//
// Nutzungsregeln (space-track.org/documentation, „API Use Guidelines“):
//  • insgesamt weniger als 30 Abfragen pro Minute und 300 pro Stunde;
//  • TIP höchstens einmal pro Stunde, dabei nur Meldungen seit der letzten Abfrage holen
//    (INSERT_EPOCH/>now-…); tritt ein Objekt binnen 12 Stunden ein, alle 10 Minuten;
//  • GP (Bahnelemente) höchstens einmal pro Stunde, viele Objekte in einer Abfrage bündeln.
// Umsetzung: je Durchgang höchstens Anmeldung + TIP + eine GP-Abfrage (nur für Objekte, deren Name
// und Art noch fehlen). Die Sitzung (Cookie, 2 h gültig) wird wiederverwendet, eine fehlgeschlagene
// Anmeldung erst nach einer Stunde wiederholt. Alles liegt in data/cache/spacetrack-tip.json.
const ST = 'https://www.space-track.org';
const ST_FILE = 'spacetrack-tip.json';
const HOUR = 3600_000;

export const spacetrackEnabled = () => Boolean(process.env.SPACETRACK_USER && process.env.SPACETRACK_PASSWORD);

// Anmeldestand an globalThis; der Fingerabdruck erkennt geänderte Zugangsdaten.
const stAuth = (shared.spacetrackAuth ??= { cookie: null, exp: 0, failT: 0, error: null, sig: null, blockedUntil: 0 });

async function stLogin() {
  const sig = createHash('sha256').update(`${process.env.SPACETRACK_USER}\n${process.env.SPACETRACK_PASSWORD}`).digest('hex');
  if (stAuth.sig !== sig) Object.assign(stAuth, { cookie: null, exp: 0, failT: 0, error: null, sig });
  if (stAuth.cookie && Date.now() < stAuth.exp) return stAuth.cookie;
  if (stAuth.failT && Date.now() - stAuth.failT < HOUR) throw new Error(stAuth.error);
  const res = await fetch(`${ST}/ajaxauth/login`, {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ identity: process.env.SPACETRACK_USER ?? '', password: process.env.SPACETRACK_PASSWORD ?? '' }),
    signal: AbortSignal.timeout(20000),
  });
  let body = null;
  try { body = await res.json(); } catch { /* leer */ }
  // Erfolg: HTTP 200 mit leerer Antwort und Cookie „chocolatechip“. Fehlschlag: {"Login": "…"} (HTTP 401 oder 200).
  const cookie = res.headers.getSetCookie?.().map((c) => c.split(';')[0]).find((c) => c.startsWith('chocolatechip=')) ?? null;
  if (!res.ok || body?.Login || !cookie) {
    const why = body?.Login === 'Failed' ? L('Benutzername oder Passwort falsch', 'wrong username or password') : body?.Login ?? body?.error ?? `HTTP ${res.status}`;
    Object.assign(stAuth, { cookie: null, exp: 0, failT: Date.now(), error: L(`Space-Track-Anmeldung fehlgeschlagen: ${why}`, `Space-Track login failed: ${why}`) });
    throw new Error(stAuth.error);
  }
  Object.assign(stAuth, { cookie, exp: Date.now() + 100 * 60_000, failT: 0, error: null });
  return cookie;
}

async function stQuery(path, retry = true) {
  if (Date.now() < stAuth.blockedUntil) throw new Error(L(`Space-Track pausiert bis ${new Date(stAuth.blockedUntil).toLocaleTimeString('de-DE')}`, `Space-Track paused until ${new Date(stAuth.blockedUntil).toLocaleTimeString('en-GB')}`));
  const cookie = await stLogin();
  const res = await fetch(`${ST}${path}`, {
    headers: { 'User-Agent': UA, Accept: 'application/json', Cookie: cookie },
    redirect: 'manual', signal: AbortSignal.timeout(30000),
  });
  if (res.status === 401 && retry) { stAuth.cookie = null; stAuth.exp = 0; return stQuery(path, false); } // Sitzung abgelaufen
  let body = null;
  try { body = await res.json(); } catch { /* keine JSON-Antwort */ }
  if (res.status !== 200 || !Array.isArray(body)) {
    stAuth.blockedUntil = Date.now() + HOUR; // Drosselung oder Störung: eine Stunde Ruhe
    throw new Error(`Space-Track: ${body?.error ?? `HTTP ${res.status}`}`);
  }
  return body;
}

// Bodenspur aus der TIP-Meldung: Kreisbahn mit Inklination, Flugrichtung und Ort zum Zeitpunkt,
// darunter dreht sich die Erde. Näherung (ohne Knotenwanderung), für ein paar Umläufe gut genug.
const OMEGA_E = 7.2921159e-5; // rad/s
const TRACK_MAX_MIN = 360; // längere Fenster werden auf ±6 h gekürzt
function tipTrack(lat, lon, incl, ascending, periodMin, windowMin) {
  const D = Math.PI / 180;
  const i = incl * D;
  if (!Number.isFinite(i) || Math.sin(i) < 1e-3) return null;
  const s = Math.max(-1, Math.min(1, Math.sin(lat * D) / Math.sin(i)));
  const u0 = ascending ? Math.asin(s) : Math.PI - Math.asin(s);
  const dl = (u) => Math.atan2(Math.cos(i) * Math.sin(u), Math.cos(u));
  const node = lon * D - dl(u0);
  const n = (2 * Math.PI) / (periodMin * 60);
  const span = Math.min(windowMin, TRACK_MAX_MIN) * 60;
  const pts = [];
  for (let t = -span; t <= span + 1; t += 60) {
    const u = u0 + n * t;
    const la = Math.asin(Math.sin(i) * Math.sin(u)) / D;
    const lo = ((((node + dl(u) - OMEGA_E * t) / D) % 360) + 540) % 360 - 180;
    pts.push([r2(la), r2(lo)]);
  }
  return { pts, cut: windowMin > TRACK_MAX_MIN };
}

function loadTipStore(cacheDir) {
  const s = readJson(join(cacheDir, ST_FILE));
  return s && s.tips && s.meta ? s : { lastCheck: 0, tips: {}, meta: {} };
}

// Kurz vor einem Wiedereintritt (binnen 12 h) erlaubt Space-Track alle 10 Minuten, sonst stündlich.
function tipInterval(store) {
  const now = Date.now();
  const soon = Object.values(store.tips).some((t) => t.decay > now - HOUR && t.decay - now < 12 * HOUR);
  return soon ? 10 * 60_000 : HOUR;
}

async function spacetrackRun(cacheDir) {
  const store = loadTipStore(cacheDir);
  const now = Date.now();
  if (now - store.lastCheck >= tipInterval(store)) {
    // Nur Meldungen seit der letzten Abfrage (mit 10 Minuten Überlappung); ohne Vorrat die letzten 5 Tage.
    const days = store.lastCheck ? Math.min(5, (now - store.lastCheck + 10 * 60_000) / 86400_000) : 5;
    const rows = await stQuery(`/basicspacedata/query/class/tip/INSERT_EPOCH/%3Enow-${days.toFixed(3)}/orderby/MSG_EPOCH%20desc/format/json`);
    for (const r of rows) {
      const id = String(r.NORAD_CAT_ID ?? r.OBJECT_NUMBER ?? '').trim();
      const msg = utc(r.MSG_EPOCH), decay = utc(r.DECAY_EPOCH);
      if (!id || decay == null) continue;
      if (store.tips[id] && store.tips[id].msg >= (msg ?? 0)) continue; // ältere Meldung zum selben Objekt
      store.tips[id] = {
        id, msg, decay, window: Number(r.WINDOW) || null, rev: Number(r.REV) || null,
        dir: String(r.DIRECTION ?? '').toLowerCase(), lat: Number(r.LAT), lon: Number(r.LON), incl: Number(r.INCL),
        next: Number(r.NEXT_REPORT) || null, high: String(r.HIGH_INTEREST ?? '').toUpperCase().startsWith('Y'),
      };
    }
    // Erledigte Objekte (seit zwei Tagen unten) aus dem Vorrat nehmen
    for (const [id, t] of Object.entries(store.tips)) if (t.decay + (t.window ?? 0) * 60_000 < now - 2 * 86400_000) delete store.tips[id];
    const missing = Object.keys(store.tips).filter((id) => !store.meta[id]);
    if (missing.length) {
      const gp = await stQuery(`/basicspacedata/query/class/gp/NORAD_CAT_ID/${missing.slice(0, 100).join(',')}/format/json`);
      for (const g of gp) {
        store.meta[String(g.NORAD_CAT_ID)] = {
          name: g.OBJECT_NAME ?? null, type: g.OBJECT_TYPE ?? null, intl: g.OBJECT_ID ?? null, country: g.COUNTRY_CODE ?? null,
          rcs: g.RCS_SIZE ?? null, launch: g.LAUNCH_DATE ?? null, period: Number(g.PERIOD) || null,
          apo: Number(g.APOAPSIS) || null, peri: Number(g.PERIAPSIS) || null,
        };
      }
      // Ohne GP-Treffer trotzdem merken, damit nicht stündlich erneut gefragt wird
      for (const id of missing) store.meta[id] ??= { name: null };
    }
    for (const id of Object.keys(store.meta)) if (!store.tips[id]) delete store.meta[id];
    store.lastCheck = now;
    writeJson(cacheDir, ST_FILE, store);
  }
  const SIZES = { SMALL: L('klein (< 0,1 m²)', 'small (< 0.1 m²)'), MEDIUM: L('mittel (0,1–1 m²)', 'medium (0.1–1 m²)'), LARGE: L('groß (> 1 m²)', 'large (> 1 m²)') };
  const list = Object.values(store.tips).map((t) => {
    const m = store.meta[t.id] ?? {};
    const period = m.period && m.period > 85 && m.period < 95 ? Math.min(m.period, 89) : 88; // kurz vor dem Eintritt
    const tr = Number.isFinite(t.lat) && Number.isFinite(t.incl) && t.window ? tipTrack(t.lat, t.lon, t.incl, t.dir.startsWith('asc'), period, t.window) : null;
    return {
      id: t.id, name: m.name ?? `NORAD ${t.id}`, type: objectType(m.type, m.name ?? ''), intl: m.intl ?? null, country: m.country ?? null,
      size: SIZES[m.rcs] ?? null, time: t.decay, window: t.window, lat: Number.isFinite(t.lat) ? t.lat : null, lon: Number.isFinite(t.lon) ? t.lon : null,
      incl: Number.isFinite(t.incl) ? t.incl : null, dir: t.dir || null, rev: t.rev, msg: t.msg, next: t.next, high: t.high,
      track: tr?.pts ?? null, trackCut: tr?.cut ?? false, estimate: 'tip',
    };
  }).sort((a, b) => a.time - b.time);
  return { list, checked: store.lastCheck };
}

// ───────────────────────── Wiedereintritte: CelesTrak (ohne Konto) ─────────────────────────
// „Impending Decays“: Objekte, die laut letztem SOCRATES-Lauf binnen sieben Tagen verglühen oder schon
// verglüht sind. Der Zeitpunkt ist der, an dem SGP4 aufgibt – eine grobe Schätzung ohne Fenster und
// ohne Ort. Die Bahnelemente (gp-last.php, CSV) kommen mit; den Ort rechnet der Browser mit SGP4.
// Zwei kleine Abrufe (≈ 30 kB + 4 kB), höchstens alle sechs Stunden (SOCRATES läuft etwa alle 14 h).
const IMP_FILE = 'celestrak-impending.json';
const IMP_TTL = 6 * HOUR;

function parseImpending(html) {
  const body = html.split(/<tbody>/i)[1] ?? '';
  const out = [];
  for (const r of body.split(/<tr[\s>]/i).slice(1)) {
    const td = [...r.split(/<\/tr>/i)[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((x) => cellText(x[1]));
    if (td.length < 9 || !/^\d+$/.test(td[1])) continue;
    out.push({
      intl: td[0] || null, id: td[1], name: td[2], period: Number(td[3].replace(/,/g, '')) || null,
      apo: Number(td[4].replace(/,/g, '')), peri: Number(td[5].replace(/,/g, '')),
      code: td[6].replace(/\*D/g, '').trim(), gpAge: Number(td[7]) || null, time: utc(td[8]),
    });
  }
  const asOf = html.match(/Current as of (\d{4} \w{3} \d\d \d\d:\d\d:\d\d) UTC/)?.[1];
  return { list: out, asOf: asOf ? socTime(asOf) : null };
}

async function celestrakDecays(cacheDir) {
  const file = join(cacheDir, IMP_FILE);
  const disk = readJson(file);
  if (disk && Date.now() - disk.fetched < IMP_TTL) return disk;
  try {
    const page = parseImpending(await celestrak('https://celestrak.org/NORAD/elements/table-last.php?SPECIAL=impending'));
    await sleep(400);
    const gp = parseCsv(await celestrak('https://celestrak.org/NORAD/elements/gp-last.php?SPECIAL=IMPENDING&FORMAT=csv'));
    const byId = new Map(gp.map((g) => [g.NORAD_CAT_ID, g]));
    const data = { fetched: Date.now(), asOf: page.asOf, list: page.list.map((o) => ({ ...o, omm: omm(byId.get(o.id)) })) };
    writeJson(cacheDir, IMP_FILE, data);
    return data;
  } catch (err) {
    if (disk) return { ...disk, error: err.message };
    throw err;
  }
}

function fallbackList(d) {
  const now = Date.now();
  // Ohne geschätzten Zeitpunkt (SGP4 rechnet noch) gibt es nichts zu zeigen; Verglühtes zwei Tage stehen lassen.
  return d.list.filter((o) => o.time != null && o.time > now - 2 * 86400_000 && o.omm).map((o) => ({
    id: o.id, name: o.name, type: objectType(o.code, o.name), intl: o.intl, country: null, size: null,
    time: o.time, window: null, lat: null, lon: null, incl: Number(o.omm.INCLINATION) || null, dir: null,
    perigee: o.peri, apogee: o.apo, gpAge: o.gpAge, omm: o.omm, track: null, estimate: 'sgp4',
  })).sort((a, b) => a.time - b.time);
}

export function reentries(cacheDir) {
  const st = spacetrackEnabled();
  // Laufzeit hier nur für den Speicher im Arbeitsspeicher; wie oft Space-Track gefragt wird,
  // regelt spacetrackRun über den Plattenvorrat (stündlich bzw. alle 10 min kurz vor einem Eintritt).
  return cached(st ? 'reentries:spacetrack' : 'reentries:celestrak', st ? 10 * 60_000 : 30 * 60_000, async () => {
    let stError = null;
    if (st) {
      try {
        const r = await spacetrackRun(cacheDir);
        mark('spacetrack', true, L(`${r.list.length} TIP-Meldungen`, `${r.list.length} TIP messages`));
        return { source: 'spacetrack', configured: true, error: null, checked: r.checked, list: r.list };
      } catch (err) {
        stError = err.message;
        mark('spacetrack', false, stError);
      }
    }
    // Ohne Konto oder bei Störung: CelesTrak
    try {
      const d = await celestrakDecays(cacheDir);
      const list = fallbackList(d);
      if (d.error) mark('celestrak-decay', false, d.error);
      else mark('celestrak-decay', true, L(`${list.length} Zerfallsschätzungen`, `${list.length} decay estimates`));
      return { source: 'celestrak', configured: st, error: stError ?? d.error ?? null, checked: d.asOf ?? d.fetched, list };
    } catch (err) {
      mark('celestrak-decay', false, err.message);
      throw new Error(stError ? `${stError}; CelesTrak: ${err.message}` : err.message);
    }
  }, { swr: true });
}
