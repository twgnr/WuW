// Laufende Naturereignisse aus NASA EONET: Brände, Stürme (mit Zugbahn), Vulkane, Eis, Fluten.
import { C, api, horizonOccluder } from '../util.js';
import { eventIcon, EVENT_COLORS, EVENT_NAMES } from '../icons.js';
import { tr, LOCALE } from '../../i18n.js';

export function createEvents(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const lines = scene.primitives.add(new C.PolylineCollection());
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const items = new Map();
  const state = { on: true, error: null };
  let lastCull = 0;

  async function poll() {
    try {
      const list = await api('/api/events');
      for (const it of items.values()) {
        bbs.remove(it.bb); labels.remove(it.lb);
        if (it.line) lines.remove(it.line);
      }
      items.clear();
      for (const e of list) {
        const pos = C.Cartesian3.fromDegrees(e.lon, e.lat, 0);
        const col = C.Color.fromCssColorString(EVENT_COLORS[e.cat] ?? EVENT_COLORS.other);
        const it = {
          e, pos,
          bb: bbs.add({
            position: pos, image: eventIcon(e.cat), scale: 0.6,
            scaleByDistance: new C.NearFarScalar(1e5, 1.1, 2e7, 0.55), id: { layer: 'events', id: e.id },
          }),
          lb: labels.add({
            position: pos, text: e.title.length > 42 ? `${e.title.slice(0, 40)}…` : e.title,
            font: '11px "Cascadia Mono", Consolas, monospace', fillColor: col, outlineColor: C.Color.BLACK, outlineWidth: 3,
            style: C.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new C.Cartesian2(14, 0), horizontalOrigin: C.HorizontalOrigin.LEFT,
            distanceDisplayCondition: new C.DistanceDisplayCondition(0, 1.5e6), id: { layer: 'events', id: e.id },
          }),
          line: null,
        };
        if (e.track?.length > 1) {
          it.line = lines.add({
            positions: e.track.map(([lon, lat]) => C.Cartesian3.fromDegrees(lon, lat, 2000)),
            width: 2, material: C.Material.fromType('PolylineDash', { color: col.withAlpha(0.8), dashLength: 10 }),
          });
        }
        items.set(e.id, it);
      }
      applyVisibility();
      state.error = null;
    } catch (err) {
      state.error = err.message;
    }
  }

  function applyVisibility() {
    const horizon = horizonOccluder(viewer);
    for (const it of items.values()) {
      const show = state.on && horizon.isPointVisible(it.pos);
      if (it.bb.show !== show) it.bb.show = it.lb.show = show;
      if (it.line) it.line.show = state.on;
    }
  }

  return {
    key: 'events',
    start() { poll(); state.timer = setInterval(poll, 15 * 60_000); },
    stop() { clearInterval(state.timer); },
    tick(now, moving) {
      if (!moving && now - lastCull < 250) return;
      lastCull = now;
      applyVisibility();
    },
    get state() { return state; },
    setVisible(on) { state.on = on; applyVisibility(); },
    get count() { return state.on ? items.size : 0; },
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const e = it.e;
      return {
        kind: (EVENT_NAMES[e.cat] ?? e.catTitle).toUpperCase(),
        title: e.title,
        subtitle: `NASA EONET · ${e.catTitle}`,
        rows: [
          [tr('Letzte Meldung', 'Last report'), e.date ? new Date(e.date).toLocaleString(LOCALE) : '–'],
          ['Position', `${e.lat.toFixed(3)}, ${e.lon.toFixed(3)}`],
          [tr('Bahnpunkte', 'Track points'), e.track?.length > 1 ? String(e.track.length) : '–'],
        ],
        link: e.link,
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const it of items.values()) yield { layer: 'events', id: it.e.id, label: it.e.title, sub: EVENT_NAMES[it.e.cat] ?? '', cls: 'event', position: it.pos };
    },
    search(q) {
      const u = q.toLowerCase();
      return [...items.values()].filter((it) => it.e.title.toLowerCase().includes(u)).slice(0, 5)
        .map((it) => ({ layer: 'events', id: it.e.id, label: it.e.title, sub: EVENT_NAMES[it.e.cat] ?? tr('Ereignis', 'Event') }));
    },
  };
}
