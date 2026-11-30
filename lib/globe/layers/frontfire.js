// Wärmesignaturen nahe der Front (NASA FIRMS, VIIRS, sieben Tage): höchstens 20 km vom Rand der
// besetzten oder umkämpften Gebiete. Häufig Beschuss und brennende Stellungen, aber auch Feldbrände.
// Frische Signaturen leuchten hell, ältere werden dunkler.
import { C, api, fmtAge } from '../util.js';
import { tr, LOCALE } from '../../i18n.js';

export function createFrontFire(viewer) {
  const scene = viewer.scene;
  const points = scene.primitives.add(new C.PointPrimitiveCollection());
  let rows = [];
  let days = [];
  const state = { on: true, error: null, timer: null, t: null, loaded: false };

  function color(ageH) {
    if (ageH < 24) return C.Color.fromCssColorString('#fff15c');
    if (ageH < 72) return C.Color.fromCssColorString('#ff9f1c');
    return C.Color.fromCssColorString('#c2410c').withAlpha(0.75);
  }

  async function poll() {
    try {
      const d = await api('/api/frontfires');
      rows = d.points;
      days = d.days;
      state.t = d.t;
      points.removeAll();
      const now = Date.now();
      rows.forEach(([lat, lon, frp, time], i) => {
        const pt = points.add({
          position: C.Cartesian3.fromDegrees(lon, lat, 0),
          color: color((now - Date.parse(time)) / 3600_000),
          pixelSize: Math.min(11, 5 + Math.sqrt(frp) / 2), outlineColor: C.Color.BLACK.withAlpha(0.8), outlineWidth: 1.2,
          scaleByDistance: new C.NearFarScalar(1e5, 1.5, 6e6, 0.6), id: { layer: 'frontfire', id: String(i) },
        });
        pt.want = state.on;
      });
      state.loaded = true;
      state.error = null;
    } catch (err) {
      state.error = err.message;
    }
  }

  const row = (id) => rows[+id] ?? null;

  return {
    key: 'frontfire',
    cull: [points],
    start() { poll(); state.timer = setInterval(poll, 30 * 60_000); },
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible(on) { state.on = on; for (let i = 0; i < points.length; i++) points.get(i).want = on; },
    get count() { return state.on ? rows.length : 0; },
    /** Je Tag der letzten Woche: [Datum, Zahl] (fehlende Tage mit 0). */
    summary() {
      const out = [];
      const by = new Map(days);
      for (let k = 6; k >= 0; k--) {
        const d = new Date(Date.now() - k * 86400_000).toISOString().slice(0, 10);
        out.push([d, by.get(d) ?? 0]);
      }
      return { on: state.on, loaded: state.loaded, error: state.error, total: rows.length, days: out, last24: rows.filter((r) => Date.now() - Date.parse(r[3]) < 86400_000).length };
    },
    position(id) { const r = row(id); return r ? C.Cartesian3.fromDegrees(r[1], r[0], 0) : null; },
    info(id) {
      const r = row(id);
      if (!r) return null;
      const [lat, lon, frp, time, sat, km, dn] = r;
      const t = Date.parse(time);
      return {
        kind: tr('BRAND AN DER FRONT', 'FIRE AT THE FRONT'),
        title: tr(`Wärmesignatur ${lat.toFixed(3)}, ${lon.toFixed(3)}`, `Heat signature ${lat.toFixed(3)}, ${lon.toFixed(3)}`),
        subtitle: tr(`${km.toLocaleString(LOCALE)} km vom Rand der besetzten/umkämpften Gebiete`, `${km.toLocaleString(LOCALE)} km from the edge of the occupied/contested areas`),
        rows: [
          [tr('Erfasst', 'Detected'), `${new Date(t).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' })} (${fmtAge(Date.now() - t)}, ${dn === 'N' ? tr('Nacht', 'night') : tr('Tag', 'day')})`],
          [tr('Strahlungsleistung', 'Radiative power'), `${frp.toLocaleString(LOCALE)} MW`],
          [tr('Satellit', 'Satellite'), `${sat} (VIIRS)`],
        ],
        note: tr('NASA FIRMS erkennt Wärmequellen aus dem All. Nahe der Front sind das oft Beschuss oder brennende Stellungen, aber auch Feld- und Waldbrände. Wolken verdecken die Sicht – im Winter sind es deshalb wenige.',
          'NASA FIRMS detects heat sources from space. Near the front these are often shelling or burning positions, but also field and forest fires. Clouds block the view – so there are few in winter.'),
        link: `https://firms.modaps.eosdis.nasa.gov/map/#d:7days;@${lon.toFixed(2)},${lat.toFixed(2)},10z`,
        position: C.Cartesian3.fromDegrees(lon, lat, 0),
      };
    },
    *objects() {},
    search() { return []; },
  };
}
