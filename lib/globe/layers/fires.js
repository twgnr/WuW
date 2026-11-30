// Aktive Brandherde der letzten 24 Stunden (NASA FIRMS, MODIS). Größe und Farbe nach Strahlungsleistung.
import { C, api, fmtAge, clock } from '../util.js';
import { tr, LOCALE } from '../../i18n.js';

export function createFires(viewer) {
  const scene = viewer.scene;
  const points = scene.primitives.add(new C.PointPrimitiveCollection());
  points.wbStatic = true; // feste Orte: Horizontprüfung nur bei Kamerabewegung oder nach wbDirty (util.js)
  let rows = [];
  let times = []; // Erfassungszeit je Brand (ms) für die Zeitreise
  let replay = false;
  let lastApply = 0;
  const state = { on: true, error: null };

  // In der Zeitreise nur Brände, die zum gezeigten Zeitpunkt schon erfasst waren.
  function applyVisibility() {
    const T = clock.now();
    for (let i = 0; i < points.length; i++) points.get(i).want = state.on && (!replay || times[i] <= T);
    points.wbDirty = true;
  }

  function color(frp) {
    if (frp > 200) return C.Color.fromCssColorString('#fff3b0');
    if (frp > 50) return C.Color.fromCssColorString('#ffb020');
    return C.Color.fromCssColorString('#ff5a1f');
  }

  async function poll() {
    try {
      rows = await api('/api/fires');
      times = rows.map((r) => Date.parse(r[4]));
      points.removeAll();
      rows.forEach(([lat, lon, frp], i) => {
        points.add({
          position: C.Cartesian3.fromDegrees(lon, lat, 0),
          color: color(frp).withAlpha(0.85),
          pixelSize: Math.min(9, 3 + Math.sqrt(frp) / 3),
          scaleByDistance: new C.NearFarScalar(2e5, 1.6, 1.5e7, 0.7),
          show: false, // gezeigt wird erst nach der Horizontprüfung (engine.js)
          id: { layer: 'fires', id: i },
        });
      });
      applyVisibility();
      state.error = null;
    } catch (err) {
      state.error = err.message;
    }
  }

  const row = (id) => rows[id] ?? null;

  return {
    key: 'fires',
    start() { poll(); state.timer = setInterval(poll, 30 * 60_000); },
    stop() { clearInterval(state.timer); },
    tick(now) {
      if (replay && now - lastApply > 1000) { lastApply = now; applyVisibility(); }
    },
    get state() { return state; },
    setVisible(on) { state.on = on; applyVisibility(); },
    setReplay(on) { replay = on; applyVisibility(); },
    /** Stärkster Brand (Strahlungsleistung) – für die Tour. */
    strongest() {
      let best = -1;
      rows.forEach((r, i) => { if (best < 0 || r[2] > rows[best][2]) best = i; });
      return best < 0 ? null : { id: best, frp: rows[best][2] };
    },
    cull: [points],
    get count() { return state.on ? rows.length : 0; },
    position(id) { const r = row(id); return r ? C.Cartesian3.fromDegrees(r[1], r[0], 0) : null; },
    info(id) {
      const r = row(id);
      if (!r) return null;
      const [lat, lon, frp, conf, time, sat, dn] = r;
      const t = Date.parse(time);
      return {
        kind: tr('BRANDHERD', 'FIRE HOTSPOT'),
        title: `${tr('Brand', 'Fire')} ${lat.toFixed(2)}, ${lon.toFixed(2)}`,
        subtitle: tr('NASA FIRMS · MODIS-Wärmeanomalie', 'NASA FIRMS · MODIS thermal anomaly'),
        rows: [
          [tr('Strahlungsleistung', 'Radiative power'), `${frp.toLocaleString(LOCALE)} MW`],
          [tr('Sicherheit', 'Confidence'), `${conf} %`],
          [tr('Erfasst', 'Detected'), Number.isFinite(t) ? `${fmtAge(Date.now() - t)} (${dn === 'N' ? tr('Nacht', 'night') : tr('Tag', 'day')})` : '–'],
          [tr('Satellit', 'Satellite'), sat === 'T' ? 'Terra' : sat === 'A' ? 'Aqua' : sat],
          ['Position', `${lat.toFixed(4)}, ${lon.toFixed(4)}`],
        ],
        link: `https://firms.modaps.eosdis.nasa.gov/map/#d:24hrs;@${lon.toFixed(2)},${lat.toFixed(2)},9z`,
        position: C.Cartesian3.fromDegrees(lon, lat, 0),
      };
    },
    // Zu viele für Zielerfassung und Kontaktliste – dort bleiben Brände außen vor.
    *objects() {},
    search() { return []; },
  };
}
