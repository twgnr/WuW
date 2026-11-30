// Frontverlauf in der Ukraine nach DeepStateMap: besetzte Gebiete (seit 2022 und seit 2014),
// umkämpfte oder unklare Zonen als Flächen am Boden, dazu die gemeldeten Angriffsrichtungen.
import { C, api, fmtAge } from '../util.js';
import { clashIcon } from '../icons.js';
import { tr, LOCALE } from '../../i18n.js';

export const FRONT_KINDS = {
  occupied: { name: tr('Von Russland besetzt (seit 2022)', 'Occupied by Russia (since 2022)'), color: '#ff3b3b', alpha: 0.28 },
  occupied2014: { name: tr('Von Russland besetzt (seit 2014)', 'Occupied by Russia (since 2014)'), color: '#c2185b', alpha: 0.26 },
  contested: { name: tr('Umkämpft / Lage unklar', 'Contested / situation unclear'), color: '#ffb020', alpha: 0.38 },
};
const ATTACK = '#ff6b6b';

export function createFrontline(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  let fills = null;
  let lines = null;
  const areas = []; // { kind, rings, center }
  const attacks = []; // { pos, lat, lon }
  // frame: Kennung eines Archivstands (null = aktuell), history: alle Stände [Kennung, Zeit]
  const state = { on: true, error: null, t: null, km2: null, timer: null, frame: null, loading: false, history: null };

  function center(ring) {
    let lat = 0, lon = 0;
    for (const [x, y] of ring) { lon += x; lat += y; }
    return [lat / ring.length, lon / ring.length];
  }

  function build(d) {
    if (fills) scene.primitives.remove(fills);
    if (lines) scene.primitives.remove(lines);
    fills = lines = null;
    bbs.removeAll();
    areas.length = 0;
    attacks.length = 0;
    const fillInst = [];
    const lineInst = [];
    (d.areas ?? []).forEach((a, i) => {
      const k = FRONT_KINDS[a.kind];
      if (!k) return;
      const color = C.Color.fromCssColorString(k.color);
      const [outer, ...holes] = a.rings.map((r) => C.Cartesian3.fromDegreesArray(r.flat()));
      fillInst.push(new C.GeometryInstance({
        id: { layer: 'front', id: `a${i}` },
        geometry: new C.PolygonGeometry({ polygonHierarchy: new C.PolygonHierarchy(outer, holes.map((h) => new C.PolygonHierarchy(h))) }),
        attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(color.withAlpha(k.alpha)) },
      }));
      lineInst.push(new C.GeometryInstance({
        geometry: new C.GroundPolylineGeometry({ positions: outer, width: a.kind === 'contested' ? 1.5 : 2.5 }),
        attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(color.withAlpha(0.95)) },
      }));
      areas[i] = { kind: a.kind, center: center(a.rings[0]) };
    });
    // Ein GroundPrimitive ohne Einträge wirft in Cesium beim Rendern und hält den ganzen Globus an
    // (etwa bei einem Archivstand, dessen Flächen sich nicht zuordnen lassen).
    if (fillInst.length) {
      fills = scene.primitives.add(new C.GroundPrimitive({
        geometryInstances: fillInst, appearance: new C.PerInstanceColorAppearance({ flat: true, translucent: true }), asynchronous: true,
      }));
      lines = scene.primitives.add(new C.GroundPolylinePrimitive({
        geometryInstances: lineInst, appearance: new C.PolylineColorAppearance(), asynchronous: true, allowPicking: false,
      }));
    }
    (d.attacks ?? []).forEach(([lon, lat], i) => {
      const pos = C.Cartesian3.fromDegrees(lon, lat, 0);
      attacks.push({ pos, lat, lon });
      bbs.add({
        position: pos, image: clashIcon(ATTACK), scaleByDistance: new C.NearFarScalar(1e5, 1.1, 6e6, 0.45),
        id: { layer: 'front', id: `x${i}` },
      });
    });
    applyVisibility();
  }

  let want = 0; // nur die Antwort auf die letzte Anfrage zeichnen (beim schnellen Abspielen)
  async function poll() {
    const ticket = ++want;
    state.loading = true;
    try {
      const d = await api(state.frame ? `/api/frontline?id=${state.frame}` : '/api/frontline');
      if (ticket !== want) return;
      if (d.t !== state.t || !fills) build(d);
      state.t = d.t;
      state.km2 = d.km2;
      state.error = null;
    } catch (err) {
      if (ticket === want) state.error = err.message;
    } finally {
      if (ticket === want) state.loading = false;
    }
  }

  function applyVisibility() {
    if (fills) fills.show = state.on;
    if (lines) lines.show = state.on;
    for (let i = 0; i < bbs.length; i++) bbs.get(i).want = state.on;
  }

  const stand = () => (state.t ? `${new Date(state.t).toLocaleString(LOCALE, { dateStyle: 'medium', timeStyle: 'short' })} (${fmtAge(Date.now() - state.t)})` : '–');

  return {
    key: 'front',
    cull: [bbs],
    start() { poll(); state.timer = setInterval(poll, 30 * 60_000); },
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible(on) { state.on = on; applyVisibility(); },
    get count() { return state.on ? areas.filter(Boolean).length + attacks.length : 0; },
    summary: () => (state.t ? {
      t: state.t, km2: state.km2, attacks: attacks.length, areas: areas.filter(Boolean).length, on: state.on,
      archive: Boolean(state.frame), loading: state.loading,
    } : null),
    /** Archivstand zeigen (Kennung) oder mit null zum aktuellen Stand zurück. */
    setFrame(id) { state.frame = id || null; return poll(); },
    /** Alle Stände seit April 2022 als [Kennung, Zeit ms]. */
    async history() {
      state.history ??= await api('/api/frontline/history');
      return state.history;
    },
    /** Flächenverlauf (je Monat ein Stand): { total, done, running, points: [[t, besetzt, seit 2014, umkämpft]] } */
    series: () => api('/api/frontline/series'),
    position(id) {
      if (id.startsWith('x')) return attacks[+id.slice(1)]?.pos ?? null;
      const a = areas[+id.slice(1)];
      return a ? C.Cartesian3.fromDegrees(a.center[1], a.center[0], 0) : null;
    },
    info(id) {
      const src = [tr('Quelle', 'Source'), tr('DeepStateMap (ukrainisches OSINT-Projekt)', 'DeepStateMap (Ukrainian OSINT project)')];
      const note = tr('Lagekarte eines ukrainischen OSINT-Projekts, ausgewertet aus Videos, Fotos und Meldungen. Sie hinkt der Lage oft einige Tage hinterher und ist nicht neutral geprüft.',
        'Situation map by a Ukrainian OSINT project, compiled from videos, photos and reports. It often lags the situation by a few days and is not independently verified.');
      if (id.startsWith('x')) {
        const a = attacks[+id.slice(1)];
        if (!a) return null;
        return {
          kind: 'FRONT', title: tr('Angriffsrichtung', 'Attack direction'), subtitle: tr('Gemeldete Stoßrichtung russischer Angriffe', 'Reported thrust of Russian attacks'),
          rows: [['Position', `${a.lat.toFixed(3)}, ${a.lon.toFixed(3)}`], [tr('Stand', 'As of'), stand()], src],
          note, link: 'https://deepstatemap.live/', position: a.pos,
        };
      }
      const a = areas[+id.slice(1)];
      if (!a) return null;
      const k = FRONT_KINDS[a.kind];
      const km = state.km2?.[a.kind];
      return {
        kind: 'FRONT', title: k.name, subtitle: tr('Frontverlauf Ukraine', 'Ukraine front line'),
        rows: [
          ...(km ? [[tr('Fläche dieser Art gesamt', 'Total area of this type'), `${km.toLocaleString(LOCALE)} km²`]] : []),
          [tr('Stand', 'As of'), stand()], src,
        ],
        note, link: 'https://deepstatemap.live/', position: C.Cartesian3.fromDegrees(a.center[1], a.center[0], 0),
      };
    },
    *objects() {
      if (!state.on) return;
      for (let i = 0; i < attacks.length; i++) {
        const b = bbs.get(i);
        if (b?.show) yield { layer: 'front', id: `x${i}`, label: tr('Angriffsrichtung', 'Attack direction'), sub: tr('Frontverlauf', 'Front line'), cls: 'event', position: attacks[i].pos };
      }
    },
    search(q) {
      return /^front|ukrain/i.test(q.trim()) && areas.length
        ? [{ layer: 'front', id: `a${areas.findIndex((a) => a?.kind === 'occupied')}`, label: tr('Frontverlauf Ukraine', 'Ukraine front line'), sub: 'DeepStateMap' }]
        : [];
    },
  };
}
