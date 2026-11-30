// Energie-Kennzahlen für die Länderfarben: Day-Ahead-Strompreise je Gebotszone (energy-charts.info,
// Fraunhofer ISE) und Füllstände der Gasspeicher (GIE AGSI+, kostenloser Schlüssel).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { UA, cached, fetchWithTimeout, mark, shared } from './sources.js';
import { diskJson } from './military.js';
import { L } from '../i18n-core.js';

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const r2 = (v) => Math.round(v * 100) / 100;
const mean = (list) => (list.length ? list.reduce((s, v) => s + v, 0) / list.length : null);
const DAY = 86400_000;

// Kalendertag und Uhrzeit in Mitteleuropa – der Day-Ahead-Markt (SDAC) rechnet in MEZ/MESZ.
const berlin = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const local = (ms) => { const s = berlin.format(ms); return { day: s.slice(0, 10), time: s.slice(11, 16), hour: Number(s.slice(11, 13)) }; };
const dayLabel = (d) => L(`${d.slice(8, 10)}.${d.slice(5, 7)}.`, `${d.slice(8, 10)}/${d.slice(5, 7)}`);

// ───────────────────────── Strompreise (energy-charts.info) ─────────────────────────
// Day-Ahead-Preise in €/MWh, eine Gebotszone je Abruf. /price erlaubt nur 2 Abrufe pro Minute –
// deshalb baut ein Hintergrund-Durchlauf die Zonen nacheinander auf (alle ~31 s eine) und legt
// Tageswerte auf der Platte ab. Die Antwort liefert, was schon da ist, und sagt, ob noch geladen wird.
// Lizenz: CC BY 4.0 (Bundesnetzagentur | SMARD.de) für DE-LU, AT, BE, CH, CZ, DK1/2, FR, HU, IT-North,
// NL, NO2, PL, SE4, SI – alle anderen Zonen nur zur privaten, internen Nutzung (EPEX SPOT u. a.).

// Gebotszone → Länder (ISO-3166-Alpha-2, klein). Reihenfolge = Ladereihenfolge.
const BZN = [
  ['DE-LU', ['de', 'lu']], ['FR', ['fr']], ['NL', ['nl']], ['BE', ['be']], ['AT', ['at']], ['CH', ['ch']], ['PL', ['pl']],
  ['CZ', ['cz']], ['DK1', ['dk']], ['DK2', ['dk']], ['IT-North', ['it']], ['ES', ['es']], ['PT', ['pt']], ['SE3', ['se']],
  ['NO1', ['no']], ['FI', ['fi']], ['HU', ['hu']], ['SK', ['sk']], ['SI', ['si']], ['HR', ['hr']], ['RO', ['ro']],
  ['BG', ['bg']], ['GR', ['gr']], ['EE', ['ee']], ['LV', ['lv']], ['LT', ['lt']], ['RS', ['rs']], ['ME', ['me']],
  ['IE(SEM)', ['ie']], // UA-IPS fehlt mit Absicht: Preise in Hrywnja (UAH/MWh), nicht in Euro

  ['IT-Centre-North', ['it']], ['IT-Centre-South', ['it']], ['IT-South', ['it']], ['IT-Calabria', ['it']], ['IT-Sicily', ['it']], ['IT-Sardinia', ['it']],
  ['SE1', ['se']], ['SE2', ['se']], ['SE4', ['se']],
  ['NO2', ['no']], ['NO3', ['no']], ['NO4', ['no']], ['NO5', ['no']],
];
const EC_GAP = 31_000; // Abstand zwischen zwei Abrufen von /price (2 pro Minute)
const EC_KEEP = 31; // Tage Verlauf
const PRICE_FILE = 'energy-charts-prices.json';
const PRICE_VERSION = 1;

const ps = (shared.energyPrices ??= { zones: null, running: false, lastReq: 0, first: null, error: null });

async function loadZones(cacheDir) {
  if (ps.zones) return;
  try {
    const j = JSON.parse(await readFile(join(cacheDir, PRICE_FILE), 'utf8'));
    ps.zones = j.version === PRICE_VERSION ? j.zones : {};
  } catch { ps.zones = {}; }
}
async function saveZones(cacheDir) {
  try {
    await mkdir(cacheDir, { recursive: true });
    await writeFile(join(cacheDir, PRICE_FILE), JSON.stringify({ version: PRICE_VERSION, zones: ps.zones }));
  } catch { /* nur Zwischenspeicher */ }
}

// Muss die Zone neu geladen werden? Die Preise für morgen kommen gegen 13 Uhr, danach ändert sich nichts.
function due(z, now) {
  if (!z) return true;
  const age = now - z.t;
  const has = Object.keys(z.days ?? {}).length > 0;
  if (!has) return age > 10 * 60_000; // nach einem Fehlschlag in zehn Minuten wieder
  const l = local(now);
  if (z.days[local(now + DAY).day]) return age > DAY;
  if (l.hour >= 13) return age > 60 * 60_000; // morgen erwartet – stündlich nachsehen
  return z.days[l.day] ? age > 12 * 3600_000 : age > 30 * 60_000;
}

// Ein Abruf mit Rücksicht auf die Drosselung (Retry-After bei HTTP 429).
async function ecPrice(bzn, start, end) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const wait = ps.lastReq + EC_GAP - Date.now();
    if (wait > 0) await sleep(wait);
    ps.lastReq = Date.now();
    const q = new URLSearchParams({ bzn, start, end });
    const res = await fetch(`https://api.energy-charts.info/price?${q}`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(45000) });
    if (res.status === 429) {
      const after = Number(res.headers.get('retry-after'));
      ps.lastReq = Date.now() + (Number.isFinite(after) && after > 0 ? Math.min(after, 300) * 1000 : 60_000) - EC_GAP;
      continue;
    }
    if (res.status === 404) return null; // keine Daten für Zone/Zeitraum
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    if (j?.unit && !/EUR/i.test(j.unit)) throw new Error(L(`Einheit ${j.unit} statt €/MWh`, `unit ${j.unit} instead of €/MWh`));
    return j;
  }
  throw new Error(L('HTTP 429 (gedrosselt)', 'HTTP 429 (throttled)'));
}

// Viertelstunden- oder Stundenwerte → Tageswerte { Tag: [Mittel, Min, Max, Anzahl, Min um, Max um] }
function toDays(j) {
  const by = new Map();
  const ts = j?.unix_seconds ?? [], pr = j?.price ?? [];
  for (let i = 0; i < ts.length; i++) {
    const v = pr[i];
    if (v == null || !Number.isFinite(v)) continue;
    const l = local(ts[i] * 1000);
    let d = by.get(l.day);
    if (!d) by.set(l.day, (d = { sum: 0, n: 0, min: Infinity, max: -Infinity, minAt: null, maxAt: null }));
    d.sum += v; d.n++;
    if (v < d.min) { d.min = v; d.minAt = l.time; }
    if (v > d.max) { d.max = v; d.maxAt = l.time; }
  }
  const out = {};
  for (const [day, d] of by) if (d.n >= 20) out[day] = [r2(d.sum / d.n), r2(d.min), r2(d.max), d.n, d.minAt, d.maxAt];
  return out;
}

async function fetchZone(bzn) {
  const now = Date.now();
  const old = ps.zones[bzn];
  const known = Object.keys(old?.days ?? {}).sort();
  // Erst einen Monat, danach nur ab dem letzten bekannten Tag (jeweils bis morgen)
  const from = known.length >= 3 ? known.at(-1) : local(now - EC_KEEP * DAY).day;
  try {
    const j = await ecPrice(bzn, from, local(now + DAY).day);
    const days = { ...(old?.days ?? {}), ...toDays(j) };
    const oldest = local(now - (EC_KEEP + 1) * DAY).day;
    for (const d of Object.keys(days)) if (d < oldest) delete days[d];
    ps.zones[bzn] = { t: now, days, error: Object.keys(days).length ? null : L('keine Daten', 'no data') };
    return true;
  } catch (err) {
    ps.zones[bzn] = { ...(old ?? { days: {} }), t: now, error: err.message };
    return false;
  }
}

function kick(cacheDir) {
  if (ps.running) return;
  const now = Date.now();
  if (!BZN.some(([b]) => due(ps.zones[b], now))) return;
  ps.running = true;
  let firstDone;
  ps.first = new Promise((res) => { firstDone = res; });
  (async () => {
    try {
      for (const [bzn] of BZN) {
        if (!due(ps.zones[bzn], Date.now())) continue;
        await fetchZone(bzn);
        firstDone();
        await saveZones(cacheDir);
        const ok = BZN.filter(([b]) => Object.keys(ps.zones[b]?.days ?? {}).length).length;
        if (ok) mark('energy-charts-price', true, L(`${ok} von ${BZN.length} Gebotszonen`, `${ok} of ${BZN.length} bidding zones`));
        else mark('energy-charts-price', false, ps.zones[bzn]?.error ?? L('keine Daten', 'no data'));
      }
    } finally {
      ps.running = false;
      firstDone();
    }
  })();
}

// Zonenwert für heute (oder den letzten Tag davor, höchstens drei Tage alt)
function zoneToday(z, today) {
  const days = Object.keys(z?.days ?? {}).filter((d) => d <= today).sort();
  const d = days.at(-1);
  if (!d || d < local(Date.now() - 3 * DAY).day) return null;
  const [avg, min, max, , minAt, maxAt] = z.days[d];
  return { day: d, avg, min, max, minAt, maxAt };
}

/**
 * Day-Ahead-Strompreise je Land: { t, day, running, done, total, countries: { iso: { day, avg, min, max,
 * minAt, maxAt, minZone, maxZone, tomorrow, zones: [{ bzn, avg, min, max }], series: [[Tag, Mittel]] } } }
 */
export async function powerPrices(cacheDir) {
  await loadZones(cacheDir);
  kick(cacheDir);
  // Noch gar nichts da: auf die erste Zone warten (sie wird sofort abgerufen)
  const hasAny = () => BZN.some(([b]) => Object.keys(ps.zones[b]?.days ?? {}).length);
  if (!hasAny() && ps.first) await Promise.race([ps.first, sleep(50_000)]);
  if (!hasAny()) {
    const err = BZN.map(([b]) => ps.zones[b]?.error).find(Boolean);
    throw Object.assign(new Error(`energy-charts.info: ${err ?? L('noch keine Preise', 'no prices yet')}`), { status: 503 });
  }

  const now = Date.now();
  const today = local(now).day, tomorrow = local(now + DAY).day;
  const byIso = new Map();
  for (const [bzn, isos] of BZN) for (const iso of isos) { if (!byIso.has(iso)) byIso.set(iso, []); byIso.get(iso).push(bzn); }

  const countries = {};
  let t = 0, done = 0;
  for (const [bzn] of BZN) if (Object.keys(ps.zones[bzn]?.days ?? {}).length) { done++; t = Math.max(t, ps.zones[bzn].t); }
  for (const [iso, list] of byIso) {
    const zones = [];
    for (const bzn of list) {
      const z = ps.zones[bzn];
      const v = zoneToday(z, today);
      if (v) zones.push({ bzn, ...v, tomorrow: z.days[tomorrow]?.[0] ?? null });
    }
    if (!zones.length) continue;
    const lo = zones.reduce((a, b) => (b.min < a.min ? b : a));
    const hi = zones.reduce((a, b) => (b.max > a.max ? b : a));
    const tm = zones.map((z) => z.tomorrow).filter((v) => v != null);
    // Verlauf: Tagesmittel der Tage vor heute, gemittelt über die Zonen des Landes
    const days = new Map();
    for (const bzn of list) for (const [d, v] of Object.entries(ps.zones[bzn]?.days ?? {})) {
      if (d >= today) continue;
      if (!days.has(d)) days.set(d, []);
      days.get(d).push(v[0]);
    }
    const series = [...days].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-30).map(([d, v]) => [dayLabel(d), r2(mean(v))]);
    countries[iso] = {
      day: zones.map((z) => z.day).sort()[0],
      avg: r2(mean(zones.map((z) => z.avg))),
      min: lo.min, minAt: lo.minAt, minZone: zones.length > 1 ? lo.bzn : null,
      max: hi.max, maxAt: hi.maxAt, maxZone: zones.length > 1 ? hi.bzn : null,
      tomorrow: tm.length === zones.length ? r2(mean(tm)) : null,
      zones: zones.map((z) => ({ bzn: z.bzn, avg: z.avg, min: z.min, max: z.max })).sort((a, b) => a.bzn.localeCompare(b.bzn)),
      series,
    };
  }
  return {
    data: { t, day: today, running: ps.running, done, total: BZN.length, unit: '€/MWh', countries },
    age: t ? now - t : 0,
    stale: ps.running,
  };
}

// ───────────────────────── Gasspeicher (GIE AGSI+) ─────────────────────────
// Füllstände der Gasspeicher je Land, einmal täglich gegen 19:30 Uhr für den Vortag veröffentlicht.
// Kostenloser Schlüssel (Header x-key); ohne Schlüssel liefert AGSI keine Daten (nur die Firmenliste).
// Grenze: 60 Abrufe pro Minute je IP – hier nacheinander mit gut einer Sekunde Abstand.
// GIE verlangt eine Quellenangabe („GIE AGSI+“).

const AGSI = 'https://agsi.gie.eu/api';
// Rückfall, falls die Liste nicht abrufbar ist (Stand November 2026; „GB*“ = Großbritannien seit 2021)
const AGSI_COUNTRIES = ['AT', 'BE', 'BG', 'HR', 'CZ', 'DK', 'FR', 'DE', 'HU', 'IE', 'IT', 'LV', 'NL', 'PL', 'PT', 'RO', 'SK', 'ES', 'SE', 'UA', 'GB*'];
const isoOf = (code) => code.replace('*', '').toLowerCase();

export const gieEnabled = () => Boolean(process.env.GIE_API_KEY?.trim());

async function agsi(params) {
  const res = await fetch(`${AGSI}?${new URLSearchParams(params)}`, {
    headers: { 'User-Agent': UA, Accept: 'application/json', 'x-key': process.env.GIE_API_KEY.trim() },
    signal: AbortSignal.timeout(30000),
  });
  if (res.status === 429) throw new Error(L('AGSI: zu viele Abrufe (HTTP 429) – eine Minute Pause', 'AGSI: too many requests (HTTP 429) – pausing for a minute'));
  if (!res.ok) throw new Error(`AGSI: HTTP ${res.status}`);
  const j = await res.json();
  // AGSI meldet einen falschen Schlüssel mit HTTP 200 und „error“
  if (j?.error) throw Object.assign(new Error(`AGSI: ${j.message ?? j.error}${/key/i.test(j.message ?? '') ? L(' – Schlüssel im Einrichtungsassistenten prüfen', ' – check the key in the setup wizard') : ''}`), { status: /denied|key/i.test(`${j.error} ${j.message}`) ? 401 : 502 });
  return j;
}

// Länder mit laufenden Speichern laut Firmenliste (ohne Schlüssel abrufbar)
async function agsiCountries() {
  try {
    const list = await fetchWithTimeout(`${AGSI}/about?show=listing`, { timeout: 30000 });
    const today = new Date().toISOString().slice(0, 10);
    const set = new Set();
    for (const c of list) if (c.facilities?.some((f) => !f.operational_end_date || f.operational_end_date > today)) set.add(c.country);
    return set.size ? [...set] : AGSI_COUNTRIES;
  } catch { return AGSI_COUNTRIES; }
}

const n = (v) => { const x = Number(v); return v != null && v !== '' && v !== '-' && Number.isFinite(x) ? x : null; };
const entry = (e) => ({
  day: e.gasDayStart, full: n(e.full), twh: n(e.gasInStorage), wgv: n(e.workingGasVolume),
  inj: n(e.injection), wd: n(e.withdrawal), trend: n(e.trend), status: e.status ?? null,
});
const valid = (e) => e.full != null && e.status !== 'N';

/**
 * Gasspeicher je Land: { gasDay, eu, countries: { iso: { day, full, twh, wgv, inj, wd, trend,
 * change7, net7, yearAgo: { day, full }, series: [[Tag, %]] } } }
 */
export function gasStorage(cacheDir) {
  if (!gieEnabled()) {
    mark('agsi', false, L('GIE_API_KEY fehlt', 'GIE_API_KEY missing'));
    throw Object.assign(new Error(L('GIE_API_KEY fehlt – im Einrichtungsassistenten eintragen', 'GIE_API_KEY missing – enter it in the setup wizard')), { status: 503 });
  }
  return cached('gasstorage', 3 * 3600_000, () => diskJson(cacheDir, 'agsi-storage.json', 3 * 3600_000, async () => {
    try {
      const now = Date.now();
      const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
      const codes = await agsiCountries();
      const one = async (params) => { const j = await agsi(params); await sleep(1100); return (j.data ?? []).map(entry).filter(valid); };
      // EU gesamt – zugleich Schlüsselprüfung, bevor die Länder abgefragt werden
      const eu = (await one({ type: 'eu', from: iso(now - 10 * DAY), to: iso(now), size: '30' })).sort((a, b) => (a.day < b.day ? 1 : -1))[0] ?? null;
      const countries = {};
      let failed = 0;
      for (const code of codes) {
        try {
          const rows = (await one({ country: code, from: iso(now - 75 * DAY), to: iso(now), size: '100' })).sort((a, b) => (a.day < b.day ? -1 : 1));
          const last = rows.at(-1);
          if (!last) continue;
          const t = Date.parse(last.day);
          const ago = (days) => rows.filter((r) => Date.parse(r.day) <= t - days * DAY).at(-1) ?? null;
          const w = ago(7);
          const week = rows.filter((r) => Date.parse(r.day) > t - 7 * DAY);
          const nets = week.map((r) => (r.inj ?? 0) - (r.wd ?? 0));
          // Füllstand vor einem Jahr (wenige Tage Spielraum, falls der Tag fehlt)
          const y = t - 365 * DAY;
          const prev = (await one({ country: code, from: iso(y - 3 * DAY), to: iso(y + 3 * DAY), size: '10' }))
            .sort((a, b) => Math.abs(Date.parse(a.day) - y) - Math.abs(Date.parse(b.day) - y))[0] ?? null;
          // Verlauf im Wochenabstand rückwärts ab dem letzten Tag
          const series = [];
          for (let k = 10; k >= 1; k--) { const r = ago(7 * k); if (r && !series.some((s) => s[0] === r.day)) series.push([r.day, r.full]); }
          countries[isoOf(code)] = {
            day: last.day, full: last.full, twh: last.twh, wgv: last.wgv, inj: last.inj, wd: last.wd, trend: last.trend,
            change7: w ? r2(last.full - w.full) : null,
            net7: nets.length ? r2(mean(nets)) : null,
            yearAgo: prev ? { day: prev.day, full: prev.full } : null,
            series: series.map(([d, v]) => [dayLabel(d), v]),
          };
        } catch (err) {
          if (err.status === 401) throw err;
          failed++;
        }
      }
      const count = Object.keys(countries).length;
      if (!count) throw new Error(L('AGSI: keine Länderdaten', 'AGSI: no country data'));
      mark('agsi', true, L(`${count} Länder${failed ? ` (${failed} ohne Antwort)` : ''}, Gastag ${eu?.day ?? '?'}`, `${count} countries${failed ? ` (${failed} without response)` : ''}, gas day ${eu?.day ?? '?'}`));
      return { gasDay: eu?.day ?? null, eu, countries };
    } catch (err) {
      mark('agsi', false, err.message);
      throw err;
    }
  }), { swr: true });
}
