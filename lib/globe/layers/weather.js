// Wetterpunkt: eine Stecknadel an einer frei gewählten Stelle (Rechtsklick oder Taste W).
// Die Ebene liefert nur Ort und Titel; das Wetter selbst holt die Infoleiste (components/Weather.tsx).
import { C, fmtLat, fmtLon } from '../util.js';
import { pinIcon } from '../icons.js';
import { tr } from '../../i18n.js';

export const PIN_ID = 'pin';

export function createWeatherPin(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const state = { on: true, error: null };
  let pin = null; // { lat, lon, pos, bb }

  function clear() {
    bbs.removeAll();
    pin = null;
  }

  return {
    key: 'wx',
    cull: [bbs],
    start() {},
    stop() { clear(); },
    tick() {},
    get state() { return state; },
    setVisible() {},
    get count() { return 0; },
    /** Nadel setzen und ihre Kennung zurückgeben. */
    place(lat, lon) {
      clear();
      const pos = C.Cartesian3.fromDegrees(lon, lat, 0);
      const bb = bbs.add({
        position: pos, image: pinIcon('#7fd4ff'), verticalOrigin: C.VerticalOrigin.BOTTOM,
        disableDepthTestDistance: Number.POSITIVE_INFINITY, id: { layer: 'wx', id: PIN_ID },
      });
      pin = { lat, lon, pos, bb };
      return PIN_ID;
    },
    /** Wird beim Abwählen aufgerufen: Die Nadel verschwindet mit der Auswahl. */
    deselect() { clear(); },
    position: () => pin?.pos ?? null,
    info() {
      if (!pin) return null;
      return {
        kind: tr('WETTER', 'WEATHER'),
        title: `${fmtLat(pin.lat).replace(/(\.\d\d)\d\d/, '$1')} ${fmtLon(pin.lon).replace(/(\.\d\d)\d\d/, '$1')}`,
        subtitle: tr('Gewählter Punkt', 'Selected point'),
        rows: [],
      };
    },
    *objects() {},
    search() { return []; },
  };
}
