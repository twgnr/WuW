// Kreisflüge: Militärflugzeuge, die auf engem Raum Schleifen fliegen (Tanker, Aufklärer,
// Frühwarnung). Die Erkennung läuft auf dem Server aus den minütlichen Positionen der letzten
// 90 Minuten; hier wird die Bahn in der Farbe der Flugzeugart gezeichnet.
import { C, api } from '../util.js';
import { MIL_CATS, milCategory } from '../miltypes.js';
import { icaoCountry, countryName } from '../icao.js';
import { tr, LOCALE } from '../../i18n.js';

export function createOrbits(viewer) {
  const scene = viewer.scene;
  const lines = scene.primitives.add(new C.PolylineCollection());
  const items = new Map(); // ICAO → Kreisflug
  const state = { on: true, error: null, timer: null, tracked: 0, loaded: false };

  function draw() {
    lines.removeAll();
    if (!state.on) return;
    for (const o of items.values()) {
      const color = C.Color.fromCssColorString(MIL_CATS[o.mcat]?.color ?? '#ff8a3d');
      lines.add({
        positions: o.path.map(([lat, lon]) => C.Cartesian3.fromDegrees(lon, lat, 800)),
        width: 2.5, id: { layer: 'orbits', id: o.id },
        material: C.Material.fromType('PolylineDash', { color: color.withAlpha(0.9), dashLength: 12 }),
      });
    }
  }

  async function poll() {
    if (!state.on) return;
    try {
      const d = await api('/api/military/orbits');
      items.clear();
      for (const o of d.list) {
        const mcat = milCategory(o.type, o.cat);
        const cc = icaoCountry(o.id);
        items.set(o.id, { ...o, mcat, cc, name: o.cs ?? o.reg ?? o.id.toUpperCase() });
      }
      state.tracked = d.tracked;
      state.loaded = true;
      state.error = null;
      draw();
    } catch (err) {
      state.error = err.message;
    }
  }

  return {
    key: 'orbits',
    start() { setTimeout(poll, 5000); state.timer = setInterval(poll, 60_000); },
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible(on) { state.on = on; if (on) poll(); else draw(); },
    get count() { return state.on ? items.size : 0; },
    list: () => [...items.values()].map(({ path, ...o }) => ({ ...o, catName: MIL_CATS[o.mcat]?.name ?? o.mcat, country: o.cc ? countryName(o.cc) : null })),
    position(id) { const o = items.get(id); return o ? C.Cartesian3.fromDegrees(o.lon, o.lat, 0) : null; },
    info(id) {
      const o = items.get(id);
      if (!o) return null;
      return {
        kind: tr('KREISFLUG', 'ORBIT PATTERN'),
        title: o.name,
        subtitle: [o.type, MIL_CATS[o.mcat]?.name, o.cc ? countryName(o.cc) : null].filter(Boolean).join(' · '),
        rows: [
          [tr('Schleifen', 'Loops'), `${o.laps.toLocaleString(LOCALE)} (${o.dir === 'rechts' ? tr('rechtsherum', 'clockwise') : tr('linksherum', 'counterclockwise')})`],
          [tr('Beobachtet', 'Observed'), `${o.minutes} min`],
          [tr('Größe', 'Size'), tr(`bis ${o.radiusKm} km um die Mitte`, `up to ${o.radiusKm} km from center`)],
          [tr('Mitte', 'Center'), `${o.lat.toFixed(2)}, ${o.lon.toFixed(2)}`],
          [tr('Höhe', 'Altitude'), o.alt != null ? `FL${String(Math.round(o.alt / 100)).padStart(3, '0')}` : '–'],
        ],
        note: tr('Aus den minütlichen Positionen der letzten 90 Minuten erkannt. Tanker, Aufklärer und Frühwarnflugzeuge fliegen oft stundenlang dieselbe Bahn. Die Erkennung braucht etwa 20 Minuten Beobachtung.',
          'Detected from per-minute positions over the last 90 minutes. Tankers, reconnaissance and early-warning aircraft often fly the same pattern for hours. Detection needs about 20 minutes of observation.'),
        position: C.Cartesian3.fromDegrees(o.lon, o.lat, 0),
      };
    },
    *objects() {},
    search() { return []; },
  };
}
