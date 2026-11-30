// Stromflüsse zwischen europäischen Ländern (energy-charts.info, Fraunhofer ISE): Pfeil vom
// exportierenden zum importierenden Land, Breite nach Gigawatt. Stand: letzte Viertelstunde mit Daten.
import { C, api, fmtAge } from '../util.js';
import { countryName } from '../icao.js';
import { tr, LOCALE } from '../../i18n.js';

// Schwerpunkte der Stromnetze (grob, Grad)
const CENTER = {
  de: [51.1, 10.4], fr: [46.6, 2.4], at: [47.6, 14.1], ch: [46.8, 8.2], nl: [52.2, 5.5], be: [50.6, 4.6], cz: [49.8, 15.5], dk: [55.9, 10.0],
  it: [43.5, 11.8], es: [40.3, -3.7], pt: [39.6, -8.0], pl: [52.1, 19.4], se: [60.5, 15.5], no: [60.9, 9.3], hu: [47.1, 19.4],
  sk: [48.7, 19.6], si: [46.1, 14.8], hr: [45.4, 16.0], lu: [49.8, 6.1], gb: [52.8, -1.6], lt: [55.2, 23.9], fi: [62.6, 25.7],
  ee: [58.7, 25.5], lv: [56.9, 24.6], ro: [45.9, 24.9], rs: [44.0, 20.8], gr: [39.3, 22.0], bg: [42.7, 25.3], ua: [49.0, 31.4],
  me: [42.8, 19.3], ba: [44.2, 17.8], al: [41.1, 20.1], mk: [41.6, 21.7], ie: [53.2, -8.0], mt: [35.9, 14.4], md: [47.2, 28.5], tr: [39.0, 33.0],
};

function arc(a, b) {
  const g = new C.EllipsoidGeodesic(C.Cartographic.fromDegrees(a[1], a[0]), C.Cartographic.fromDegrees(b[1], b[0]));
  const top = g.surfaceDistance * 0.12 + 20_000;
  const out = [];
  for (let i = 0; i <= 24; i++) {
    const c = g.interpolateUsingFraction(i / 24);
    out.push(C.Cartesian3.fromRadians(c.longitude, c.latitude, Math.sin((Math.PI * i) / 24) * top));
  }
  return out;
}

export function createPower(viewer) {
  const scene = viewer.scene;
  const lines = scene.primitives.add(new C.PolylineCollection());
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  let flows = [];
  const state = { on: false, error: null, loaded: false, loading: false, t: null, timer: null };

  function draw() {
    lines.removeAll(); labels.removeAll();
    if (!state.on) return;
    const color = C.Color.fromCssColorString('#ffe066');
    flows.forEach((f, i) => {
      const a = CENTER[f.from], b = CENTER[f.to];
      if (!a || !b) return;
      const pos = arc(a, b);
      lines.add({
        positions: pos, width: Math.min(22, 6 + f.gw * 3), id: { layer: 'power', id: String(i) },
        material: C.Material.fromType('PolylineArrow', { color: color.withAlpha(0.85) }),
      });
      if (f.gw >= 0.5) {
        const lb = labels.add({
          position: pos[12], text: `${f.gw.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} GW`,
          font: '11px "Cascadia Mono", Consolas, monospace', fillColor: color, outlineColor: C.Color.BLACK, outlineWidth: 3,
          style: C.LabelStyle.FILL_AND_OUTLINE, distanceDisplayCondition: new C.DistanceDisplayCondition(0, 6e6),
        });
        lb.want = true;
      }
    });
  }

  async function poll() {
    if (!state.on) return;
    state.loading = true;
    try {
      const d = await api('/api/power');
      flows = d.flows;
      state.t = d.t;
      state.loaded = true;
      state.error = null;
      draw();
    } catch (err) {
      state.error = err.message;
    } finally {
      state.loading = false;
    }
  }

  // Saldo je Land: positiv = Einfuhr
  function balance() {
    const by = new Map();
    for (const f of flows) {
      by.set(f.to, (by.get(f.to) ?? 0) + f.gw);
      by.set(f.from, (by.get(f.from) ?? 0) - f.gw);
    }
    return [...by].filter(([cc]) => CENTER[cc]).map(([cc, gw]) => ({ cc, name: countryName(cc), gw: Math.round(gw * 100) / 100 })).sort((a, b) => a.gw - b.gw);
  }

  return {
    key: 'power',
    cull: [labels],
    start() { state.timer = setInterval(poll, 15 * 60_000); },
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible(on) { state.on = on; if (on) poll(); else draw(); },
    get count() { return state.on ? flows.length : 0; },
    summary: () => ({
      on: state.on, loaded: state.loaded, loading: state.loading, error: state.error, t: state.t,
      flows: flows.slice(0, 12).map((f) => ({ ...f, fromName: countryName(f.from), toName: countryName(f.to) })), balance: balance(),
    }),
    position(id) { const f = flows[+id]; if (!f || !CENTER[f.from] || !CENTER[f.to]) return null; return arc(CENTER[f.from], CENTER[f.to])[12]; },
    info(id) {
      const f = flows[+id];
      if (!f) return null;
      return {
        kind: tr('STROMFLUSS', 'POWER FLOW'),
        title: `${countryName(f.from)} → ${countryName(f.to)}`,
        subtitle: `${f.gw.toLocaleString(LOCALE, { maximumFractionDigits: 2 })} GW`,
        rows: [[tr('Stand', 'As of'), state.t ? `${new Date(state.t).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' })} (${fmtAge(Date.now() - state.t)})` : '–']],
        note: tr('Physikalischer Stromfluss über die Grenze (Viertelstundenwert), energy-charts.info des Fraunhofer ISE (CC BY 4.0). Gezeigt werden nur Grenzen der Länder, die energy-charts abdeckt.',
          'Physical cross-border power flow (15-minute value), energy-charts.info by Fraunhofer ISE (CC BY 4.0). Only borders of countries covered by energy-charts are shown.'),
        link: 'https://www.energy-charts.info/charts/import_export/chart.htm?l=de&c=DE',
        position: this.position(id),
      };
    },
    *objects() {},
    search() { return []; },
  };
}
