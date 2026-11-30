// Pegelstände der Bundeswasserstraßen (PEGELONLINE, WSV). Je Pegel ein Kreis in der Farbe seiner
// Lage zu den Kennwerten (Niedrigwasser bis Hochwasser bzw. Sturmflut) mit Pfeil für den Trend.
// Hochwasser und Sturmflut groß und beschriftet; beim Auswählen der Verlauf der letzten 24 Stunden.
import { C, api, fmtAge } from '../util.js';
import { named } from '../icons.js';
import { LOCALE, tr } from '../../i18n.js';

export const GAUGE_COLORS = {
  low: '#d9a13d', 'mean-': '#a5d8ff', 'mean+': '#4dabf7', normal: '#8ab4d0', unknown: '#8a9aa6', tide: '#3bc9db',
  elevated: '#d8f5a2', high: '#ffd43b', flood: '#ff6b3d', surge1: '#ff6b3d', surge2: '#ff3355', surge3: '#e64dff', extreme: '#e64dff',
  fault: '#6c757d', old: '#6c757d', none: '#6c757d',
};
// Für die Legende im Ebenen-Panel
export const GAUGE_LEGEND = [
  [tr('Niedrigwasser', 'Low water'), GAUGE_COLORS.low], [tr('unter / über Mittelwasser', 'below / above mean water'), GAUGE_COLORS['mean+']], [tr('Tidepegel', 'Tide gauge'), GAUGE_COLORS.tide],
  [tr('deutlich erhöht', 'well above normal'), GAUGE_COLORS.elevated], [tr('Hochwasser (MHW, Marke I)', 'High water (MHW, mark I)'), GAUGE_COLORS.high],
  [tr('Marke II, HSW, Sturmflut', 'Mark II, HSW, storm surge'), GAUGE_COLORS.flood], [tr('extrem (HHW, Marke III)', 'extreme (HHW, mark III)'), GAUGE_COLORS.extreme],
];

const TREND = { up: tr('steigend', 'rising'), down: tr('fallend', 'falling'), flat: tr('gleichbleibend', 'steady') };
const TIDE_TREND = { up: tr('auflaufend (Flut)', 'rising (flood tide)'), down: tr('ablaufend (Ebbe)', 'falling (ebb tide)'), flat: tr('Stillwasser', 'slack water') };
const ARROW = { up: '↑', down: '↓', flat: '→' };

// Trend aus der Änderung in cm je Stunde; Tidepegel schwanken stärker, dort erst ab 5 cm/h.
function trendOf(rate, tidal) {
  if (rate == null) return null;
  const lim = tidal ? 5 : 1;
  return rate >= lim ? 'up' : rate <= -lim ? 'down' : 'flat';
}

// Kreis in der Lagefarbe, darin der Trend als Pfeil (unbekannt: Punkt). Je Farbe/Trend/Größe einmal.
const icons = new Map();
function gaugeIcon(color, trend, big) {
  const key = `gauge:${color}:${trend ?? 'none'}:${big ? 1 : 0}`;
  if (icons.has(key)) return icons.get(key);
  const s = big ? 30 : 20;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const m = s / 2;
  if (big) { g.shadowColor = color; g.shadowBlur = 6; }
  g.beginPath(); g.arc(m, m, m - 3, 0, Math.PI * 2);
  g.fillStyle = color; g.fill();
  g.shadowBlur = 0;
  g.lineWidth = 1.5; g.strokeStyle = 'rgba(0,0,0,0.85)'; g.stroke();
  g.fillStyle = 'rgba(0,0,0,0.8)';
  const a = s * 0.22;
  g.beginPath();
  if (trend === 'up') { g.moveTo(m, m - a); g.lineTo(m + a, m + a * 0.6); g.lineTo(m - a, m + a * 0.6); }
  else if (trend === 'down') { g.moveTo(m, m + a); g.lineTo(m + a, m - a * 0.6); g.lineTo(m - a, m - a * 0.6); }
  else if (trend === 'flat') { g.rect(m - a, m - s * 0.06, 2 * a, s * 0.12); }
  else g.arc(m, m, s * 0.09, 0, Math.PI * 2);
  g.closePath(); g.fill();
  icons.set(key, named(c, key));
  return c;
}

const BARS = '▁▂▃▄▅▆▇█';
function spark(values) {
  if (!values.length) return '–';
  // höchstens 32 Zeichen: je Abschnitt der Mittelwert
  const n = Math.min(32, values.length);
  const out = [];
  for (let i = 0; i < n; i++) {
    const part = values.slice(Math.floor((i * values.length) / n), Math.floor(((i + 1) * values.length) / n));
    out.push(part.reduce((a, b) => a + b, 0) / part.length);
  }
  // Spanne mindestens 10 cm, damit Messrauschen nicht wie ein Anstieg aussieht
  const min = Math.min(...out), span = Math.max(10, Math.max(...out) - min);
  return out.map((v) => BARS[Math.round(((v - min) / span) * 7)]).join('');
}

const cm = (v) => (v == null ? '–' : `${Math.round(v).toLocaleString(LOCALE)} cm`);
const de = (v, d = 1) => v.toLocaleString(LOCALE, { maximumFractionDigits: d });
const ALERTS = {
  high: tr('HOCHWASSER', 'HIGH WATER'), flood: tr('STARKES HOCHWASSER', 'SEVERE FLOODING'), extreme: tr('EXTREMES HOCHWASSER', 'EXTREME FLOODING'),
  surge1: tr('STURMFLUT', 'STORM SURGE'), surge2: tr('SCHWERE STURMFLUT', 'SEVERE STORM SURGE'), surge3: tr('SEHR SCHWERE STURMFLUT', 'VERY SEVERE STORM SURGE'),
};

export function createGauges(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  bbs.wbStatic = labels.wbStatic = true; // feste Orte (util.js)
  const items = new Map(); // uuid -> { g, pos, bb, lb }
  const details = new Map(); // uuid -> { loading } | { failed } | Verlauf
  const state = { on: false, error: null, timer: null, loaded: false };
  let selectedId = null;

  // Trend: aus dem Einzelverlauf, sobald er geladen ist, sonst aus der Liste (Server-Gedächtnis).
  const rateOf = (it) => details.get(it.g.id)?.rate ?? it.g.rate;

  function style(it) {
    const g = it.g;
    const color = GAUGE_COLORS[g.code] ?? GAUGE_COLORS.unknown;
    const big = g.sev >= 2;
    const trend = trendOf(rateOf(it), g.tidal);
    it.bb.image = gaugeIcon(color, trend, big);
    it.bb.scaleByDistance = big ? new C.NearFarScalar(2e5, 1.1, 1.2e7, 0.6) : new C.NearFarScalar(1e5, 1, 8e6, 0.45);
    it.lb.text = `${g.name} ${cm(g.v)}${trend ? ` ${ARROW[trend]}` : ''}`;
    it.lb.fillColor = C.Color.fromCssColorString(big ? color : '#dfe9f0');
    it.lb.distanceDisplayCondition = new C.DistanceDisplayCondition(0, big ? 5e6 : 2.5e5);
  }

  function applyVisibility() {
    for (const it of items.values()) it.bb.want = it.lb.want = state.on;
    bbs.wbDirty = labels.wbDirty = true;
  }

  async function poll() {
    if (!state.on) return;
    try {
      const list = await api('/api/gauges');
      const seen = new Set();
      for (const g of list) {
        seen.add(g.id);
        let it = items.get(g.id);
        if (!it) {
          const pos = C.Cartesian3.fromDegrees(g.lon, g.lat, 0);
          const id = { layer: 'gauges', id: g.id };
          it = {
            g, pos,
            bb: bbs.add({ position: pos, image: gaugeIcon(GAUGE_COLORS.unknown, null, false), show: false, id }),
            lb: labels.add({
              position: pos, font: '11px "Cascadia Mono", Consolas, monospace', outlineColor: C.Color.BLACK, outlineWidth: 3,
              style: C.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new C.Cartesian2(12, 0), horizontalOrigin: C.HorizontalOrigin.LEFT,
              show: false, id,
            }),
          };
          items.set(g.id, it);
        }
        if (it.g.t !== g.t) details.delete(g.id); // neuer Messwert – Verlauf beim nächsten Auswählen frisch holen
        it.g = g;
        style(it);
      }
      for (const [id, it] of items) {
        if (seen.has(id)) continue;
        bbs.remove(it.bb); labels.remove(it.lb);
        items.delete(id); details.delete(id);
      }
      applyVisibility();
      state.loaded = true;
      state.error = null;
    } catch (err) {
      state.error = err.message;
    }
  }

  function setVisible(on) {
    state.on = on;
    clearInterval(state.timer);
    if (on) { poll(); state.timer = setInterval(poll, 10 * 60_000); }
    applyVisibility();
  }

  function detail(id) {
    if (!details.has(id)) {
      details.set(id, { loading: true });
      api(`/api/gauges/series?id=${encodeURIComponent(id)}`)
        .then((d) => { details.set(id, d); const it = items.get(id); if (it) { style(it); labels.wbDirty = bbs.wbDirty = true; } })
        .catch(() => details.set(id, { failed: true }));
    }
    return details.get(id);
  }

  const flooded = () => [...items.values()].filter((it) => it.g.sev >= 2).sort((a, b) => b.g.sev - a.g.sev);

  return {
    key: 'gauges',
    cull: [bbs, labels],
    start() {},
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible,
    /** Gezählt werden Pegel mit aktuellem Wasserstand. */
    get count() { let n = 0; if (state.on) for (const it of items.values()) if (it.g.v != null && it.g.code !== 'old') n++; return n; },
    /** Pegel mit Hochwasser oder Sturmflut (Stufe ≥ 2) für Alarm und Listen. */
    list: () => flooded().map((it) => ({ id: it.g.id, name: it.g.name, water: it.g.water, v: it.g.v, sev: it.g.sev, code: it.g.code, text: it.g.text, rate: rateOf(it) })),
    summary() {
      const bySev = [0, 0, 0, 0, 0];
      let low = 0;
      for (const it of items.values()) { bySev[it.g.sev]++; if (it.g.code === 'low') low++; }
      return { on: state.on, loaded: state.loaded, error: state.error, total: items.size, low, elevated: bySev[1] - low, high: bySev[2], flood: bySev[3], extreme: bySev[4] };
    },
    position: (id) => items.get(id)?.pos ?? null,
    selected(id) { selectedId = id; },
    deselect() { selectedId = null; },
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const g = it.g, cv = g.cv;
      const d = id === selectedId ? detail(id) : details.get(id);
      const trend = trendOf(rateOf(it), g.tidal);
      const nhn = g.zero != null && g.v != null && /NHN/.test(g.zeroUnit ?? '') ? ` · ≈ ${(g.zero + g.v / 100).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${tr('m ü. NHN', 'm above NHN')}` : '';
      const rows = [
        [tr('Wasserstand', 'Water level'), `${cm(g.v)} ${tr('am Pegel', 'at gauge')}${nhn}`],
        [tr('Lage', 'Status'), g.text],
        [tr('Trend', 'Trend'), trend ? `${(g.tidal ? TIDE_TREND : TREND)[trend]} · ${rateOf(it) > 0 ? '+' : ''}${de(rateOf(it))} cm/h` : tr('noch unbekannt', 'not yet known')],
        [tr('Gemessen', 'Measured'), g.t ? `${new Date(g.t).toLocaleString(LOCALE)} (${fmtAge(Date.now() - g.t)})` : '–'],
      ];
      const join = (keys) => keys.filter(([k]) => cv[k] != null).map(([k, n]) => `${n} ${cv[k].toLocaleString(LOCALE)}`).join(' · ');
      const mean = join([['MNW', 'MNW'], ['MW', 'MW'], ['MHW', 'MHW']]);
      const marks = join([['M_I', 'I'], ['M_II', 'II'], ['M_III', 'III']]);
      const tide = join([['MTnw', 'MTnw'], ['MThw', 'MThw'], ['HThw', 'HThw']]);
      const ext = join([['NNW', 'NNW'], ['HHW', 'HHW'], ['HSW', 'HSW']]);
      if (mean) rows.push([tr('Mittelwerte', 'Mean levels'), `${mean} cm`]);
      if (tide) rows.push([tr('Tidekennwerte', 'Tide levels'), `${tide} cm`]);
      if (marks) rows.push([tr('Hochwassermarken', 'Flood marks'), `${marks} cm`]);
      if (ext) rows.push([tr('Extremwerte', 'Extremes'), `${ext} cm`]);
      if (g.q != null) rows.push([tr('Abfluss', 'Discharge'), `${de(g.q)} m³/s`]);
      if (g.wt != null) rows.push([tr('Wassertemperatur', 'Water temperature'), `${de(g.wt)} °C`]);
      if (d?.h?.length) {
        rows.push([tr('Verlauf 24 h', 'Last 24 h'), spark(d.h.map(([, v]) => v))], [tr('Spanne 24 h', 'Range 24 h'), `${d.min?.toLocaleString(LOCALE) ?? '–'} – ${cm(d.max)}`]);
      } else rows.push([tr('Verlauf 24 h', 'Last 24 h'), d?.failed ? tr('nicht verfügbar', 'unavailable') : d?.loading ? tr('wird geladen …', 'loading …') : tr('beim Auswählen', 'on selection')]);
      rows.push([tr('Zuständig', 'Operator'), g.agency || '–'], [tr('Position', 'Position'), `${g.lat.toFixed(4)}, ${g.lon.toFixed(4)}`]);
      return {
        kind: g.tidal ? tr('TIDEPEGEL', 'TIDE GAUGE') : tr('PEGEL', 'GAUGE'),
        title: g.name,
        subtitle: `${g.water}${g.km != null ? ` · km ${de(g.km, 3)}` : ''}`,
        alert: g.sev >= 2 ? ALERTS[g.code] ?? ALERTS.high : null,
        rows,
        note: tr(
          'Rohdaten der Wasserstraßen- und Schifffahrtsverwaltung, ungeprüft. Wasserstand in cm über Pegelnull. '
          + 'MNW/MW/MHW: Mittel der Niedrig-, Tages- und Hochwasserstände (meist 2010–2020); Marken I/II: Hochwassermarken der Schifffahrt; '
          + 'HSW: höchster Schifffahrtswasserstand; MThw: mittleres Tidehochwasser. Sturmflutstufen nach BSH. '
          + 'Amtliche Hochwasserwarnungen geben die Hochwasserzentralen der Länder heraus (Ebene NINA). Quelle: PEGELONLINE, WSV (DL-DE->Zero-2.0).',
          'Raw data from the German Federal Waterways and Shipping Administration, unverified. Water level in cm above gauge zero. '
          + 'MNW/MW/MHW: mean low, mean and mean high water levels (mostly 2010–2020); marks I/II: flood marks for shipping; '
          + 'HSW: highest navigable water level; MThw: mean high tide; HThw: highest high tide; HHW: highest known flood level. Storm surge levels as defined by the BSH. '
          + 'Official flood warnings are issued by the state flood centers (NINA layer). Source: PEGELONLINE, WSV (DL-DE->Zero-2.0).',
        ),
        link: `https://www.pegelonline.wsv.de/webservices/zeitreihe/visualisierung?pegeluuid=${encodeURIComponent(g.id)}`,
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const it of flooded()) yield { layer: 'gauges', id: it.g.id, label: tr(`Pegel ${it.g.name}`, `Gauge ${it.g.name}`), sub: `${it.g.water} · ${cm(it.g.v)} · ${it.g.text}`, cls: 'event', position: it.pos };
    },
    search(q) {
      if (!state.on) return [];
      const u = q.trim().toLowerCase();
      if (u.length < 3) return [];
      const out = [];
      for (const it of items.values()) {
        if (it.g.name.toLowerCase().includes(u)) {
          out.push({ layer: 'gauges', id: it.g.id, label: tr(`Pegel ${it.g.name}`, `Gauge ${it.g.name}`), sub: `${it.g.water} · ${cm(it.g.v)}` });
          if (out.length >= 5) break;
        }
      }
      return out;
    },
  };
}
