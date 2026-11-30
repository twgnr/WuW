// Erdbeben der letzten 24 Stunden (USGS und EMSC, auf dem Server zusammengeführt). Größe nach
// Magnitude, Farbe nach Herdtiefe, Beben der letzten Stunde pulsieren.
import { C, api, fmtAge, clock } from '../util.js';
import { tr, num, LOCALE } from '../../i18n.js';

const deNum = (v, d = 1) => (Number.isFinite(v) ? num(v, d) : '?');
// „EMSC M 4,4 ml (INGV)“ – eine Meldung je Quelle, in Klammern die meldende Erdbebenwarte
const report = (l) => `${l.source} M ${deNum(l.mag)}${l.magType ? ` ${l.magType}` : ''}${l.agency ? ` (${l.agency})` : ''}`;

function depthColor(km) {
  if (km < 35) return C.Color.fromCssColorString('#ff4d4d');
  if (km < 70) return C.Color.fromCssColorString('#ff9f43');
  if (km < 300) return C.Color.fromCssColorString('#ffe066');
  return C.Color.fromCssColorString('#4dd2ff');
}

export function createQuakes(viewer) {
  const scene = viewer.scene;
  const points = scene.primitives.add(new C.PointPrimitiveCollection());
  const rings = scene.primitives.add(new C.PointPrimitiveCollection());
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const items = new Map();
  const state = { on: true, error: null };
  let replay = false; // Zeitreise: Beben der letzten sieben Tage, gefiltert nach dem gezeigten Zeitpunkt
  let lastApply = 0;

  function clear() {
    points.removeAll(); rings.removeAll(); labels.removeAll();
    items.clear();
  }

  async function poll() {
    try {
      const wanted = replay;
      const list = await api(replay ? '/api/quakes?range=week' : '/api/quakes');
      if (wanted !== replay) return; // inzwischen umgeschaltet
      const seen = new Set();
      for (const q of list) {
        seen.add(q.id);
        if (items.has(q.id)) {
          const it = items.get(q.id);
          // Kommt die zweite Quelle hinzu, können sich Herd und Magnitude ändern
          if (q.lat !== it.q.lat || q.lon !== it.q.lon) {
            it.pos = C.Cartesian3.fromDegrees(q.lon, q.lat, 0);
            it.pt.position = it.pos;
            if (it.ring) it.ring.position = it.pos;
            if (it.lb) it.lb.position = it.pos;
          }
          if (q.mag !== it.q.mag) {
            const m = Math.max(0, q.mag ?? 0);
            it.pt.pixelSize = 3 + m * 2.6;
            if (it.lb) it.lb.text = `M${m.toFixed(1)}`;
          }
          it.q = q;
          continue;
        }
        const pos = C.Cartesian3.fromDegrees(q.lon, q.lat, 0);
        const color = depthColor(q.depth);
        const mag = Math.max(0, q.mag ?? 0);
        const it = {
          q, pos, color,
          pt: points.add({
            position: pos, color: color.withAlpha(0.85), pixelSize: 3 + mag * 2.6,
            outlineColor: C.Color.BLACK.withAlpha(0.7), outlineWidth: 1,
            disableDepthTestDistance: 0, id: { layer: 'quakes', id: q.id },
          }),
          ring: null, lb: null,
        };
        if (replay || Date.now() - q.time < 3600_000 || mag >= 5) {
          it.ring = rings.add({ position: pos, color: C.Color.TRANSPARENT, outlineColor: color, outlineWidth: 2, pixelSize: 10 });
        }
        if (mag >= 4.5) {
          it.lb = labels.add({
            position: pos, text: `M${mag.toFixed(1)}`, font: 'bold 12px "Cascadia Mono", Consolas, monospace',
            fillColor: color, outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new C.Cartesian2(0, -14 - mag * 1.3), distanceDisplayCondition: new C.DistanceDisplayCondition(0, 2.5e7),
            id: { layer: 'quakes', id: q.id },
          });
        }
        items.set(q.id, it);
      }
      for (const [id, it] of items) {
        if (seen.has(id)) continue;
        points.remove(it.pt);
        if (it.ring) rings.remove(it.ring);
        if (it.lb) labels.remove(it.lb);
        items.delete(id);
      }
      applyVisibility();
      state.error = null;
    } catch (err) {
      state.error = err.message;
    }
  }

  // In der Zeitreise: nur Beben der 24 Stunden vor dem gezeigten Zeitpunkt, Ringe für die letzte Stunde.
  const inTime = (q, T) => clock.live || (q.time <= T && q.time > T - 86400_000);
  function applyVisibility() {
    // gezeichnet wird nur vor dem Horizont (engine.js)
    const T = clock.now();
    for (const it of items.values()) {
      const on = state.on && inTime(it.q, T);
      it.pt.want = on;
      if (it.ring) it.ring.want = on && (clock.live || (it.q.mag ?? 0) >= 5 || T - it.q.time < 3600_000);
      if (it.lb) it.lb.want = on;
    }
  }

  function tick(now) {
    if (!state.on) return;
    if (!clock.live && now - lastApply > 400) { lastApply = now; applyVisibility(); }
    const phase = (now % 2000) / 2000;
    for (const it of items.values()) {
      if (!it.ring) continue;
      const mag = Math.max(1, it.q.mag ?? 1);
      it.ring.pixelSize = 6 + phase * (14 + mag * 6);
      it.ring.outlineColor = it.color.withAlpha(1 - phase);
    }
  }

  return {
    key: 'quakes',
    cull: [points, rings, labels],
    start() { poll(); state.timer = setInterval(poll, 60_000); },
    stop() { clearInterval(state.timer); },
    tick,
    get state() { return state; },
    setVisible(on) { state.on = on; applyVisibility(); },
    /** Zeitreise an/aus: lädt die Beben der letzten Woche bzw. wieder die der letzten 24 Stunden. */
    setReplay(on) { if (replay === on) return; replay = on; clear(); poll(); },
    get count() {
      if (!state.on) return 0;
      if (clock.live) return items.size;
      let n = 0;
      const T = clock.now();
      for (const it of items.values()) if (inTime(it.q, T)) n++;
      return n;
    },
    /** Stärkstes Beben der letzten 24 Stunden (für die Tour) und neue starke Beben (für Alarme). */
    list: () => [...items.values()].map((it) => it.q),
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const q = it.q;
      // Bei nur einer Quelle schickt der Server keine Liste – aus den Angaben des Bebens bilden
      const links = q.links ?? (q.source ? [{ source: q.source, url: q.url, mag: q.mag, magType: q.magType, agency: q.agency }] : []);
      return {
        kind: tr('ERDBEBEN', 'EARTHQUAKE'),
        title: `M ${q.mag?.toFixed(1) ?? '?'}`,
        subtitle: q.place ?? tr('Ort unbekannt', 'Location unknown'),
        rows: [
          [tr('Zeit', 'Time'), `${new Date(q.time).toLocaleString(LOCALE)} (${fmtAge(Date.now() - q.time)})`],
          [tr('Herdtiefe', 'Depth'), `${deNum(q.depth)} km`],
          ['Position', `${q.lat.toFixed(3)}, ${q.lon.toFixed(3)}`],
          [tr('Tsunami-Hinweis', 'Tsunami flag'), q.tsunami ? tr('JA', 'YES') : tr('nein', 'no')],
          // Erste Meldung ist die maßgebliche (Angaben oben stammen von ihr)
          ...(links.length ? [[links.length > 1 ? tr('Quellen', 'Sources') : tr('Quelle', 'Source'), links.map(report).join(' · ')]] : []),
        ],
        // Bei zwei Quellen beide Ereignisseiten verlinken
        ...(links.length > 1 ? {
          links: links.map((l) => ({ title: `${l.source}: M ${deNum(l.mag)} ${l.place ?? ''}`.trim(), url: l.url, sub: l.source === q.source ? tr('maßgeblich', 'authoritative') : tr('Zweitmeldung', 'secondary report') })),
        } : {}),
        link: q.url,
        alert: q.tsunami ? tr('TSUNAMI-HINWEIS', 'TSUNAMI FLAG') : null,
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      const T = clock.now();
      for (const it of items.values()) {
        if (!inTime(it.q, T)) continue;
        yield { layer: 'quakes', id: it.q.id, label: `M${it.q.mag?.toFixed(1)}`, sub: it.q.place ?? '', cls: 'quake', position: it.pos };
      }
    },
    search(q) {
      const u = q.toLowerCase();
      return [...items.values()].filter((it) => (it.q.place ?? '').toLowerCase().includes(u)).slice(0, 5)
        .map((it) => ({ layer: 'quakes', id: it.q.id, label: `M${it.q.mag?.toFixed(1)} ${it.q.place}`, sub: tr('Erdbeben', 'Earthquake') }));
    },
  };
}
