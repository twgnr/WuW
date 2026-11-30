// Meerengen und Kanäle (IMF PortWatch): Punkt je Engpass, Größe nach täglichen Durchfahrten,
// Farbe nach Veränderung gegenüber derselben Woche im Vorjahr (rot: weniger, grün: mehr).
import { C, api } from '../util.js';
import { tr, LOCALE } from '../../i18n.js';

export function changeColor(change) {
  if (change == null) return '#adb5bd';
  if (change <= -30) return '#ff3b3b';
  if (change <= -10) return '#ff922b';
  if (change < 10) return '#ffd43b';
  return '#3ddc84';
}

export function createChokepoints(viewer) {
  const scene = viewer.scene;
  const points = scene.primitives.add(new C.PointPrimitiveCollection());
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  let list = [];
  const byId = new Map();
  const state = { on: false, error: null, loaded: false, loading: false, timer: null };

  function draw() {
    points.removeAll(); labels.removeAll(); byId.clear();
    for (const c of list) {
      const pos = C.Cartesian3.fromDegrees(c.lon, c.lat, 0);
      const color = C.Color.fromCssColorString(changeColor(c.change));
      const pt = points.add({
        position: pos, pixelSize: Math.min(30, 8 + Math.sqrt(c.avg7 ?? 0) * 1.3), color: color.withAlpha(0.85),
        outlineColor: C.Color.BLACK.withAlpha(0.85), outlineWidth: 2, scaleByDistance: new C.NearFarScalar(5e5, 1.2, 2e7, 0.6),
        id: { layer: 'chokepoints', id: c.id },
      });
      const lb = labels.add({
        position: pos, text: `${c.name}\n${c.avg7 != null ? tr(`${Math.round(c.avg7)}/Tag`, `${Math.round(c.avg7)}/day`) : ''}${c.change != null ? ` ${c.change > 0 ? '+' : ''}${Math.round(c.change)} %` : ''}`,
        font: '11px "Cascadia Mono", Consolas, monospace', fillColor: color, outlineColor: C.Color.BLACK, outlineWidth: 3,
        style: C.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new C.Cartesian2(14, 0), horizontalOrigin: C.HorizontalOrigin.LEFT,
        verticalOrigin: C.VerticalOrigin.CENTER, distanceDisplayCondition: new C.DistanceDisplayCondition(0, (c.avg7 ?? 0) > 40 ? 2.2e7 : 7e6),
        id: { layer: 'chokepoints', id: c.id },
      });
      pt.want = lb.want = state.on;
      byId.set(c.id, { c, pos });
    }
  }

  async function poll() {
    if (!state.on) return;
    state.loading = true;
    try {
      list = await api('/api/chokepoints');
      state.loaded = true;
      state.error = null;
      draw();
    } catch (err) {
      state.error = err.message;
    } finally {
      state.loading = false;
    }
  }

  const fmt = (v, d = 0) => (v == null ? '–' : v.toLocaleString(LOCALE, { maximumFractionDigits: d }));

  return {
    key: 'chokepoints',
    cull: [points, labels],
    start() { state.timer = setInterval(poll, 6 * 3600_000); },
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible(on) {
      state.on = on;
      if (on && !state.loaded) poll();
      for (const coll of [points, labels]) for (let i = 0; i < coll.length; i++) coll.get(i).want = on;
    },
    /** Daten laden, ohne die Ebene einzuschalten (Wirtschafts-Panel). */
    ensure() {
      if (state.loaded || state.loading) return;
      state.loading = true;
      api('/api/chokepoints').then((l) => { list = l; state.loaded = true; state.error = null; draw(); })
        .catch((err) => { state.error = err.message; }).finally(() => { state.loading = false; });
    },
    get count() { return state.on ? list.length : 0; },
    summary: () => ({ on: state.on, loaded: state.loaded, loading: state.loading, error: state.error, list: list.map(({ weekly, ...c }) => ({ ...c, weekly })) }),
    position: (id) => byId.get(id)?.pos ?? null,
    info(id) {
      const it = byId.get(id);
      if (!it) return null;
      const c = it.c;
      return {
        kind: tr('MEERENGE', 'CHOKEPOINT'),
        title: c.name,
        subtitle: tr(`${fmt(c.avg7, 1)} Schiffe pro Tag (Mittel der letzten 7 Tage bis ${new Date(c.last).toLocaleDateString(LOCALE)})`,
          `${fmt(c.avg7, 1)} ships per day (mean of the last 7 days to ${new Date(c.last).toLocaleDateString(LOCALE)})`),
        rows: [
          [tr('Vor einem Jahr', 'A year ago'), tr(`${fmt(c.prevYear7, 1)} pro Tag`, `${fmt(c.prevYear7, 1)} per day`)],
          [tr('Veränderung', 'Change'), c.change != null ? tr(`${c.change > 0 ? '+' : ''}${fmt(c.change, 1)} %`, `${c.change > 0 ? '+' : ''}${fmt(c.change, 1)}%`) : '–'],
          [tr('Tanker · Container · Schüttgut', 'Tanker · container · dry bulk'), tr(`${fmt(c.tanker7)} · ${fmt(c.container7)} · ${fmt(c.bulk7)} pro Tag`, `${fmt(c.tanker7)} · ${fmt(c.container7)} · ${fmt(c.bulk7)} per day`)],
          [tr('Tragfähigkeit', 'Capacity'), c.capacity7 != null ? tr(`${fmt(c.capacity7 / 1e6, 2)} Mio. t pro Tag`, `${fmt(c.capacity7 / 1e6, 2)} m t per day`) : '–'],
          [tr('Wichtigste Güter', 'Main goods'), c.goods.join(', ') || '–'],
        ],
        note: tr('IMF PortWatch: Durchfahrten von Handelsschiffen, aus AIS-Signalen berechnet. Die Zahlen hinken einige Tage hinterher.',
          'IMF PortWatch: merchant ship transits, computed from AIS signals. The figures lag a few days behind.'),
        link: 'https://portwatch.imf.org/pages/chokepoints',
        position: it.pos,
      };
    },
    *objects() {},
    search(q) {
      const u = q.trim().toLowerCase();
      if (u.length < 4) return [];
      return list.filter((c) => c.name.toLowerCase().includes(u) || c.en.toLowerCase().includes(u)).slice(0, 3)
        .map((c) => ({ layer: 'chokepoints', id: c.id, label: c.name, sub: tr('Meerenge · PortWatch', 'Chokepoint · PortWatch') }));
    },
  };
}
