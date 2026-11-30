// Live-Schiffe aus zwei Quellen in einem gemeinsamen Bestand (MMSI -> Schiff, neuere Meldung gewinnt):
// - AISStream (kostenloser Schlüssel nötig: https://aisstream.io): weltweit, WebSocket-Verbindung.
// - Digitraffic Marine (Fintraffic, ohne Schlüssel): Ostsee um Finnland, Abruf einmal pro Minute.
// Ohne Schlüssel laufen nur die Schiffe aus Digitraffic.
import { health, shared, fetchWithTimeout, mark as markSource } from './sources.js';
import { L } from '../i18n-core.js';

const S = (shared.ships ??= { map: new Map(), socket: null, retryMs: 5000, started: false });
const ships = S.map; // MMSI -> Schiff
const MAX_AGE = 30 * 60_000;
const MAX_SHIPS = 60_000;

function mark(ok, info) {
  const h = (health.aisstream ??= {});
  h.ok = ok;
  if (ok) { h.lastOk = Date.now(); h.error = null; h.info = info; } else { h.lastError = Date.now(); h.error = info; }
}

// Startet beide Quellen; Digitraffic auch ohne Schlüssel (startShips(undefined)).
export function startShips(apiKey) {
  startDigitraffic();
  if (S.started) return;
  S.started = true;
  S.key = apiKey || null;
  if (!apiKey) {
    health.aisstream = { ok: null, error: L('Kein AISSTREAM_API_KEY gesetzt', 'No AISSTREAM_API_KEY set') };
    return;
  }
  if (typeof WebSocket !== 'function') {
    mark(false, L('Node ohne WebSocket – Node 22 oder neuer nötig', 'Node without WebSocket – Node 22 or newer required'));
    return;
  }
  connect(apiKey, S.gen ?? 0);
  startPruner();
}

function startPruner() {
  if (!S.pruner) { S.pruner = setInterval(prune, 60_000); S.pruner.unref(); }
}

// Der Einrichtungsassistent hat den Schlüssel geändert: alte Verbindung schließen und mit dem
// neuen Schlüssel neu verbinden. Wurde noch nie verbunden, übernimmt das der nächste Abruf.
export function restartShips(apiKey) {
  if (!S.started || (apiKey || null) === (S.key ?? null)) return;
  S.gen = (S.gen ?? 0) + 1; // offene Wiederholungen der alten Verbindung verfallen damit
  const old = S.socket;
  S.socket = null;
  try { old?.close(); } catch { /* schon zu */ }
  S.started = false;
  S.retryMs = 5000;
  startShips(apiKey);
}

function connect(apiKey, gen) {
  if (gen !== (S.gen ?? 0)) return;
  const socket = (S.socket = new WebSocket('wss://stream.aisstream.io/v0/stream'));
  socket.addEventListener('open', () => {
    // retryMs erst bei der ersten echten Nachricht zurücksetzen: bei ungültigem Schlüssel nimmt
    // AISStream die Verbindung an, schickt einen Fehler und trennt – sonst gäbe es alle 5 s einen Versuch.
    socket.send(JSON.stringify({
      APIKey: apiKey,
      BoundingBoxes: [[[-90, -180], [90, 180]]],
      FilterMessageTypes: ['PositionReport', 'StandardClassBPositionReport', 'ShipStaticData'],
    }));
    mark(true, L('verbunden', 'connected'));
  });
  socket.addEventListener('message', async (ev) => {
    try {
      const text = typeof ev.data === 'string' ? ev.data : await new Response(ev.data).text();
      const msg = JSON.parse(text);
      if (!msg.error) S.retryMs = 5000;
      handle(msg);
    } catch { /* einzelne kaputte Nachrichten ignorieren */ }
  });
  socket.addEventListener('close', () => {
    if (gen !== (S.gen ?? 0)) return; // bewusst geschlossen, neuer Schlüssel
    mark(false, L(`Verbindung getrennt – neuer Versuch in ${S.retryMs / 1000} s`, `Disconnected – retrying in ${S.retryMs / 1000} s`));
    setTimeout(() => connect(apiKey, gen), S.retryMs).unref();
    S.retryMs = Math.min(S.retryMs * 2, 5 * 60_000);
  });
  socket.addEventListener('error', () => { /* close folgt */ });
}

function handle(msg) {
  if (msg.error) { mark(false, msg.error); return; }
  const meta = msg.MetaData ?? {};
  const mmsi = meta.MMSI;
  if (!mmsi) return;
  let s = ships.get(mmsi);
  if (!s) {
    if (ships.size >= MAX_SHIPS) return;
    s = { id: mmsi, name: null, lat: null, lon: null };
    ships.set(mmsi, s);
  }
  if (meta.ShipName?.trim()) s.name = meta.ShipName.trim();
  const m = msg.Message ?? {};
  const pos = m.PositionReport ?? m.StandardClassBPositionReport;
  if (pos) {
    s.lat = pos.Latitude;
    s.lon = pos.Longitude;
    s.sog = pos.Sog;
    s.cog = pos.Cog;
    s.hdg = pos.TrueHeading === 511 ? null : pos.TrueHeading;
    s.nav = pos.NavigationalStatus ?? null;
    s.t = Date.now();
    s.src = 'aisstream';
  }
  const st = m.ShipStaticData;
  if (st) {
    s.type = st.Type;
    s.dest = st.Destination?.trim() || null;
    s.callsign = st.CallSign?.trim() || null;
    s.len = (st.Dimension?.A ?? 0) + (st.Dimension?.B ?? 0) || null;
  }
}

function prune() {
  const now = Date.now();
  for (const [k, s] of ships) if (!s.t || now - s.t > MAX_AGE) ships.delete(k);
  // Nur mit AISStream-Verbindung: ohne Schlüssel bleibt dort der Hinweis „Kein Schlüssel“ stehen
  if (S.socket) mark(health.aisstream?.ok ?? false, L(`${ships.size} Schiffe im Speicher`, `${ships.size} ships in memory`));
}

// ───────────────────────── Digitraffic Marine (Finnland) ─────────────────────────
// Positionen und Stammdaten der Schiffe in finnischen Gewässern und der nördlichen Ostsee
// (Küstenstationen von Fintraffic). Regeln: Kopf „Digitraffic-User“, gzip, höchstens 60 Abrufe
// pro Minute; die Antworten werden ohnehin nur einmal pro Minute erneuert.
// Abgerufen wird immer die volle Liste ohne `from`: gleiche Adressen beantwortet der CDN-Zwischenspeicher
// der Quelle, und die Liste ist gepackt nur rund 40 kB groß – ein Delta spart kaum etwas.
const DT = 'https://meri.digitraffic.fi/api/ais/v1';
const DT_HEADERS = { 'Digitraffic-User': 'WhatsUpWorld/0.1', 'Accept-Encoding': 'gzip' };
const DT_EVERY = 60_000;
const DT_META_EVERY = 30 * 60_000;
const dtMeta = (S.dtMeta ??= new Map()); // MMSI -> Stammdaten (Name, Typ, Ziel …)

// Der Zeitgeber ruft immer die Fassung aus dem zuletzt geladenen Modul (Next lädt bei Änderungen neu).
S.dtPoll = pollDigitraffic;

function startDigitraffic() {
  if (S.dtTimer) return;
  S.dtTimer = setInterval(() => S.dtPoll?.(), DT_EVERY);
  S.dtTimer.unref();
  S.dtPoll();
  startPruner();
}

async function pollDigitraffic() {
  if (S.dtBusy) return;
  S.dtBusy = true;
  try {
    const now = Date.now();
    if (!(now - (S.dtMetaT ?? 0) < DT_META_EVERY)) {
      try {
        // Beim ersten Mal alle Stammdaten der letzten 30 Tage, danach die Standardliste (24 h)
        const from = S.dtMetaT ? '' : `?from=${now - 30 * 86400_000}`;
        const list = await fetchWithTimeout(`${DT}/vessels${from}`, { headers: DT_HEADERS, timeout: 30_000 });
        for (const v of Array.isArray(list) ? list : []) if (v?.mmsi) dtMeta.set(v.mmsi, v);
        S.dtMetaT = now;
      } catch {
        // Stammdaten sind Beiwerk: Positionen trotzdem holen, Stammdaten in 5 min erneut versuchen
        S.dtMetaT = now - DT_META_EVERY + 5 * 60_000;
      }
    }
    const j = await fetchWithTimeout(`${DT}/locations`, { headers: DT_HEADERS, timeout: 30_000 });
    let n = 0;
    for (const f of j?.features ?? []) if (mergeDigitraffic(f, now)) n++;
    S.dtCount = n;
    markSource('digitraffic-ais', true, L(`${n} Schiffe (Ostsee)`, `${n} ships (Baltic Sea)`));
  } catch (err) {
    markSource('digitraffic-ais', false, err.message);
  } finally {
    S.dtBusy = false;
  }
}

// Eine Digitraffic-Position in den gemeinsamen Bestand übernehmen. Gibt true zurück, wenn sie gültig war.
function mergeDigitraffic(f, now) {
  const p = f?.properties ?? {};
  const mmsi = f?.mmsi ?? p.mmsi;
  const [lon, lat] = f?.geometry?.coordinates ?? [];
  const t = p.timestampExternal;
  if (!mmsi || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return false;
  if (!Number.isFinite(t) || now - t > MAX_AGE) return false; // die Liste reicht 24 h zurück
  let s = ships.get(mmsi);
  if (!s) {
    if (ships.size >= MAX_SHIPS) return false;
    s = { id: mmsi, name: null, lat: null, lon: null };
    ships.set(mmsi, s);
  }
  // Dieselbe MMSI auch über AISStream: die neuere Meldung gewinnt
  if (!(s.t >= t)) {
    s.lat = lat;
    s.lon = lon;
    s.sog = p.sog != null && p.sog < 102.3 ? p.sog : null; // 102,3 = nicht verfügbar
    s.cog = p.cog != null && p.cog < 360 ? p.cog : null; // 360 = nicht verfügbar
    s.hdg = p.heading == null || p.heading === 511 ? null : p.heading;
    s.nav = p.navStat ?? null;
    s.t = Math.min(t, now);
    s.src = 'digitraffic';
  }
  // Stammdaten nur ergänzen – was AISStream schon geliefert hat, bleibt
  const v = dtMeta.get(mmsi);
  if (v) {
    if (!s.name && v.name?.trim()) s.name = v.name.trim();
    if (s.type == null && v.shipType) s.type = v.shipType;
    if (!s.dest && v.destination?.trim()) s.dest = v.destination.trim();
    if (!s.callsign && v.callSign?.trim()) s.callsign = v.callSign.trim();
    if (!s.len) s.len = (v.referencePointA ?? 0) + (v.referencePointB ?? 0) || null;
    if (!s.imo && v.imo) s.imo = v.imo;
  }
  return true;
}

/** Welche Schiffsquellen laufen (für die Statusanzeige). */
export function shipSources() {
  return { aisstream: S.socket !== null, digitraffic: Boolean(S.dtTimer), digitrafficShips: S.dtCount ?? 0, total: ships.size };
}

export function shipsIn(w, s, e, n, limit = 6000) {
  const out = [];
  const wraps = w > e; // Rechteck über die Datumsgrenze
  for (const sh of ships.values()) {
    if (sh.lat == null || sh.lat < s || sh.lat > n) continue;
    const inLon = wraps ? sh.lon >= w || sh.lon <= e : sh.lon >= w && sh.lon <= e;
    if (!inLon) continue;
    out.push(sh);
    if (out.length >= limit) break;
  }
  return out;
}

// Mindestens eine Quelle läuft: AISStream verbunden oder Digitraffic gestartet (auch ohne Schlüssel).
export const shipsEnabled = () => (S.socket ?? null) !== null || Boolean(S.dtTimer);

// Kriegs- und Behördenschiffe: AIS-Typ 35 („militärischer Einsatz“) oder ein Marine-Präfix im Namen.
// Viele Marinen schalten AIS im Einsatz ab – die Liste zeigt nur, wer sendet.
const NAVY = /^(USS|USNS|USCGC|HMS|HMCS|HMAS|HMNZS|FGS|HNLMS|HNOMS|KNM|HDMS|HSWMS|FNS|ITS|ESPS|SPS|NRP|TCG|ORP|ROKS|JS|INS|KRI|BNS|ENS|HS|CCGS|BAP|ARC|ARM|SAS|RSS|KD|PNS|TCSG|RFS|WARSHIP)\s/i;
export function navalShips() {
  const out = [];
  for (const sh of ships.values()) {
    if (sh.lat == null) continue;
    if (sh.type === 35 || NAVY.test(sh.name ?? '') || /\b(WARSHIP|NAVY)\b/i.test(sh.name ?? '')) out.push(sh);
  }
  return out;
}
