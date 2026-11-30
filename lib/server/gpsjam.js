// GPS-Störungen aus den ADS-B-Meldungen: Jedes Flugzeug meldet mit, wie genau es seine Position
// kennt (NACp). Wird GPS gestört, sinkt dieser Wert – meldet in einem Gebiet ein größerer Teil der
// Flugzeuge eine ungenaue Position, ist dort wahrscheinlich ein Störsender aktiv (Verfahren wie
// bei gpsjam.org). Gesammelt wird aus allen Abrufen, die der Server ohnehin macht, dazu ein
// langsamer Rundgang über bekannte Störgebiete (siehe flights.js, gpsScan).
import { shared } from './sources.js';

const WINDOW = 3 * 3600_000; // ausgewertet werden die letzten drei Stunden
const CELL = 1; // Rasterweite in Grad
const J = (shared.gpsjam ??= { samples: new Map(), last: 0 }); // "Kennung|Zelle" → { t, bad, lat, lon }

const cellOf = (lat, lon) => `${Math.floor(lat / CELL)}:${Math.floor(lon / CELL)}`;

/** Rohdaten (readsb-Format) einer Abfrage auswerten. */
export function gpsSample(list) {
  const now = Date.now();
  for (const a of list ?? []) {
    if (!a?.hex || a.alt_baro === 'ground') continue;
    // Position aus Multilateration oder TIS-B sagt nichts über das GPS an Bord.
    if (a.mlat?.includes?.('lat') || a.tisb?.includes?.('lat')) continue;
    // gpsOkBefore: der Empfänger hat bemerkt, dass das GPS ausgefallen ist – gilt an der letzten guten Position.
    const lost = a.gpsOkBefore != null && Number.isFinite(a.gpsOkLat) && Number.isFinite(a.gpsOkLon);
    const lat = lost ? a.gpsOkLat : a.lat, lon = lost ? a.gpsOkLon : a.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (!lost && (a.nac_p == null || !a.version)) continue; // alte Transponder melden keine Genauigkeit
    if ((a.seen_pos ?? 0) > 60) continue;
    // NACp 7 (< 185 m) melden auch ältere Empfänger im Normalbetrieb – gestört heißt schlechter als das.
    const bad = lost || a.nac_p < 7;
    J.samples.set(`${a.hex}|${cellOf(lat, lon)}`, { t: now - (a.seen_pos ?? 0) * 1000, bad, lat, lon });
  }
  if (now - J.last > 60_000) {
    J.last = now;
    for (const [k, s] of J.samples) if (now - s.t > WINDOW) J.samples.delete(k);
  }
}

/** Raster der letzten drei Stunden: [Süd, West, Flugzeuge, davon gestört] je Zelle mit genug Verkehr. */
export function gpsCells() {
  const now = Date.now();
  const cells = new Map();
  for (const [k, s] of J.samples) {
    if (now - s.t > WINDOW) continue;
    const cell = k.slice(k.indexOf('|') + 1);
    const c = cells.get(cell) ?? { n: 0, bad: 0, lat: Math.floor(s.lat / CELL) * CELL, lon: Math.floor(s.lon / CELL) * CELL };
    c.n++;
    if (s.bad) c.bad++;
    cells.set(cell, c);
  }
  const out = [];
  for (const c of cells.values()) if (c.n >= 4) out.push([c.lat, c.lon, c.n, c.bad]);
  return { t: now, window: WINDOW, cell: CELL, samples: J.samples.size, cells: out };
}
