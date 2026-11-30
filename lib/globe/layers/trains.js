// Live-Züge in Finnland (Digitraffic, ohne Schlüssel). Der Server liefert alle 15 s die GPS-Positionen
// mit Zugdaten; dazwischen wird mit Geschwindigkeit und Fahrtrichtung weitergerechnet.
import { C, RAD, api, deadReckon, fmtAge } from '../util.js';
import { named } from '../icons.js';
import { tr, LOCALE } from '../../i18n.js';

export const TRAIN_COLORS = { long: '#ff6ec7', commuter: '#66d9e8', cargo: '#ffa94d', other: '#ced4da' };
const CAT_NAMES = { long: tr('Fernverkehr', 'Long-distance'), commuter: tr('Nahverkehr', 'Commuter'), cargo: tr('Güterzug', 'Freight train'), other: tr('Sonderfahrt', 'Special service') };
// Digitraffic-Zugarten (Auswahl, /api/v1/metadata/train-types) – sonst gilt nur die Kategorie
const TYPE_NAMES = {
  IC: 'InterCity', IC2: tr('InterCity, Doppelstock', 'InterCity, double-decker'), S: 'Pendolino', P: tr('Schnellzug', 'Express train'), PYO: tr('Nachtzug', 'Night train'), AE: 'Allegro',
  H: tr('Regionalzug', 'Regional train'), HDM: tr('Regionalzug, Diesel', 'Regional train, diesel'), HSM: tr('Regionalzug, elektrisch', 'Regional train, electric'), HL: tr('Vorortzug', 'Commuter train'), MUS: tr('Museumszug', 'Heritage train'),
  T: tr('Güterzug', 'Freight train'), TYO: tr('Bauzug', 'Engineering train'), VET: tr('Lokfahrt', 'Light engine'),
};
const OTHER_CAT = { Locomotive: tr('Lokfahrt', 'Light engine'), Shunting: tr('Rangierfahrt', 'Shunting'), 'On-track machines': tr('Gleisbaumaschine', 'Track machine'), 'Test drive': tr('Testfahrt', 'Test run') };
const REFRESH_MS = 15_000;
const MAX_EXTRAPOLATE_S = 60; // länger nicht geradeaus weiterrechnen – Gleise sind krumm
const BLEND_MS = 3000; // so lange wird ein Sprung nach neuer Meldung weich ausgeglichen

const icons = new Map();
function canvas(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'));
  return c;
}
// Zug von oben, Spitze in Fahrtrichtung (nach oben). Ohne bekannte Richtung: abgerundetes Rechteck.
function trainIcon(color, directed) {
  const key = `train:${directed ? 'dir' : 'still'}:${color}`;
  if (!icons.has(key)) {
    icons.set(key, named(canvas(32, (g) => {
      g.translate(16, 16);
      g.beginPath();
      if (directed) {
        g.moveTo(0, -14); g.quadraticCurveTo(6, -11, 6, -5); g.lineTo(6, 13); g.lineTo(-6, 13); g.lineTo(-6, -5); g.quadraticCurveTo(-6, -11, 0, -14);
      } else {
        g.roundRect(-6, -9, 12, 18, 4);
      }
      g.closePath();
      g.shadowColor = color; g.shadowBlur = 4;
      g.fillStyle = color; g.fill();
      g.shadowBlur = 0;
      g.lineWidth = 1; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.stroke();
      // Frontscheibe bzw. Wagenteilung
      g.fillStyle = 'rgba(0,0,0,0.55)';
      if (directed) g.fillRect(-3.5, -6, 7, 3);
      g.fillRect(-6, 4, 12, 1.2);
    }), key));
  }
  return icons.get(key);
}

const hhmm = (t) => new Date(t).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
function delayText(d) {
  if (d == null) return '–';
  if (d === 0) return tr('pünktlich', 'on time');
  return d > 0 ? `+${d} min` : tr(`${d} min (zu früh)`, `${d} min (early)`);
}
function trainLabel(z) {
  if (z.cat === 'commuter' && z.line) return `${z.line} ${z.nr}`;
  return z.type ? `${z.type} ${z.nr}` : tr(`Zug ${z.nr}`, `Train ${z.nr}`);
}
function kindName(z) {
  const base = z.cat === 'other' ? OTHER_CAT[z.catName] ?? CAT_NAMES.other : CAT_NAMES[z.cat] ?? CAT_NAMES.other;
  const tn = TYPE_NAMES[z.type];
  return tn && tn !== base ? `${base} (${tn})` : base;
}

export function createTrains(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const items = new Map(); // id -> { z, bb, lb, off, offT }
  const state = { on: true, error: null, suspended: false, updated: null };
  const scratch = new C.Cartesian3();
  const near = new C.DistanceDisplayCondition(0, 250_000);

  // Hochgerechnete Lage nach Meldung (ohne Ausgleich)
  function predict(z, now = Date.now()) {
    if (!(z.speed > 3) || z.hdg == null || !z.t) return [z.lat, z.lon];
    const s = Math.min(MAX_EXTRAPOLATE_S, Math.max(0, (now - z.t) / 1000));
    return deadReckon(z.lat, z.lon, z.hdg, z.speed / 3.6, s);
  }
  // Gezeigte Lage: Hochrechnung plus abklingender Versatz zur vorherigen Anzeige
  function geo(it, now = Date.now()) {
    const [lat, lon] = predict(it.z, now);
    if (!it.off) return [lat, lon];
    const k = 1 - (now - it.offT) / BLEND_MS;
    if (k <= 0) { it.off = null; return [lat, lon]; }
    return [lat + it.off[0] * k, lon + it.off[1] * k];
  }

  function applyVisibility() {
    const want = state.on && !state.suspended;
    for (const it of items.values()) it.bb.want = it.lb.want = want;
  }

  async function poll() {
    if (!state.on) return;
    try {
      const list = await api('/api/trains');
      if (!state.on) return; // während des Abrufs ausgeschaltet
      const now = Date.now();
      const seen = new Set();
      for (const z of list) {
        seen.add(z.id);
        const color = TRAIN_COLORS[z.cat] ?? TRAIN_COLORS.other;
        const image = trainIcon(color, z.hdg != null && z.speed > 3);
        let it = items.get(z.id);
        if (!it) {
          const pos = C.Cartesian3.fromDegrees(z.lon, z.lat, 0);
          it = {
            z,
            bb: bbs.add({ position: pos, image, alignedAxis: C.Cartesian3.UNIT_Z, scaleByDistance: new C.NearFarScalar(2e4, 0.9, 3e6, 0.35), id: { layer: 'trains', id: z.id } }),
            lb: labels.add({
              position: pos, text: trainLabel(z), font: 'bold 11px "Cascadia Mono", Consolas, monospace',
              fillColor: C.Color.fromCssColorString(color), outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
              pixelOffset: new C.Cartesian2(14, 0), horizontalOrigin: C.HorizontalOrigin.LEFT, distanceDisplayCondition: near,
              id: { layer: 'trains', id: z.id },
            }),
          };
          items.set(z.id, it);
        } else {
          // Sprung zwischen alter Anzeige und neuer Hochrechnung weich ausgleichen (große Sprünge nicht)
          const [oLat, oLon] = geo(it, now);
          const [nLat, nLon] = predict(z, now);
          const dLat = oLat - nLat, dLon = oLon - nLon;
          it.off = Math.abs(dLat) < 0.02 && Math.abs(dLon) < 0.04 ? [dLat, dLon] : null;
          it.offT = now;
          it.z = z;
          it.bb.image = image;
          it.lb.text = trainLabel(z);
          it.lb.fillColor = C.Color.fromCssColorString(color);
        }
        it.bb.rotation = -((z.hdg ?? 0) * RAD);
      }
      for (const [id, it] of items) if (!seen.has(id)) { bbs.remove(it.bb); labels.remove(it.lb); items.delete(id); }
      applyVisibility();
      bbs.wbDirty = labels.wbDirty = true;
      state.updated = now;
      state.error = null;
    } catch (err) {
      state.error = err.message;
    }
  }

  function clear() { bbs.removeAll(); labels.removeAll(); items.clear(); }

  let last = 0;
  function tick(now) {
    if (!state.on || state.suspended || now - last < 200) return;
    last = now;
    const t = Date.now();
    for (const it of items.values()) {
      const [lat, lon] = geo(it, t);
      const p = C.Cartesian3.fromDegrees(lon, lat, 0, undefined, scratch);
      it.bb.position = p; // Billboard und Label kopieren die Lage
      it.lb.position = p;
    }
  }

  const byCat = () => {
    const out = { long: 0, commuter: 0, cargo: 0, other: 0 };
    for (const it of items.values()) out[it.z.cat in out ? it.z.cat : 'other']++;
    return out;
  };

  return {
    key: 'trains',
    cull: [bbs, labels],
    start() { poll(); state.timer = setInterval(poll, REFRESH_MS); },
    stop() { clearInterval(state.timer); },
    tick,
    get state() { return state; },
    setVisible(on) { state.on = on; if (!on) clear(); else poll(); },
    /** Zeitreise: Züge werden nicht aufgezeichnet – solange ausblenden. */
    suspend(on) { state.suspended = on; applyVisibility(); },
    get count() { return state.on ? items.size : 0; },
    list: () => [...items.values()].map((it) => it.z),
    /** Kurzüberblick: Züge je Art, verspätete (ab 5 min), mittlere Verspätung der Fahrgastzüge. */
    summary() {
      const pax = [...items.values()].map((it) => it.z).filter((z) => (z.cat === 'long' || z.cat === 'commuter') && z.delay != null);
      return {
        total: items.size,
        byCat: byCat(),
        delayed: pax.filter((z) => z.delay >= 5).length,
        avgDelay: pax.length ? pax.reduce((s, z) => s + Math.max(0, z.delay), 0) / pax.length : null,
        updated: state.updated,
      };
    },
    position(id) {
      const it = items.get(id);
      if (!it) return null;
      const [lat, lon] = geo(it);
      return C.Cartesian3.fromDegrees(lon, lat, 0);
    },
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const z = it.z;
      const [lat, lon] = geo(it);
      const route = z.from && z.to ? `${z.from.name} → ${z.to.name}` : null;
      const next = z.next
        ? `${z.next.name}, ${z.next.arrival ? tr('an', 'arr.') : tr('ab', 'dep.')} ${hhmm(z.next.est ?? z.next.sched)}${z.next.est && z.next.sched && Math.abs(z.next.est - z.next.sched) >= 60_000 ? tr(` (Plan ${hhmm(z.next.sched)})`, ` (scheduled ${hhmm(z.next.sched)})`) : ''}`
        : '–';
      return {
        kind: tr('ZUG', 'TRAIN'),
        title: trainLabel(z),
        subtitle: `${kindName(z)}${route ? ` · ${route}` : ''}`,
        alert: z.cancelled ? tr('ZUG FÄLLT AUS', 'TRAIN CANCELLED') : z.delay >= 20 ? tr(`VERSPÄTUNG +${z.delay} MIN`, `DELAY +${z.delay} MIN`) : null,
        rows: [
          [tr('Zugnummer', 'Train number'), `${z.nr}${z.line ? tr(` (Linie ${z.line})`, ` (line ${z.line})`) : ''}`],
          [tr('Art', 'Type'), kindName(z)],
          [tr('Betreiber', 'Operator'), z.op ?? '–'],
          [tr('Strecke', 'Route'), route ? `${route}${z.dep && z.arr ? ` (${hhmm(z.dep)}–${hhmm(z.arr)})` : ''}` : '–'],
          [tr('Verspätung', 'Delay'), delayText(z.delay)],
          [tr('Geschwindigkeit', 'Speed'), z.speed != null ? `${z.speed} km/h` : '–'],
          [tr('Fahrtrichtung', 'Heading'), z.hdg != null ? `${Math.round(z.hdg)}°` : '–'],
          [tr('Nächster Halt', 'Next stop'), next],
          [tr('Halte bis Ziel', 'Stops to destination'), z.stopsLeft != null ? String(z.stopsLeft) : '–'],
          ['Position', `${lat.toFixed(4)}, ${lon.toFixed(4)}`],
          [tr('Letzte Meldung', 'Last report'), z.t ? fmtAge(Date.now() - z.t) : '–'],
        ],
        note: tr('Position per GPS aus dem Zug, zwischen den Meldungen hochgerechnet. Daten: Fintraffic / digitraffic.fi (CC BY 4.0).', 'Position from the train’s GPS, extrapolated between reports. Data: Fintraffic / digitraffic.fi (CC BY 4.0).'),
        position: C.Cartesian3.fromDegrees(lon, lat, 0),
      };
    },
    *objects() {
      if (!state.on || state.suspended) return;
      for (const it of items.values()) yield { layer: 'trains', id: it.z.id, label: trainLabel(it.z), sub: kindName(it.z), cls: 'train', position: it.bb.position };
    },
    search(q) {
      const u = q.trim().toUpperCase();
      if (!u) return [];
      const out = [];
      for (const it of items.values()) {
        const z = it.z;
        const hay = [trainLabel(z), String(z.nr), z.from?.name, z.to?.name, z.line ? `${z.line}-JUNA` : null].filter(Boolean).map((s) => s.toUpperCase());
        if (String(z.nr) === u || hay.some((s) => s.includes(u))) {
          out.push({ layer: 'trains', id: z.id, label: trainLabel(z), sub: `${tr('Zug', 'Train')} · ${z.from?.name ?? '?'} → ${z.to?.name ?? '?'}` });
          if (out.length >= 8) break;
        }
      }
      return out;
    },
  };
}
