// Zeitreise: Der Server legt in festen Abständen Schnappschüsse der Lage auf die Platte –
// weltweite Flüge (OpenSky), Militärflüge, Schiffe. Der Browser spult darin zurück und rechnet
// zwischen zwei Schnappschüssen die Positionen weich weiter.
//
// Je Schnappschuss eine gzip-Datei unter data/history (weltweit etwa 150–250 kB).
// HISTORY_HOURS legt fest, wie weit zurück aufbewahrt wird (Standard 24), HISTORY=off schaltet ab.
import { mkdirSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { shared, mark } from './sources.js';
import { globalFlights, militaryFlights } from './flights.js';
import { shipsIn, shipsEnabled } from './ships.js';
import { L } from '../i18n-core.js';

const DIR = join(process.cwd(), 'data', 'history');
const STEP = 5 * 60_000; // höchstens ein Schnappschuss alle fünf Minuten
const H = shared.history ??= { started: false, frames: [], lastFlightsT: 0, lastWrite: 0, timer: null, recent: new Map() };

export const historyEnabled = () => (process.env.HISTORY ?? '').toLowerCase() !== 'off';
const keepMs = () => Math.max(1, Number(process.env.HISTORY_HOURS) || 24) * 3600_000;
// Dateiname mit Zeit; „-f“ markiert Schnappschüsse mit weltweiten Flügen.
const fileOf = (fr) => join(DIR, `frame-${fr.t}${fr.f ? '-f' : ''}.json.gz`);

export function startHistory() {
  if (H.started || !historyEnabled()) return;
  H.started = true;
  mkdirSync(DIR, { recursive: true });
  // Vorhandene Aufzeichnung übernehmen (der Entwicklungsserver startet oft neu).
  H.frames = readdirSync(DIR).map((name) => name.match(/^frame-(\d+)(-f)?\.json\.gz$/)).filter(Boolean)
    .map((m) => ({ t: Number(m[1]), f: Boolean(m[2]) })).sort((a, b) => a.t - b.t);
  H.lastWrite = H.frames.at(-1)?.t ?? 0;
  H.lastFlightsT = H.frames.filter((fr) => fr.f).at(-1)?.t ?? 0;
  setTimeout(() => record().catch(() => {}), 15_000).unref();
  H.timer = setInterval(() => record().catch(() => {}), 60_000);
  H.timer.unref();
}

const r4 = (v) => (v == null ? null : Math.round(v * 1e4) / 1e4);

// Nie zwei Aufnahmen gleichzeitig: Ein langsamer OpenSky-Abruf kann in den nächsten Takt hineinlaufen.
async function record() {
  if (H.busy) return;
  H.busy = true;
  try { await recordOnce(); } finally { H.busy = false; }
}

async function recordOnce() {
  const now = Date.now();
  let flights = null, flightsT = null;
  try {
    const r = await globalFlights();
    if (r.data.t !== H.lastFlightsT) { flights = r.data.rows; flightsT = r.data.t; }
  } catch { /* ohne OpenSky: nur Militär und Schiffe */ }
  // Neuer weltweiter Schnappschuss: sofort sichern. Sonst nur alle fünf Minuten (Militär, Schiffe).
  // Mit OpenSky-Konto kommt alle zwei Minuten ein neuer Schnappschuss – dann trotzdem nur etwa alle vier.
  if (now - H.lastWrite < (flights ? STEP * 0.8 : STEP)) return;
  if (flights && flightsT - H.lastFlightsT < STEP * 0.8) { flights = null; flightsT = null; } // zu dicht am letzten

  let mil = [];
  try {
    const r = await militaryFlights();
    const nowS = now / 1000;
    // ICAO, Rufzeichen, Breite, Länge, Höhe ft, Geschw. kt, Kurs, Steigrate, Squawk, Zeit der Position (s), Typ, Kennzeichen
    mil = r.data.map((f) => [f.id, f.cs, r4(f.lat), r4(f.lon), f.alt != null ? Math.round(f.alt) : null, f.gs != null ? Math.round(f.gs) : null,
      f.trk != null ? Math.round(f.trk) : null, f.vr, f.sq, Math.round(nowS - (f.seen ?? 0) - r.age / 1000), f.type, f.reg]);
  } catch { /* keine Militärdaten */ }
  let ships = [];
  if (shipsEnabled()) {
    // MMSI, Name, Breite, Länge, Fahrt kn, Kurs, Steuerkurs, Typ, Zeit (s)
    ships = shipsIn(-180, -90, 180, 90, 60_000).filter((s) => s.lat != null)
      .map((s) => [s.id, s.name, r4(s.lat), r4(s.lon), s.sog ?? null, s.cog ?? null, s.hdg ?? null, s.type ?? null, Math.round((s.t ?? now) / 1000)]);
  }
  const fr = { t: flightsT ?? now, f: Boolean(flights) };
  if (H.frames.some((x) => x.t === fr.t)) return;
  writeFileSync(fileOf(fr), gzipSync(JSON.stringify({ t: fr.t, flights: flights ?? null, mil, ships })));
  if (flights) H.lastFlightsT = flightsT;
  H.lastWrite = now;
  H.frames.push(fr);
  H.frames.sort((a, b) => a.t - b.t);
  prune();
  mark('history', true, L(`${H.frames.length} Schnappschüsse`, `${H.frames.length} snapshots`));
}

function prune() {
  const cutoff = Date.now() - keepMs();
  while (H.frames.length && H.frames[0].t < cutoff) {
    const fr = H.frames.shift();
    try { unlinkSync(fileOf(fr)); } catch { /* schon weg */ }
    H.recent.delete(fr.t);
  }
}

export function historyIndex() {
  if (!historyEnabled()) return { enabled: false, frames: [] };
  // Je Schnappschuss [Zeit, enthält weltweite Flüge]
  return { enabled: true, frames: H.frames.map((fr) => [fr.t, fr.f ? 1 : 0]), keepHours: keepMs() / 3600_000, step: STEP };
}

// Schnappschuss genau zum Zeitpunkt t (aus dem Index). Die letzten paar bleiben im Speicher.
export function historyFrame(t) {
  const fr = H.frames.find((x) => x.t === t);
  if (!fr) throw Object.assign(new Error(L('Schnappschuss unbekannt', 'Unknown snapshot')), { status: 404 });
  let f = H.recent.get(t);
  if (!f) {
    f = JSON.parse(gunzipSync(readFileSync(fileOf(fr))).toString('utf8'));
    H.recent.set(t, f);
    while (H.recent.size > 6) H.recent.delete(H.recent.keys().next().value);
  }
  return f;
}
