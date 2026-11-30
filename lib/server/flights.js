// Flugdaten mit Quellensteuerung.
// Die offenen ADS-B-Dienste sind gedrosselt:
//   adsb.fi    – ca. 1 Abruf/Sekunde, keine Tagesgrenze bekannt (Quellennennung Pflicht)
//   adsb.lol   – meldet per Header ein Tagesbudget (zuletzt 500 Abrufe/Tag je IP)
//   OpenSky    – anonym 400 Credits/Tag, Kosten je nach Rechteckgröße 1–4 Credits
// Jeder Dienst hat eine eigene Warteschlange mit Mindestabstand. Budgets aus den Antwort-Headern
// strecken den Abstand so, dass das Tageskontingent nicht vor dem Zurücksetzen leer ist.
// Abgelaufene Daten werden sofort geliefert und im Hintergrund erneuert – die Oberfläche
// schreibt Positionen ohnehin per Koppelnavigation fort.
import { UA, mark, cached, shared } from './sources.js';
import { gpsSample } from './gpsjam.js';
import { L } from '../i18n-core.js';

const RESERVE = 40; // so viele Abrufe pro Tag bleiben für Notfälle/Handbetrieb übrig
const PROBE_MS = 30 * 60_000; // Budget knapp, aber kein Rücksetzzeitpunkt bekannt: so lange warten

const providers = (shared.providers ??= initProviders({
  'adsb.fi': {
    point: (lat, lon, r) => `https://opendata.adsb.fi/api/v3/lat/${lat}/lon/${lon}/dist/${r}`,
    mil: 'https://opendata.adsb.fi/api/v2/mil',
    gap: 1100,
  },
  'adsb.lol': {
    point: (lat, lon, r) => `https://api.adsb.lol/v2/lat/${lat}/lon/${lon}/dist/${r}`,
    mil: 'https://api.adsb.lol/v2/mil',
    gap: 1100,
  },
  opensky: { gap: 2000 },
}));
function initProviders(list) {
  for (const p of Object.values(list)) Object.assign(p, { queue: Promise.resolve(), nextAt: 0, blockedUntil: 0, remaining: null, resetAt: null });
  return list;
}

function budgetGap(p) {
  // Abstand, mit dem das Restbudget bis zum Zurücksetzen reicht.
  if (p.remaining == null || p.resetAt == null) return p.gap;
  const usable = p.remaining - RESERVE;
  // Budget erschöpft: erst nach dem Zurücksetzen wieder abrufen (nicht Infinity – sonst bliebe
  // nextAt auch nach dem Zurücksetzen unerreichbar, weil es nur nach einem Abruf neu gesetzt wird)
  if (usable <= 0) return Math.max(p.gap, p.resetAt - Date.now());
  return Math.max(p.gap, (p.resetAt - Date.now()) / usable);
}

export function available(name) {
  const p = providers[name];
  const now = Date.now();
  if (now < p.blockedUntil) return false;
  if (p.remaining != null && p.remaining <= RESERVE && (p.resetAt == null || now < p.resetAt)) return false;
  return true;
}

// Abruf über die Warteschlange des Dienstes, mit Auswertung der Budget-Header.
function call(name, url, headers = {}) {
  const p = providers[name];
  const job = p.queue.then(async () => {
    if (!available(name)) throw new Error(L('Kontingent aufgebraucht', 'quota used up'));
    const wait = p.nextAt - Date.now();
    if (wait > 0) {
      if (wait > 20_000) throw new Error(L('gedrosselt', 'throttled'));
      await new Promise((r) => setTimeout(r, wait));
    }
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(15000) });
    readBudget(p, res.headers);
    p.nextAt = Date.now() + budgetGap(p);
    if (res.status === 429) {
      const retry = Number(res.headers.get('retry-after')) || 60;
      p.blockedUntil = Date.now() + retry * 1000;
      throw new Error(L('HTTP 429 – zu viele Anfragen', 'HTTP 429 – too many requests'));
    }
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { upstream: res.status });
    const text = await res.text();
    if (!text) throw new Error(L('leere Antwort (gedrosselt)', 'empty response (throttled)'));
    return JSON.parse(text);
  });
  p.queue = job.catch(() => {});
  return job;
}

function readBudget(p, h) {
  // adsb.lol: "x-ratelimit-remaining: 468", "x-ratelimit-reset: 16804" (Sekunden)
  // OpenSky:  "X-Rate-Limit-Remaining: 321", bei 429 "X-Rate-Limit-Retry-After-Seconds"
  const rem = h.get('x-ratelimit-remaining') ?? h.get('x-rate-limit-remaining');
  if (rem != null && rem !== '') p.remaining = Number(String(rem).split(',')[0]);
  const reset = h.get('x-ratelimit-reset') ?? h.get('x-rate-limit-retry-after-seconds');
  if (reset != null && reset !== '') p.resetAt = Date.now() + Number(String(reset).split(',')[0]) * 1000;
  else if (p.remaining != null && p.remaining <= RESERVE) {
    // OpenSky nennt den Zeitpunkt des Zurücksetzens nur bei 429. Ohne Angabe später erneut
    // probieren – ist das Budget dann wirklich leer, liefert die 429-Antwort die genaue Wartezeit.
    p.resetAt = Date.now() + PROBE_MS;
  }
}

export function budgets() {
  return Object.fromEntries(Object.entries(providers).map(([k, p]) => [k, {
    remaining: p.remaining, resetIn: p.resetAt ? Math.max(0, Math.round((p.resetAt - Date.now()) / 1000)) : null,
    blocked: !available(k), gapMs: Number.isFinite(budgetGap(p)) ? Math.round(budgetGap(p)) : null,
  }]));
}

// ───── Vereinheitlichung ─────

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function normReadsb(a, src) {
  const onGround = a.alt_baro === 'ground';
  return {
    id: a.hex,
    cs: (a.flight ?? '').trim() || null,
    reg: a.r ?? null,
    type: a.t ?? null,
    desc: a.desc ?? null,
    lat: a.lat ?? a.lastPosition?.lat,
    lon: a.lon ?? a.lastPosition?.lon,
    alt: onGround ? 0 : num(a.alt_geom) ?? num(a.alt_baro), // Fuß
    gs: num(a.gs), // Knoten
    trk: num(a.track) ?? num(a.true_heading) ?? num(a.mag_heading),
    vr: num(a.baro_rate) ?? num(a.geom_rate), // Fuß/min
    sq: a.squawk ?? null,
    emg: a.emergency && a.emergency !== 'none' ? a.emergency : null,
    gnd: onGround,
    mil: Boolean((a.dbFlags ?? 0) & 1),
    cat: a.category ?? null, // ADS-B-Kategorie, z. B. A7 Hubschrauber, B6 Drohne
    seen: num(a.seen_pos) ?? num(a.seen) ?? 0,
    src,
  };
}

function normOpenSky(s) {
  // https://openskynetwork.github.io/opensky-api/rest.html – feste Feldreihenfolge
  return {
    id: s[0], cs: (s[1] ?? '').trim() || null, reg: null, type: null,
    desc: s[2] ? L(`Herkunft: ${s[2]}`, `Origin: ${s[2]}`) : null,
    lat: s[6], lon: s[5],
    alt: s[13] != null ? s[13] * 3.28084 : s[7] != null ? s[7] * 3.28084 : null,
    gs: s[9] != null ? s[9] * 1.94384 : null,
    trk: s[10],
    vr: s[11] != null ? s[11] * 196.85 : null,
    sq: s[14] ?? null, emg: null, gnd: Boolean(s[8]), mil: false,
    seen: s[4] ? Math.max(0, Date.now() / 1000 - s[4]) : 0,
    src: 'opensky',
  };
}

const validPos = (f) => Number.isFinite(f.lat) && Number.isFinite(f.lon);

// ───── Abfragen ─────

const POINT_TTL = 12_000;

async function fetchPoint(lat, lon, r) {
  const errors = [];
  for (const name of ['adsb.fi', 'adsb.lol']) {
    if (!available(name)) { errors.push(`${name}: ${L('Kontingent', 'quota')}`); continue; }
    try {
      const j = await call(name, providers[name].point(lat, lon, r));
      gpsSample(j.ac ?? j.aircraft);
      const list = (j.ac ?? j.aircraft ?? []).map((a) => normReadsb(a, name)).filter(validPos);
      mark(name, true, L(`${list.length} Flugzeuge`, `${list.length} aircraft`));
      return list;
    } catch (err) {
      mark(name, false, err.message);
      errors.push(`${name}: ${err.message}`);
    }
  }
  // Letzter Rückfall: OpenSky mit Rechteck um denselben Punkt (kleines Rechteck = 1 Credit).
  if (available('opensky')) {
    const dLat = Math.min(r / 60, 5);
    const dLon = Math.min(180, dLat / Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
    try {
      const j = await call('opensky', `https://opensky-network.org/api/states/all?lamin=${lat - dLat}&lomin=${lon - dLon}&lamax=${lat + dLat}&lomax=${lon + dLon}`);
      const list = (j.states ?? []).map(normOpenSky).filter(validPos);
      mark('opensky', true, L(`${list.length} Flugzeuge`, `${list.length} aircraft`));
      return list;
    } catch (err) {
      mark('opensky', false, err.message);
      errors.push(`opensky: ${err.message}`);
    }
  }
  throw new Error(errors.join(' · ') || L('keine Quelle verfügbar', 'no source available'));
}

export function flightsAround(lat, lon, radiusNm) {
  // Raster, damit nahe Kamerapositionen denselben Speicher nutzen.
  const qLat = Math.round(lat * 2) / 2;
  const qLon = Math.round(lon * 2) / 2;
  const qR = Math.min(250, Math.max(25, Math.ceil(radiusNm / 25) * 25));
  return cached(`flights:${qLat}:${qLon}:${qR}`, POINT_TTL, () => fetchPoint(qLat, qLon, qR), { swr: true, keep: 30 * 60_000 });
}

// Bildausschnitt mit festem Raster aus Abfragepunkten abdecken (5° Breite ≈ 300 NM, Umkreis 250 NM).
// Fest heißt: dieselben Punkte bei jeder Kamerabewegung, also Treffer im Zwischenspeicher.
const MAX_AREA_QUERIES = 10;
function latticePoints(w, s, e, n, clat, clon) {
  const pts = [];
  if (e < w) e += 360;
  for (let row = -72.5; row <= 72.5; row += 5) {
    if (row < s - 3 || row > n + 3) continue;
    const cols = Math.max(1, Math.ceil(360 / (5 / Math.cos((row * Math.PI) / 180))));
    const step = 360 / cols;
    for (let k = 0; k < cols; k++) {
      const base = -180 + (k + 0.5) * step;
      for (const cand of [base, base + 360]) {
        if (cand < w - step / 2 || cand > e + step / 2) continue;
        const lon = cand > 180 ? cand - 360 : cand;
        const dLat = row - clat;
        const dLon = (((lon - clon + 540) % 360) - 180) * Math.cos((clat * Math.PI) / 180);
        pts.push({ lat: row, lon: Math.round(lon * 100) / 100, d: dLat * dLat + dLon * dLon });
        break;
      }
    }
  }
  return pts.sort((a, b) => a.d - b.d).slice(0, MAX_AREA_QUERIES);
}

export async function flightsInView(w, s, e, n, clat, clon, heightM) {
  let pts;
  if (heightM < 350_000) {
    const r = Math.max(25, Math.min(250, (heightM / 1852) * 1.6));
    pts = [{ lat: clat, lon: clon, r }];
  } else {
    pts = latticePoints(w, s, e, n, clat, clon).map((p) => ({ ...p, r: 250 }));
  }
  // Höchstens ~6 s warten; was dann noch fehlt, kommt beim nächsten Abruf aus dem Speicher.
  const deadline = new Promise((r) => setTimeout(() => r('timeout'), 6000));
  const results = await Promise.all(pts.map((p) =>
    Promise.race([flightsAround(p.lat, p.lon, p.r), deadline]).catch((err) => ({ error: err.message }))));
  const byId = new Map();
  let ok = 0, age = 0, stale = false;
  const errors = [];
  for (const r of results) {
    if (r === 'timeout') continue;
    if (r.error && !r.data) { errors.push(r.error); continue; }
    ok++;
    stale ||= r.stale;
    age = Math.max(age, r.age);
    for (const f of withAge(r.data, r.age)) {
      const prev = byId.get(f.id);
      if (!prev || prev.seen > f.seen) byId.set(f.id, f);
    }
  }
  if (!ok && errors.length) throw new Error(errors[0]);
  return { data: { flights: [...byId.values()], points: pts.map((p) => [p.lat, p.lon, p.r]), loaded: ok, total: pts.length }, stale, age };
}

// Alter des Speichereintrags in "seen" einrechnen, damit der Browser alte Meldungen als alt erkennt.
export function withAge(list, ageMs) {
  if (!ageMs) return list;
  const add = ageMs / 1000;
  return list.map((f) => ({ ...f, seen: (f.seen ?? 0) + add }));
}

// ───── Weltweiter Schnappschuss (OpenSky) ─────
// Ein Abruf der ganzen Welt kostet 4 Credits. Ohne Konto gibt es 400 Credits am Tag, mit
// Konto (OPENSKY_CLIENT_ID / OPENSKY_CLIENT_SECRET) 4000 – daraus ergibt sich der Abstand.
const TOKEN_URL = 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token';
const token = (shared.openskyToken ??= { value: null, exp: 0 });

export const openskyAccount = () => Boolean(process.env.OPENSKY_CLIENT_ID && process.env.OPENSKY_CLIENT_SECRET);
export const globalInterval = () => (openskyAccount() ? 2 * 60_000 : 20 * 60_000);

async function openskyHeaders() {
  if (!openskyAccount()) return {};
  if (!token.value || Date.now() > token.exp) {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: process.env.OPENSKY_CLIENT_ID, client_secret: process.env.OPENSKY_CLIENT_SECRET }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw Object.assign(new Error(L(`OpenSky-Anmeldung fehlgeschlagen (HTTP ${res.status})`, `OpenSky sign-in failed (HTTP ${res.status})`)), { upstream: res.status });
    const j = await res.json();
    token.value = j.access_token;
    token.exp = Date.now() + ((j.expires_in ?? 1800) - 60) * 1000;
  }
  return { Authorization: `Bearer ${token.value}` };
}

const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);

export function globalFlights() {
  return cached('flights:global', globalInterval(), async () => {
    try {
      const j = await call('opensky', 'https://opensky-network.org/api/states/all', await openskyHeaders());
      // Kompakt als Felder, damit zehntausend Flugzeuge keine Megabytes werden:
      // ICAO, Rufzeichen, Breite, Länge, Höhe ft, Geschw. kt, Kurs, Steigrate ft/min, Squawk, Zeit der Position (s), Land
      const rows = [];
      for (const s of j.states ?? []) {
        if (s[8] || s[5] == null || s[6] == null) continue; // am Boden oder ohne Position
        const altM = s[13] ?? s[7];
        rows.push([
          s[0], (s[1] ?? '').trim() || null, s[6], s[5],
          altM != null ? Math.round(altM * 3.28084) : null,
          s[9] != null ? Math.round(s[9] * 1.94384) : null,
          r1(s[10]), s[11] != null ? Math.round(s[11] * 196.85) : null,
          s[14] ?? null, s[3] ?? s[4] ?? j.time, s[2] ?? null,
        ]);
      }
      mark('opensky/welt', true, L(`${rows.length} Flugzeuge weltweit`, `${rows.length} aircraft worldwide`));
      return { t: Date.now(), rows };
    } catch (err) {
      if (err.upstream === 401) token.value = null; // Zugang abgelaufen – beim nächsten Mal neu anmelden
      mark('opensky/welt', false, err.message);
      throw err;
    }
  }, { swr: true });
}

export function militaryFlights() {
  return cached('mil', 60_000, async () => {
    for (const name of ['adsb.fi', 'adsb.lol']) {
      if (!available(name)) continue;
      try {
        const j = await call(name, providers[name].mil);
        gpsSample(j.ac ?? j.aircraft);
        const list = (j.ac ?? j.aircraft ?? []).map((a) => ({ ...normReadsb(a, name), mil: true })).filter(validPos);
        recordTracks(list);
        mark(`${name}/mil`, true, L(`${list.length} Militärflugzeuge`, `${list.length} military aircraft`));
        return list;
      } catch (err) {
        mark(`${name}/mil`, false, err.message);
      }
    }
    throw new Error(L('Militärdaten derzeit nicht verfügbar', 'Military data currently unavailable'));
  }, { swr: true });
}

// ───── Rundgang für die GPS-Störkarte ─────
// Solange jemand die Störkarte ansieht, fragt der Server alle 25 Sekunden einen Punkt in bekannten
// Störgebieten ab (nur adsb.fi, ohne Tagesbudget) – langsam genug, dass der Ausschnitt nicht wartet.
const SCAN_POINTS = [
  [55.5, 19], [58.5, 22.5], [60, 27], [52.5, 23], [69.5, 28], // Ostsee, Kaliningrad, Finnischer Meerbusen, Polen/Belarus, Nordnorwegen
  [45, 30], [44, 37], [41, 41], [42, 46], // Schwarzes Meer, Kaukasus
  [34.5, 32.5], [32, 35.5], [30, 31.5], [34, 41], // Ostmittelmeer, Israel/Libanon, Ägypten, Syrien/Irak
  [27, 50], [25, 55.5], [31, 73], [37.5, 127], // Golf, Indien/Pakistan, Korea
];
const scan = (shared.gpsScan ??= { until: 0, next: 0, timer: null, last: 0, errors: 0 });

export function gpsScan() {
  scan.until = Date.now() + 10 * 60_000;
  if (!scan.timer) {
    scan.timer = setInterval(async () => {
      if (Date.now() > scan.until) { clearInterval(scan.timer); scan.timer = null; return; }
      if (!available('adsb.fi') || providers['adsb.fi'].nextAt - Date.now() > 3000) return;
      const [lat, lon] = SCAN_POINTS[scan.next++ % SCAN_POINTS.length];
      try {
        const j = await call('adsb.fi', providers['adsb.fi'].point(lat, lon, 250));
        gpsSample(j.ac ?? j.aircraft);
        scan.last = Date.now();
      } catch { scan.errors++; }
    }, 25_000);
    scan.timer.unref?.();
  }
  return { points: SCAN_POINTS.length, round: Math.floor(scan.next / SCAN_POINTS.length), last: scan.last || null };
}

// ───── Kreisflüge ─────
// Tanker, Aufklärer und Frühwarnflugzeuge fliegen oft stundenlang dieselbe Schleife. Aus den
// minütlichen Positionen der Militärliste: Wer sich in den letzten 90 Minuten auf engem Raum
// mindestens einmal ganz im Kreis gedreht hat, gilt als Kreisflug.
const tracks = (shared.milTracks ??= new Map()); // ICAO → { f, pts: [[t, lat, lon]] }
const TRACK_MS = 90 * 60_000;

function recordTracks(list) {
  const now = Date.now();
  for (const f of list) {
    if (f.gnd || !(f.gs > 80)) continue;
    const tr = tracks.get(f.id) ?? { f, pts: [] };
    tr.f = f;
    const t = now - (f.seen ?? 0) * 1000;
    const last = tr.pts.at(-1);
    if (!last || t - last[0] >= 40_000) tr.pts.push([t, f.lat, f.lon]);
    while (tr.pts.length && now - tr.pts[0][0] > TRACK_MS) tr.pts.shift();
    tracks.set(f.id, tr);
  }
  for (const [id, tr] of tracks) if (!tr.pts.length || now - tr.pts.at(-1)[0] > 15 * 60_000) tracks.delete(id);
}

const R = Math.PI / 180;
function km(a, b) {
  const dLat = (b[1] - a[1]) * R, dLon = (b[2] - a[2]) * R;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * R) * Math.cos(b[1] * R) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
function bearing(a, b) {
  const y = Math.sin((b[2] - a[2]) * R) * Math.cos(b[1] * R);
  const x = Math.cos(a[1] * R) * Math.sin(b[1] * R) - Math.sin(a[1] * R) * Math.cos(b[1] * R) * Math.cos((b[2] - a[2]) * R);
  return Math.atan2(y, x) / R;
}

export function orbits() {
  const out = [];
  for (const [id, tr] of tracks) {
    const pts = tr.pts.filter((p, i) => i === 0 || km(tr.pts[i - 1], p) > 1.5);
    if (pts.length < 12 || pts.at(-1)[0] - pts[0][0] < 20 * 60_000) continue;
    let turn = 0;
    let prev = null;
    for (let i = 1; i < pts.length; i++) {
      const b = bearing(pts[i - 1], pts[i]);
      if (prev != null) turn += ((b - prev + 540) % 360) - 180;
      prev = b;
    }
    if (Math.abs(turn) < 330) continue;
    const lat = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const lon = pts.reduce((s, p) => s + p[2], 0) / pts.length;
    const radius = Math.max(...pts.map((p) => km([0, lat, lon], p)));
    if (radius > 300) continue; // weite Strecke mit Umweg, keine Schleife
    const f = tr.f;
    out.push({
      id, cs: f.cs, reg: f.reg, type: f.type, cat: f.cat, alt: f.alt,
      laps: Math.round((Math.abs(turn) / 360) * 10) / 10, dir: turn > 0 ? 'rechts' : 'links',
      minutes: Math.round((pts.at(-1)[0] - pts[0][0]) / 60_000), lat, lon, radiusKm: Math.round(radius),
      path: pts.map((p) => [Math.round(p[1] * 1000) / 1000, Math.round(p[2] * 1000) / 1000]),
    });
  }
  return { t: Date.now(), tracked: tracks.size, list: out.sort((a, b) => b.laps - a.laps) };
}
