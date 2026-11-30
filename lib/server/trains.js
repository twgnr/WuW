// Live-Züge in Finnland über Digitraffic (Fintraffic), ohne Schlüssel.
// Positionen: GPS aller fahrenden Züge (REST, die Quelle erneuert alle paar Sekunden).
// Zugdaten (Art, Betreiber, Fahrplan mit Verspätung): GraphQL, einmal pro Minute für alle laufenden
// Züge; Züge, die dort fehlen (gerade angekommen oder noch nicht abgefahren), einzeln nachgefragt.
// Nutzungsregeln: https://www.digitraffic.fi/en/support/instructions/ – Kennung im Kopf
// „Digitraffic-User“ (ohne persönliche Daten), gzip ist Pflicht, höchstens 60 Abrufe pro Minute.
import { cached, fetchWithTimeout, mark, shared, UA } from './sources.js';
import { L } from '../i18n-core.js';

const BASE = 'https://rata.digitraffic.fi';
const HEADERS = { 'Digitraffic-User': 'WhatsUpWorld/0.1', 'Accept-Encoding': 'gzip' };
const POS_TTL = 15_000; // Positionen: die Quelle hält ihre Antwort 5 s vor; 15 s reichen für eine flüssige Hochrechnung
const META_TTL = 60_000; // Fahrplan und Verspätungen
const EXTRA_TTL = 10 * 60_000; // nachgefragte Einzelzüge
const MAX_STALE = 20 * 60_000; // ältere Positionen gelten als abgestellt und fallen weg

// Fahrtrichtung kommt nicht mit – sie wird aus zwei aufeinanderfolgenden Positionen berechnet.
const T = (shared.trains ??= { prev: new Map(), extra: new Map() });

async function graphql(query) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30_000);
  try {
    const res = await fetch(`${BASE}/api/v2/graphql/graphql`, {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json', ...HEADERS },
      body: JSON.stringify({ query }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    if (!j.data) throw new Error(j.errors?.[0]?.message ?? L('Leere Antwort', 'Empty response'));
    return j.data;
  } finally {
    clearTimeout(timer);
  }
}

// Felder je Zug. Gefiltert wird hier im Code: die Quelle wendet `where` auf Fahrplanzeilen nicht an.
const FIELDS = `trainNumber departureDate cancelled trainType { name trainCategory { name } } operator { shortCode name } commuterLineid
  timeTableRows { station { shortCode name } type scheduledTime actualTime liveEstimateTime differenceInMinutes trainStopping commercialStop cancelled }`;

const CATS = { 'Long-distance': 'long', Commuter: 'commuter', Cargo: 'cargo' };
const station = (st) => (st ? { code: st.shortCode, name: String(st.name ?? st.shortCode).replace(/ asema$/, '') } : null);
const ms = (iso) => (iso ? Date.parse(iso) : null);

// Fahrplan auf das Nötige eindampfen: Start, Ziel, aktuelle Verspätung, nächster Halt.
function digest(t) {
  const rows = t.timeTableRows ?? [];
  const cat = CATS[t.trainType?.trainCategory?.name] ?? 'other';
  const passenger = cat === 'long' || cat === 'commuter';
  // Fahrgastzüge: nur Halte zum Ein- und Aussteigen; Güterzüge und Lokfahrten: jeder Halt
  const stops = (r) => r.trainStopping && !r.cancelled && (!passenger || r.commercialStop);
  let last = -1;
  for (let i = 0; i < rows.length; i++) if (rows[i].actualTime) last = i;
  const nextRow = rows.slice(last + 1).find((r) => stops(r) && r.type === 'ARRIVAL') ?? rows.slice(last + 1).find(stops) ?? null;
  const delay = nextRow?.differenceInMinutes ?? (last >= 0 ? rows[last].differenceInMinutes : null) ?? null;
  return {
    type: t.trainType?.name ?? null,
    cat,
    catName: t.trainType?.trainCategory?.name ?? null,
    line: t.commuterLineid || null,
    op: t.operator?.name ?? t.operator?.shortCode ?? null,
    opCode: t.operator?.shortCode ?? null,
    cancelled: Boolean(t.cancelled),
    from: station(rows[0]?.station),
    to: station(rows.at(-1)?.station),
    dep: ms(rows[0]?.scheduledTime),
    arr: ms(rows.at(-1)?.scheduledTime),
    delay,
    next: nextRow ? {
      ...station(nextRow.station),
      sched: ms(nextRow.scheduledTime),
      est: ms(nextRow.liveEstimateTime ?? nextRow.scheduledTime),
      arrival: nextRow.type === 'ARRIVAL',
    } : null,
    stopsLeft: rows.slice(last + 1).filter((r) => stops(r) && r.type === 'ARRIVAL').length,
  };
}

const keyOf = (nr, date) => `${nr}-${date}`;

// Alle laufenden Züge des Tages in einer Abfrage (rund 120 kB gzip-gepackt).
function runningTrains() {
  return cached('trains:running', META_TTL, async () => {
    const d = await graphql(`{ currentlyRunningTrains { ${FIELDS} } }`);
    const map = new Map();
    for (const t of d.currentlyRunningTrains ?? []) map.set(keyOf(t.trainNumber, t.departureDate), digest(t));
    return map;
  }, { swr: true, keep: 30 * 60_000 });
}

// Züge mit Position, die nicht (mehr) als laufend gelten: gebündelt nachfragen, je höchstens 40.
async function fillMissing(keys) {
  const now = Date.now();
  // Nur saubere Kennungen in die Abfrage (Nummer-JJJJ-MM-TT)
  const want = keys.filter((k) => /^\d{1,6}-\d{4}-\d\d-\d\d$/.test(k) && !(now - (T.extra.get(k)?.t ?? 0) < EXTRA_TTL)).slice(0, 120);
  for (let i = 0; i < want.length; i += 40) {
    const part = want.slice(i, i + 40);
    const q = part.map((k, j) => {
      const [nr, date] = [k.slice(0, k.indexOf('-')), k.slice(k.indexOf('-') + 1)];
      return `t${j}: train(trainNumber: ${Number(nr)}, departureDate: "${date}") { ${FIELDS} }`;
    }).join(' ');
    try {
      const d = await graphql(`{ ${q} }`);
      part.forEach((k, j) => { const t = d[`t${j}`]?.[0]; T.extra.set(k, { t: now, info: t ? digest(t) : null }); });
    } catch {
      // ohne Zugdaten trotzdem zeigen; nächster Versuch nach der Wartezeit
      for (const k of part) T.extra.set(k, { t: now, info: T.extra.get(k)?.info ?? null });
    }
  }
  for (const [k, v] of T.extra) if (now - v.t > 3 * EXTRA_TTL) T.extra.delete(k);
}

function bearing(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const y = Math.sin((lon2 - lon1) * r) * Math.cos(lat2 * r);
  const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
  return Math.round(((Math.atan2(y, x) / r) + 360) % 360);
}
function distM(lat1, lon1, lat2, lon2) {
  const k = 111_320;
  const dx = (lon2 - lon1) * k * Math.cos(((lat1 + lat2) / 2) * Math.PI / 180), dy = (lat2 - lat1) * k;
  return Math.hypot(dx, dy);
}

// Antwort für /api/trains: je Zug Position, Geschwindigkeit (km/h), Richtung und Zugdaten.
export function trains() {
  return cached('trains', POS_TTL, async () => {
    let locs;
    try {
      locs = await fetchWithTimeout(`${BASE}/api/v1/train-locations/latest/`, { headers: HEADERS, timeout: 20_000 });
      if (!Array.isArray(locs)) throw new Error(L('Unerwartete Antwort', 'Unexpected response'));
    } catch (err) {
      mark('digitraffic-rail', false, err.message);
      throw err;
    }
    const now = Date.now();
    let meta = new Map();
    let metaErr = null;
    try { meta = (await runningTrains()).data; } catch (err) { metaErr = err.message; }
    const fresh = locs.filter((l) => l.location?.coordinates && now - Date.parse(l.timestamp) < MAX_STALE);
    const missing = fresh.map((l) => keyOf(l.trainNumber, l.departureDate)).filter((k) => !meta.has(k));
    if (!metaErr && missing.length) await fillMissing(missing);

    const seen = new Set();
    const list = fresh.map((l) => {
      const id = keyOf(l.trainNumber, l.departureDate);
      const [lon, lat] = l.location.coordinates;
      const t = Date.parse(l.timestamp);
      seen.add(id);
      // Richtung aus der letzten abweichenden Position; im Stand bleibt die alte stehen
      const p = T.prev.get(id);
      let hdg = p?.hdg ?? null;
      if (p && t > p.t && distM(p.lat, p.lon, lat, lon) > 30) hdg = bearing(p.lat, p.lon, lat, lon);
      if (!p || t > p.t) T.prev.set(id, { lat, lon, t, hdg });
      return {
        id, nr: l.trainNumber, date: l.departureDate,
        lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5,
        speed: l.speed ?? null, hdg, t,
        ...(meta.get(id) ?? T.extra.get(id)?.info ?? { cat: 'other' }),
      };
    });
    for (const k of T.prev.keys()) if (!seen.has(k)) T.prev.delete(k);
    const known = list.filter((x) => x.type).length;
    // Positionen kamen an – die Quelle gilt als erreichbar, auch wenn die Zugdaten gerade fehlen
    mark('digitraffic-rail', true, L(`${list.length} Züge, ${known} mit Fahrplan${metaErr ? ` (Zugdaten gestört: ${metaErr})` : ''}`,
      `${list.length} trains, ${known} with timetable${metaErr ? ` (train data unavailable: ${metaErr})` : ''}`));
    return list;
  });
}
