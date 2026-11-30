// Luftalarm in der Ukraine: Oblaste mit aktivem Alarm rot, ohne Alarm nur als dünne Grenze.
// Gebiete mit Daueralarm seit Monaten (besetzt, dort gibt niemand Entwarnung) violett gestrichelt.
import { C, api, fmtAge } from '../util.js';
import { tr, LOCALE } from '../../i18n.js';

// Magenta, damit sich der Alarm von den roten Frontflächen abhebt
export const ALERT_COLORS = { active: '#ff3fd5', permanent: '#9b7bff', calm: '#7cffb2' };

export function createAirAlert(viewer) {
  const scene = viewer.scene;
  let fills = null;
  let lines = null;
  let regions = [];
  let key = '';
  const state = { on: true, error: null, timer: null, t: null, loaded: false };

  function draw() {
    if (fills) { scene.primitives.remove(fills); fills = null; }
    if (lines) { scene.primitives.remove(lines); lines = null; }
    if (!state.on || !regions.length) return;
    const fi = [], li = [];
    regions.forEach((r, i) => {
      const kind = r.alert ? (r.permanent ? 'permanent' : 'active') : 'calm';
      const color = C.Color.fromCssColorString(ALERT_COLORS[kind]);
      for (const poly of r.polys) {
        const [outer, ...holes] = poly.map((ring) => C.Cartesian3.fromDegreesArray(ring.flat()));
        if (kind === 'active') {
          fi.push(new C.GeometryInstance({
            id: { layer: 'airalert', id: String(i) },
            geometry: new C.PolygonGeometry({ polygonHierarchy: new C.PolygonHierarchy(outer, holes.map((h) => new C.PolygonHierarchy(h))) }),
            attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(color.withAlpha(0.22)) },
          }));
        }
        li.push(new C.GeometryInstance({
          geometry: new C.GroundPolylineGeometry({ positions: outer, width: kind === 'active' ? 2.5 : 1 }),
          attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(color.withAlpha(kind === 'calm' ? 0.35 : 0.9)) },
        }));
      }
    });
    if (fi.length) {
      fills = scene.primitives.add(new C.GroundPrimitive({
        geometryInstances: fi, appearance: new C.PerInstanceColorAppearance({ flat: true, translucent: true }), asynchronous: true,
      }));
    }
    lines = scene.primitives.add(new C.GroundPolylinePrimitive({
      geometryInstances: li, appearance: new C.PolylineColorAppearance(), asynchronous: true, allowPicking: false,
    }));
  }

  async function poll() {
    if (!state.on) return;
    try {
      const d = await api('/api/airalerts');
      regions = d.regions;
      state.t = d.t;
      state.loaded = true;
      state.error = null;
      // Nur neu zeichnen, wenn sich ein Alarm geändert hat
      const k = regions.map((r) => `${r.alert ? 1 : 0}${r.permanent ? 1 : 0}`).join('');
      if (k !== key || !lines) { key = k; draw(); }
    } catch (err) {
      state.error = err.message;
    }
  }

  const center = (r) => {
    const ring = r.polys[0]?.[0] ?? [[31, 49]];
    let x = 0, y = 0;
    for (const [lon, lat] of ring) { x += lon; y += lat; }
    return [y / ring.length, x / ring.length];
  };

  return {
    key: 'airalert',
    start() { poll(); state.timer = setInterval(poll, 30_000); },
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible(on) { state.on = on; if (on) { key = ''; poll(); } else draw(); },
    get count() { return state.on ? regions.filter((r) => r.alert && !r.permanent).length : 0; },
    summary: () => ({
      on: state.on, loaded: state.loaded, error: state.error, t: state.t,
      active: regions.map((r, i) => ({ id: String(i), name: r.name, since: r.since })).filter((r, i) => regions[i].alert && !regions[i].permanent)
        .sort((a, b) => (b.since ?? 0) - (a.since ?? 0)),
      permanent: regions.filter((r) => r.permanent).map((r) => r.name),
      total: regions.length,
    }),
    /** Für Alarme: Oblaste mit aktivem Alarm (ohne Daueralarm). */
    activeIds: () => regions.map((r, i) => (r.alert && !r.permanent ? { id: String(i), name: r.name, since: r.since } : null)).filter(Boolean),
    position(id) { const r = regions[+id]; if (!r) return null; const [lat, lon] = center(r); return C.Cartesian3.fromDegrees(lon, lat, 0); },
    info(id) {
      const r = regions[+id];
      if (!r) return null;
      const [lat, lon] = center(r);
      return {
        kind: tr('LUFTALARM', 'AIR RAID ALERT'),
        title: r.name,
        subtitle: r.alert ? (r.permanent ? tr('Daueralarm (besetztes Gebiet)', 'Permanent alert (occupied area)') : tr('Luftalarm aktiv', 'Air raid alert active')) : tr('kein Alarm', 'no alert'),
        rows: [
          [r.alert ? tr('Alarm seit', 'Alert since') : tr('Entwarnung seit', 'All clear since'), r.since ? `${new Date(r.since).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' })} (${fmtAge(Date.now() - r.since)})` : '–'],
          [tr('Stand', 'As of'), state.t ? fmtAge(Date.now() - state.t) : '–'],
        ],
        note: tr('Offizielle Luftalarme der ukrainischen Behörden je Oblast, über ubilling.net.ua. Gebiete, in denen seit Monaten Alarm gilt, sind besetzt – dort gibt niemand Entwarnung.',
          'Official air raid alerts from the Ukrainian authorities per oblast, via ubilling.net.ua. Areas under alert for months are occupied – nobody there gives the all clear.'),
        link: 'https://alerts.in.ua/',
        position: C.Cartesian3.fromDegrees(lon, lat, 0),
      };
    },
    *objects() {},
    search(q) {
      const u = q.trim().toLowerCase();
      if (u.length < 4) return [];
      return regions.map((r, i) => ({ r, i })).filter(({ r }) => r.name.toLowerCase().startsWith(u)).slice(0, 2)
        .map(({ r, i }) => ({ layer: 'airalert', id: String(i), label: r.name, sub: r.alert ? tr('Luftalarm: aktiv', 'Air raid alert: active') : tr('Luftalarm: keiner', 'Air raid alert: none') }));
    },
  };
}
