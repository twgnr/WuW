// Messwerkzeug: Klicks setzen Punkte, dazwischen Großkreisstrecken mit Länge und Kurs.
// Rechtsklick nimmt den letzten Punkt zurück. Taste M oder Esc beendet.
import { C, RAD, distBearing, fmtDist, greatCircle } from './util.js';
import { tr } from '../i18n.js';

const COLOR = '#ff9f1c';

export function createMeasure(viewer, ui) {
  const scene = viewer.scene;
  const camera = viewer.camera;
  const pts = scene.primitives.add(new C.PointPrimitiveCollection());
  const lines = scene.primitives.add(new C.PolylineCollection());
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const color = C.Color.fromCssColorString(COLOR);
  let active = false;
  let points = []; // [lat, lon]

  function pick(pos) {
    const ray = camera.getPickRay(pos);
    const p = (ray && scene.globe.show && scene.globe.pick(ray, scene)) || camera.pickEllipsoid(pos, scene.globe.ellipsoid);
    if (!p) return null;
    const c = C.Cartographic.fromCartesian(p);
    return [c.latitude / RAD, c.longitude / RAD];
  }

  function redraw() {
    pts.removeAll(); lines.removeAll(); labels.removeAll();
    let total = 0;
    const segments = [];
    points.forEach(([lat, lon], i) => {
      const pos = C.Cartesian3.fromDegrees(lon, lat, 0);
      pts.add({ position: pos, color, pixelSize: 9, outlineColor: C.Color.BLACK, outlineWidth: 2, disableDepthTestDistance: Number.POSITIVE_INFINITY });
      if (i > 0) {
        const [la0, lo0] = points[i - 1];
        const { dist, brg } = distBearing(la0, lo0, lat, lon);
        total += dist;
        segments.push({ dist, brg });
        lines.add({ positions: greatCircle(la0, lo0, lat, lon, 300, 0.25), width: 3, material: C.Material.fromType('Color', { color }) });
      }
      labels.add({
        position: pos, text: i === 0 ? 'START' : fmtDist(total), font: 'bold 12px "Cascadia Mono", Consolas, monospace',
        fillColor: color, outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new C.Cartesian2(10, -12), horizontalOrigin: C.HorizontalOrigin.LEFT, disableDepthTestDistance: Number.POSITIVE_INFINITY,
      });
    });
    ui.onMeasure(active ? { active, total, segments, points: points.length } : null);
  }

  return {
    // Punkte liegen auf der Erdoberfläche; hinter dem Horizont blendet sie engine.js aus.
    cull: [pts, labels],
    get active() { return active; },
    toggle() { if (active) this.stop(); else this.start(); },
    start() { active = true; points = []; redraw(); ui.toast(tr('Messen: Punkte per Klick setzen, Rechtsklick nimmt den letzten zurück, M beendet.', 'Measure: click to set points, right-click removes the last one, M ends.'), 4500); },
    stop() { active = false; points = []; redraw(); },
    clear() { points = []; redraw(); },
    /** Vom Tracker: Klick abfangen, solange gemessen wird. */
    click(pos) {
      if (!active) return false;
      const p = pick(pos);
      if (p) { points.push(p); redraw(); }
      return true;
    },
    rightClick() {
      if (!active) return false;
      points.pop();
      redraw();
      return true;
    },
  };
}
