// Vulkane (Smithsonian Global Volcanism Program): alle mit Ausbrüchen seit der letzten Eiszeit als
// kleine Dreiecke, dazu groß und beschriftet die aus dem aktuellen Wochenbericht (Smithsonian/USGS).
import { C, api } from '../util.js';
import { volcanoIcon } from '../icons.js';
import { tr, LOCALE } from '../../i18n.js';

const KINDS = {
  'New Eruptive Activity': tr('Neuer Ausbruch', 'New eruptive activity'),
  'Continuing Eruptive Activity': tr('Anhaltender Ausbruch', 'Continuing eruptive activity'),
  'New Unrest': tr('Neue Unruhe', 'New unrest'),
  'Continuing Unrest': tr('Anhaltende Unruhe', 'Continuing unrest'),
  'Other Observations': tr('Sonstige Beobachtung', 'Other observations'),
};
const kindText = (k) => KINDS[k] ?? k;
const yearText = (y) => (y == null ? tr('unbekannt', 'unknown') : y < 0 ? tr(`${(-y).toLocaleString(LOCALE)} v. Chr.`, `${(-y).toLocaleString(LOCALE)} BCE`) : String(y));

export function createVolcanoes(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const items = new Map(); // Vulkannummer -> { v, report, pos, bb, lb }
  const state = { on: true, error: null };

  async function poll() {
    try {
      const { list, active } = await api('/api/volcanoes');
      bbs.removeAll(); labels.removeAll(); items.clear();
      const reports = new Map(active.filter((a) => a.vn).map((a) => [a.vn, a]));
      const add = (vn, v, report) => {
        const pos = C.Cartesian3.fromDegrees(v.lon, v.lat, 0);
        const on = Boolean(report);
        const it = {
          v, report, pos,
          bb: bbs.add({
            position: pos, image: volcanoIcon(on), verticalOrigin: C.VerticalOrigin.BOTTOM,
            scaleByDistance: on ? new C.NearFarScalar(2e5, 1.1, 2e7, 0.6) : new C.NearFarScalar(2e5, 1, 1.2e7, 0.45),
            id: { layer: 'volcanoes', id: String(vn) },
          }),
          lb: on ? labels.add({
            position: pos, text: v.name, font: '11px "Cascadia Mono", Consolas, monospace',
            fillColor: C.Color.fromCssColorString(/Eruptive/.test(report.kind) ? '#ff8a5c' : '#ffd08a'),
            outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new C.Cartesian2(14, -12), horizontalOrigin: C.HorizontalOrigin.LEFT,
            distanceDisplayCondition: new C.DistanceDisplayCondition(0, 9e6), id: { layer: 'volcanoes', id: String(vn) },
          }) : null,
        };
        items.set(String(vn), it);
      };
      for (const [vn, name, country, type, last, elev, lat, lon] of list) {
        add(vn, { vn, name, country, type, last, elev, lat, lon }, reports.get(vn));
        reports.delete(vn);
      }
      // Im Bericht, aber nicht im Verzeichnis (oder das Verzeichnis fehlt): mit Ort aus dem Bericht
      for (const r of [...reports.values(), ...active.filter((a) => !a.vn)]) {
        if (r.lat == null || r.lon == null) continue;
        add(r.vn ?? `r:${r.name}`, { vn: r.vn, name: r.name, country: r.country, type: null, last: null, elev: null, lat: r.lat, lon: r.lon }, r);
      }
      applyVisibility();
      state.error = null;
    } catch (err) {
      state.error = err.message;
    }
  }

  function applyVisibility() {
    for (const it of items.values()) {
      it.bb.want = state.on;
      if (it.lb) it.lb.want = state.on;
    }
  }

  return {
    key: 'volcanoes',
    cull: [bbs, labels],
    start() { poll(); state.timer = setInterval(poll, 6 * 60 * 60_000); },
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible(on) { state.on = on; applyVisibility(); },
    get count() { let n = 0; if (state.on) for (const it of items.values()) if (it.report) n++; return n; },
    /** Vulkane aus dem Wochenbericht (für Alarm und Tour). */
    active: () => [...items.entries()].filter(([, it]) => it.report).map(([id, it]) => ({ id, name: it.v.name, kind: it.report.kind })),
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const { v, report } = it;
      const rows = [
        [tr('Land', 'Country'), v.country || '–'],
        [tr('Typ', 'Type'), v.type ?? '–'],
        [tr('Höhe', 'Elevation'), v.elev != null ? `${v.elev.toLocaleString(LOCALE)} m` : '–'],
        [tr('Letzter Ausbruch', 'Last eruption'), yearText(v.last)],
        ['Position', `${v.lat.toFixed(3)}, ${v.lon.toFixed(3)}`],
      ];
      if (report) rows.unshift([tr('Wochenbericht', 'Weekly report'), `${kindText(report.kind)} (${report.period})`]);
      return {
        kind: report ? tr('VULKAN · AKTIV', 'VOLCANO · ACTIVE') : tr('VULKAN', 'VOLCANO'),
        title: v.name,
        subtitle: report ? kindText(report.kind) : tr('Ausbrüche seit der letzten Eiszeit', 'Eruptions since the last ice age'),
        alert: report && /New Eruptive/.test(report.kind) ? tr('NEUER AUSBRUCH', 'NEW ERUPTION') : null,
        rows,
        note: report?.text ? `${report.text} ${tr('(Smithsonian/USGS, englisch)', '(Smithsonian/USGS)')}` : null,
        link: v.vn ? `https://volcano.si.edu/volcano.cfm?vn=${v.vn}` : 'https://volcano.si.edu/reports_weekly.cfm',
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const [id, it] of items) if (it.report) yield { layer: 'volcanoes', id, label: it.v.name, sub: kindText(it.report.kind), cls: 'event', position: it.pos };
    },
    search(q) {
      const u = q.toLowerCase();
      const out = [];
      for (const [id, it] of items) {
        if (it.v.name.toLowerCase().includes(u)) {
          out.push({ layer: 'volcanoes', id, label: it.v.name, sub: `${tr('Vulkan', 'Volcano')} · ${it.v.country}` });
          if (out.length >= 5) break;
        }
      }
      return out;
    },
  };
}
