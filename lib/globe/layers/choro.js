// Länderfarben: färbt die Länder nach einer Kennzahl (Militärausgaben, Wirtschaftsdaten, …).
// Grenzen von Natural Earth, Kennzahlen siehe metrics.js. Immer nur eine Kennzahl zugleich.
import { C, api } from '../util.js';
import { METRICS, PALETTES, stepOf, legendOf } from '../metrics.js';
import { tr } from '../../i18n.js';

export function createChoro(viewer) {
  const scene = viewer.scene;
  let prim = null;
  let outline = null;
  let shapes = null; // [{ iso, name, polys }]
  const byIso = new Map();
  let values = {}; // iso → { value, year, series?, extra? }
  const state = { metric: null, loading: false, error: null };
  let ticket = 0;

  async function loadShapes() {
    if (shapes) return shapes;
    shapes = await api('/api/countries');
    for (const s of shapes) {
      // Mitte des größten Teils (für Kamera und Infoleiste)
      let best = null, size = -1;
      for (const poly of s.polys) if (poly[0].length > size) { size = poly[0].length; best = poly[0]; }
      let x = 0, y = 0;
      for (const [lon, lat] of best) { x += lon; y += lat; }
      s.center = [y / best.length, x / best.length];
      byIso.set(s.iso, s);
    }
    return shapes;
  }

  function clear() {
    if (prim) { scene.primitives.remove(prim); prim = null; }
    if (outline) { scene.primitives.remove(outline); outline = null; }
  }

  function draw() {
    clear();
    const m = METRICS[state.metric];
    if (!m || !shapes) return;
    const colors = PALETTES[m.palette];
    const fill = [], lines = [];
    for (const s of shapes) {
      const v = values[s.iso];
      if (v?.value == null) continue;
      const color = C.Color.fromCssColorString(colors[stepOf(m, v.value)]);
      for (const poly of s.polys) {
        const [outer, ...holes] = poly.map((ring) => C.Cartesian3.fromDegreesArray(ring.flat()));
        fill.push(new C.GeometryInstance({
          id: { layer: 'choro', id: s.iso },
          geometry: new C.PolygonGeometry({ polygonHierarchy: new C.PolygonHierarchy(outer, holes.map((h) => new C.PolygonHierarchy(h))) }),
          attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(color.withAlpha(0.6)) },
        }));
        lines.push(new C.GeometryInstance({
          geometry: new C.GroundPolylineGeometry({ positions: outer, width: 1 }),
          attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(C.Color.BLACK.withAlpha(0.45)) },
        }));
      }
    }
    // Keine Werte (Quelle lieferte {} oder keine passenden Länder): ein leeres GroundPrimitive
    // würde in Cesium beim Rendern werfen und den Globus anhalten.
    if (!fill.length) return;
    prim = scene.primitives.add(new C.GroundPrimitive({
      geometryInstances: fill, appearance: new C.PerInstanceColorAppearance({ flat: true, translucent: true }), asynchronous: true,
    }));
    outline = scene.primitives.add(new C.GroundPolylinePrimitive({
      geometryInstances: lines, appearance: new C.PolylineColorAppearance(), asynchronous: true, allowPicking: false,
    }));
  }

  async function setMetric(key) {
    const t = ++ticket;
    state.metric = METRICS[key] ? key : null;
    state.error = null;
    if (!state.metric) { clear(); values = {}; return 'off'; }
    state.loading = true;
    try {
      await loadShapes();
      const v = await METRICS[key].load();
      if (t !== ticket) return state.metric;
      values = v;
      draw();
    } catch (err) {
      if (t === ticket) { state.error = err.message; clear(); }
    } finally {
      if (t === ticket) state.loading = false;
    }
    return state.metric;
  }

  function ranked() {
    return Object.entries(values).filter(([iso, v]) => v.value != null && byIso.has(iso))
      .sort((a, b) => b[1].value - a[1].value);
  }

  return {
    key: 'choro',
    start() {},
    stop() {},
    tick() {},
    get state() { return state; },
    setMetric,
    /** Werte der gezeigten Kennzahl (für eigene Listen im Panel). */
    values: () => values,
    get count() { return state.metric ? Object.keys(values).length : 0; },
    summary() {
      const m = METRICS[state.metric];
      if (!m) return { metric: null };
      const list = ranked();
      const years = list.map(([, v]) => v.year).filter(Boolean);
      return {
        metric: state.metric, name: m.name, short: m.short, source: m.source, loading: state.loading, error: state.error,
        legend: legendOf(m), note: m.note ?? null,
        year: years.length ? Math.max(...years) : null,
        top: list.slice(0, 15).map(([iso, v]) => ({ iso, name: byIso.get(iso).name, value: v.value, text: m.fmt(v.value), year: v.year })),
        count: list.length,
      };
    },
    position(iso) { const s = byIso.get(iso); return s ? C.Cartesian3.fromDegrees(s.center[1], s.center[0], 0) : null; },
    info(iso) {
      const s = byIso.get(iso);
      const m = METRICS[state.metric];
      if (!s || !m) return null;
      const v = values[iso];
      const list = ranked();
      const rank = list.findIndex(([i]) => i === iso) + 1;
      const series = (v?.series ?? []).slice(-6).reverse().map(([y, x]) => [String(y), m.fmt(x)]);
      return {
        kind: tr('LÄNDERWERT', 'COUNTRY VALUE'),
        title: s.name,
        subtitle: m.name,
        rows: [
          [tr('Wert', 'Value'), v?.value != null ? `${m.fmt(v.value)}${v.year ? ` (${v.year})` : ''}` : tr('keine Angabe', 'no data')],
          ...(rank ? [[tr('Rang', 'Rank'), tr(`${rank} von ${list.length}`, `${rank} of ${list.length}`)]] : []),
          ...(v?.extra ?? []),
          ...series,
          [tr('Quelle', 'Source'), m.source],
        ],
        note: m.note ?? null,
        position: C.Cartesian3.fromDegrees(s.center[1], s.center[0], 0),
      };
    },
    *objects() {},
    search() { return []; },
  };
}
