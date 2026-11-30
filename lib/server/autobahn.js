// Verkehrslage auf den deutschen Autobahnen (Die Autobahn GmbH des Bundes, verkehr.autobahn.de),
// ohne Schlüssel: Verkehrsmeldungen (Stau, Unfall, Gefahren), Sperrungen und Baustellen.
// Die Schnittstelle liefert nur je Autobahn und Dienst eine Liste – bei gut 110 Autobahnen und drei
// Diensten sind das über 300 Abrufe. Deshalb wenige gleichzeitig, das Ergebnis zehn Minuten im
// Speicher, und je Autobahn und Dienst die letzte gute Antwort als Rückfall bei Teilausfällen.
// Webcams bietet die Schnittstelle zwar an, die Listen sind aber durchweg leer.
import { cached, fetchWithTimeout, mark, shared } from './sources.js';
import { L } from '../i18n-core.js';

const BASE = 'https://verkehr.autobahn.de/o/autobahn';
const SERVICES = ['warning', 'closure', 'roadworks'];
const PARALLEL = 4;
const lastGood = (shared.autobahnLast ??= new Map()); // "A1:warning" → Liste

const r4 = (v) => Math.round(v * 1e4) / 1e4;

// Kurze, stabile Kennung aus der langen Meldungskennung (FNV-1a, 32 bit)
function shortId(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

// Douglas-Peucker auf Länge/Breite; die Länge wird mit cos(Breite) gestaucht, damit die Toleranz
// in beiden Richtungen etwa gleich viele Meter bedeutet.
function simplify(pts, tol) {
  if (pts.length <= 2) return pts;
  const k = Math.cos((pts[0][1] * Math.PI) / 180);
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a][0] * k, ay = pts[a][1], bx = pts[b][0] * k, by = pts[b][1];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let best = -1, dmax = tol * tol;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] * k - ax, py = pts[i][1] - ay;
      const t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
      const ex = px - t * dx, ey = py - t * dy, d = ex * ex + ey * ey;
      if (d > dmax) { dmax = d; best = i; }
    }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// Ortszeit (Deutschland) → ms seit 1970, Sommerzeit eingerechnet
const BERLIN = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Berlin', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
function berlinTime(d, m, y, hh, mm) {
  const guess = Date.UTC(2000 + Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm));
  const p = Object.fromEntries(BERLIN.formatToParts(guess).map((x) => [x.type, x.value]));
  const shown = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  return guess - (shown - guess);
}
const DT = /(\d\d)\.(\d\d)\.(\d\d) um (\d\d):(\d\d)/;
const parseDT = (s) => { const m = String(s).match(DT); return m ? berlinTime(m[1], m[2], m[3], m[4], m[5]) : null; };
// "30.11.26 von 08:00 bis 14:30 Uhr" oder "03.12.26 20:00 bis zum 04.12.26 05:00 Uhr."
const WIN = /(\d\d)\.(\d\d)\.(\d\d)\s+(?:von\s+)?(\d\d):(\d\d)\s+bis\s+(?:zum\s+(\d\d)\.(\d\d)\.(\d\d)\s+)?(\d\d):(\d\d)/;

const num = (s) => { const v = Number.parseFloat(String(s ?? '').replace(',', '.')); return Number.isFinite(v) ? v : null; };

// Beschreibung (Liste von Zeilen) in Zeitangaben, Kennwerte und den verbleibenden Text zerlegen.
function parseDescription(lines) {
  const out = { start: null, end: null, total: null, windows: [], len: null, vmax: null, width: null, events: [], text: [] };
  let block = null; // 'win' | 'event' | null
  for (const raw of lines ?? []) {
    const l = String(raw ?? '').trim();
    if (!l) { block = null; continue; }
    let m;
    if (/^Zeitraum dieser Bauphase:?$/.test(l)) continue;
    if (/^Die Baustelle ist zu folgenden Zeiträumen gültig:?$/.test(l)) { block = 'win'; continue; }
    if (l === 'Ereignismeldung:') { block = 'event'; continue; }
    if (/^Beginn:/.test(l)) { out.start = parseDT(l); continue; }
    if (/^Ende:/.test(l)) { out.end = parseDT(l); continue; }
    if ((m = l.match(/^\(Ende der Gesamtmaßnahme: (\d\d)\.(\d\d)\.(\d\d)\)$/))) { out.total = L(`${m[1]}.${m[2]}.20${m[3]}`, `${m[1]}/${m[2]}/20${m[3]}`); continue; }
    if (/^Ereignisnummer:/.test(l)) continue;
    if (/^Länge:/.test(l)) {
      for (const part of l.split('|').map((x) => x.trim())) {
        if ((m = part.match(/^Länge: ([\d.,]+) km/))) out.len = num(m[1]);
        else if ((m = part.match(/^Max\. (\d+) km\/h/))) out.vmax = Number(m[1]);
        else if ((m = part.match(/Durchfahrtsbreite: ([\d.,]+) m/))) out.width = num(m[1]);
      }
      continue;
    }
    if (block === 'win') {
      if (out.windows.length < 8) out.windows.push(l.replace(/\.$/, ''));
      else if (out.windows.length === 8) out.windows.push('…');
      continue;
    }
    if (block === 'event') {
      const e = l.replace(/^-\s*/, '');
      // Geschwindigkeit und Zeitverlust stehen als eigene Felder in der Meldung
      if (!/^(Durchschnittsgeschwindigkeit|Reisezeitverlust):/.test(e)) out.events.push(e);
      continue;
    }
    out.text.push(l);
  }
  return out;
}

// Zeitfenster der Tagesbaustellen in ms umrechnen (für Beginn/Ende und „gerade aktiv“).
function windowSpans(windows) {
  const spans = [];
  for (const w of windows) {
    const m = w.match(WIN);
    if (!m) continue;
    const from = berlinTime(m[1], m[2], m[3], m[4], m[5]);
    let to = m[6] ? berlinTime(m[6], m[7], m[8], m[9], m[10]) : berlinTime(m[1], m[2], m[3], m[9], m[10]);
    if (to < from) to += 86400_000; // über Mitternacht
    spans.push([from, to]);
  }
  return spans;
}

const KIND_OF_CLOSURE = { CLOSURE: 'sperrung', CLOSURE_ENTRY_EXIT: 'as' };

function kindOf(service, x, events) {
  if (service === 'roadworks') return x.display_type === 'SHORT_TERM_ROADWORKS' ? 'tbau' : 'bau';
  if (service === 'closure') return KIND_OF_CLOSURE[x.display_type] ?? (/^CLOSURE_LOAD/.test(x.display_type) ? 'last' : 'sperrung');
  const all = [...events, ...(x.description ?? [])].join(' ');
  if (/Unfall/i.test(all)) return 'unfall';
  if (x.abnormalTrafficType || /Verkehrslage|Stau|stockend|Stillstand/i.test(all)) return 'stau';
  return 'gefahr';
}

// Verkehrslage als Code; Name und Farbe vergibt lib/globe/layers/autobahn.js
const TRAFFIC = new Set(['QUEUING_TRAFFIC', 'SLOW_TRAFFIC', 'HEAVY_TRAFFIC', 'STATIONARY_TRAFFIC', 'UNSPECIFIED_ABNORMAL_TRAFFIC']);

/**
 * Eine Meldung als kompaktes Feld:
 * [id, art, autobahn, abschnitt, richtung, breite, länge, beginn(ms|null), ende(ms|null), flags,
 *  zeitverlust(min|null), tempo(km/h|null), länge(km|null), höchstgeschw.(km/h|null), breite(m|null),
 *  zeitfenster[], gesamtende(Text|null), ereignisse[], text, linie([lon,lat,lon,lat,…]|null), verkehrsart]
 * flags: 1 = geplant (noch nicht begonnen), 2 = Vollsperrung, 4 = gerade aktiv (Zeitfenster läuft)
 */
function compact(service, road, x) {
  const lat = Number(x.coordinate?.lat), lon = Number(x.coordinate?.long);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const d = parseDescription(x.description);
  const kind = kindOf(service, x, d.events);
  const title = String(x.title ?? '').trim();
  const roadName = title.match(/^(A\s?\d+[a-z]?)\b/i)?.[1]?.replace(/\s/g, '') ?? road;
  const section = title.includes('|') ? title.split('|').slice(1).join('|').trim() : title;
  const dir = String(x.subtitle ?? '').trim().replace(/\s*->\s*/g, ' → ').replace(/^Betroffene Fahrtrichtung:\s*/, L('Richtung ', 'Direction '));
  let start = Date.parse(x.startTimestamp) || d.start;
  let end = d.end;
  const spans = windowSpans(d.windows);
  const now = Date.now();
  if (spans.length) {
    start ??= Math.min(...spans.map((s) => s[0]));
    end ??= Math.max(...spans.map((s) => s[1]));
  }
  let flags = 0;
  if (x.future === true || x.future === 'true') flags |= 1;
  // Vollsperrung nur, wenn die Meldung es sagt – „Sperrung“ heißt oft nur für Lkw oder eine Anschlussstelle
  const blocked = x.isBlocked === 'true' || [...d.events, ...d.text].some((t) => /Vollsperrung/.test(t));
  if (blocked) flags |= 2;
  if (spans.some(([a, b]) => now >= a && now <= b)) flags |= 4;
  // Abgelaufene Meldungen (Ende vorbei) hält die Quelle manchmal noch vor
  if (end && end < now - 3600_000) return null;
  let line = null;
  if (x.geometry?.type === 'LineString' && x.geometry.coordinates?.length >= 2) {
    const s = simplify(x.geometry.coordinates.map(([a, b]) => [Number(a), Number(b)]).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])), 0.0002);
    if (s.length >= 2) line = s.flatMap(([a, b]) => [r4(a), r4(b)]);
  }
  // Der Text wiederholt oft die Ortsangabe „A1: Köln -> Münster, zwischen …“ – die bleibt als Abschnitt
  const text = d.text.filter((t) => t !== title && !/^(Angespannte Verkehrslage|Unfall), seit/.test(t)).join('\n').slice(0, 800);
  return [
    shortId(String(x.identifier ?? `${road}:${lat}:${lon}:${title}`)), kind, roadName, section, dir, r4(lat), r4(lon),
    start || null, end || null, flags,
    num(x.delayTimeValue), num(x.averageSpeed), d.len, d.vmax, d.width,
    d.windows, d.total, d.events, text, line, TRAFFIC.has(x.abnormalTrafficType) ? x.abnormalTrafficType : null,
  ];
}

function roads() {
  return cached('autobahn:roads', 24 * 3600_000, async () => {
    const j = await fetchWithTimeout(`${BASE}/`, { timeout: 20000 });
    const list = (j.roads ?? []).map((r) => String(r).trim()).filter((r) => /^A\d+[a-z]?$/i.test(r));
    if (!list.length) throw new Error(L('keine Autobahnen', 'no motorways'));
    return list;
  }, { swr: true });
}

/** Alle Meldungen: { t, roads, failed, counts, list: [kompakte Felder, siehe compact()] } */
export function autobahn() {
  return cached('autobahn', 10 * 60_000, async () => {
    try {
      const names = (await roads()).data;
      const jobs = names.flatMap((r) => SERVICES.map((s) => [r, s]));
      const results = new Map();
      let failed = 0, next = 0;
      async function worker() {
        while (next < jobs.length) {
          const [r, s] = jobs[next++];
          const key = `${r}:${s}`;
          try {
            const j = await fetchWithTimeout(`${BASE}/${encodeURIComponent(r)}/services/${s}`, { timeout: 20000 });
            const l = Array.isArray(j?.[s]) ? j[s] : [];
            lastGood.set(key, l);
            results.set(key, l);
          } catch {
            failed++;
            if (lastGood.has(key)) results.set(key, lastGood.get(key));
          }
        }
      }
      await Promise.all(Array.from({ length: PARALLEL }, worker));
      if (failed > jobs.length / 2 && results.size < jobs.length / 2) throw new Error(L(`${failed} von ${jobs.length} Abrufen gescheitert`, `${failed} of ${jobs.length} requests failed`));
      const seen = new Set();
      const list = [];
      for (const [key, l] of results) {
        const [r, s] = key.split(':');
        for (const x of l) {
          const id = String(x?.identifier ?? '');
          if (id && seen.has(id)) continue; // Meldungen an Kreuzen stehen bei beiden Autobahnen
          seen.add(id);
          const c = compact(s, r, x);
          if (c) list.push(c);
        }
      }
      const counts = {};
      for (const c of list) counts[c[1]] = (counts[c[1]] ?? 0) + 1;
      const meld = (counts.stau ?? 0) + (counts.unfall ?? 0) + (counts.gefahr ?? 0);
      const sperr = (counts.sperrung ?? 0) + (counts.as ?? 0) + (counts.last ?? 0);
      const bau = (counts.bau ?? 0) + (counts.tbau ?? 0);
      mark('autobahn', true, L(`${meld} Verkehrsmeldungen, ${sperr} Sperrungen, ${bau} Baustellen${failed ? ` (${failed} Abrufe gescheitert)` : ''}`,
        `${meld} traffic reports, ${sperr} closures, ${bau} roadworks${failed ? ` (${failed} requests failed)` : ''}`));
      return { t: Date.now(), roads: names.length, failed, counts, list };
    } catch (err) {
      mark('autobahn', false, err.message);
      throw err;
    }
  }, { swr: true });
}
