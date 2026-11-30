// SIGMETs weltweit (aviationweather.gov): Warnungen vor gefährlichem Flugwetter als Flächen am Boden,
// Farbe nach Gefahr. Vulkanasche wird hervorgehoben (kräftige Fläche, Symbol, Beschriftung immer
// sichtbar). Abgelaufene SIGMETs verschwinden von selbst, auch zwischen zwei Abrufen.
import { C, api, fmtAge, destination } from '../util.js';
import { named } from '../icons.js';
import { tr, LOCALE } from '../../i18n.js';

export const SIGMET_COLORS = {
  TS: '#ff4d4d', CONV: '#ff4d4d', TURB: '#ffd43b', ICE: '#4dabf7', MTW: '#b197fc',
  VA: '#ff3df0', TC: '#ff922b', DS: '#d9a13d', SS: '#d9a13d', RDOACT: '#94d82d', OTHER: '#ced4da',
};
export const SIGMET_NAMES = tr({
  TS: 'Gewitter', CONV: 'Gewitter (Convective SIGMET)', TURB: 'Turbulenz', ICE: 'Vereisung', MTW: 'Leewellen',
  VA: 'Vulkanasche', TC: 'Tropischer Wirbelsturm', DS: 'Staubsturm', SS: 'Sandsturm', RDOACT: 'Radioaktive Wolke', OTHER: 'Sonstige Gefahr',
}, {
  TS: 'Thunderstorm', CONV: 'Thunderstorm (convective SIGMET)', TURB: 'Turbulence', ICE: 'Icing', MTW: 'Mountain waves',
  VA: 'Volcanic ash', TC: 'Tropical cyclone', DS: 'Dust storm', SS: 'Sandstorm', RDOACT: 'Radioactive cloud', OTHER: 'Other hazard',
});
// Kurzform für die Beschriftung am Globus
const SHORT = { TS: 'TS', CONV: 'TS', TURB: 'TURB', ICE: 'ICE', MTW: 'MTW', VA: tr('ASCHE', 'ASH'), TC: 'TC', DS: 'DS', SS: 'SS', RDOACT: 'RDOACT', OTHER: 'SIGMET' };
// Legende im Ebenen-Panel (Gewitter einmal)
export const SIGMET_LEGEND = ['TS', 'TURB', 'ICE', 'MTW', 'VA', 'TC', 'SS', 'RDOACT'].map((k) => ({ key: k, name: SIGMET_NAMES[k], color: SIGMET_COLORS[k] }));

const QUAL = tr(
  { SEV: 'schwer', EMBD: 'eingelagert', FRQ: 'häufig', OCNL: 'gelegentlich', OBSC: 'verdeckt', ISOL: 'vereinzelt', SQL: 'Böenlinie', HVY: 'stark', MOD: 'mäßig', DVLPG: 'entstehend', AREA: 'flächig', LINE: 'Linie' },
  { SEV: 'severe', EMBD: 'embedded', FRQ: 'frequent', OCNL: 'occasional', OBSC: 'obscured', ISOL: 'isolated', SQL: 'squall line', HVY: 'heavy', MOD: 'moderate', DVLPG: 'developing', AREA: 'widespread', LINE: 'line' },
);
const CHNG = tr({ NC: 'gleichbleibend', WKN: 'abschwächend', INTSF: 'zunehmend' }, { NC: 'no change', WKN: 'weakening', INTSF: 'intensifying' });
const color = (s) => SIGMET_COLORS[s.hazard] ?? SIGMET_COLORS.OTHER;
const fmtTime = (t) => (t ? new Date(t).toLocaleString(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–');
const cap = (s) => String(s ?? '').toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m) => m.toUpperCase());

function fl(ft) { return `FL${String(Math.round(ft / 100)).padStart(3, '0')}`; }
export function band(s) {
  const lo = s.base == null ? null : s.base <= 0 ? tr('Boden', 'SFC') : fl(s.base);
  const hi = s.top == null ? null : fl(s.top);
  if (lo && hi) return `${lo} – ${hi}`;
  if (hi) return tr(`bis ${hi}`, `up to ${hi}`);
  if (lo) return tr(`ab ${lo}`, `above ${lo}`);
  return tr('ohne Angabe', 'not specified');
}
function motion(s) {
  const still = tr('ortsfest', 'stationary');
  if (!s.dir && !s.spd) return s.spd === 0 ? still : '–';
  if (s.spd === 0) return still;
  const dir = /^\d+$/.test(s.dir ?? '') ? `${s.dir}°` : tr(String(s.dir ?? '').replace(/E/g, 'O'), String(s.dir ?? ''));
  const spd = s.spd ? ` ${s.spd} kt (${Math.round(s.spd * 1.852)} km/h)` : '';
  return tr(`nach ${dir || '?'}${spd ? ` mit${spd}` : ''}`, `toward ${dir || '?'}${spd ? ` at${spd}` : ''}`);
}
const qualText = (q) => (q ? q.split(/\s+/).map((w) => QUAL[w] ?? w.toLowerCase()).join(' ') : '');
function left(ms) {
  if (ms <= 0) return tr('abgelaufen', 'expired');
  const m = Math.round(ms / 60_000);
  return m < 90 ? tr(`noch ${m} min`, `${m} min left`) : tr(`noch ${Math.round(m / 60)} h`, `${Math.round(m / 60)} h left`);
}

// Kreis als Ring (Einzelpunkt-SIGMETs)
function circleRing(lon, lat, r) {
  const ring = [];
  let prev = null;
  for (let i = 0; i < 48; i++) {
    const [la, lo0] = destination(lat, lon, i * 7.5, r);
    let lo = lo0;
    if (prev != null) { while (lo - prev > 180) lo -= 360; while (lo - prev < -180) lo += 360; }
    ring.push([lo, la]); prev = lo;
  }
  return ring;
}

// Bezugspunkt: Mitte der größten Fläche (bzw. Linienmitte, Kreismitte)
function anchor(s) {
  let best = null, size = -1;
  for (const ring of s.polys) {
    let w = Infinity, e = -Infinity, so = 90, n = -90;
    for (const [lon, lat] of ring) { w = Math.min(w, lon); e = Math.max(e, lon); so = Math.min(so, lat); n = Math.max(n, lat); }
    const a = (e - w) * (n - so);
    if (a > size) { size = a; best = [(w + e) / 2, (so + n) / 2]; }
  }
  if (!best && s.lines.length) best = s.lines[0][Math.floor(s.lines[0].length / 2)];
  if (!best && s.circles.length) best = s.circles[0];
  return best ? [((best[0] + 540) % 360) - 180, best[1]] : null;
}

// Vulkanasche-Symbol: Kegel mit Aschewolke im Warnrahmen
let ashCanvas = null;
function ashIcon() {
  if (ashCanvas) return ashCanvas;
  const c = document.createElement('canvas');
  c.width = c.height = 36;
  const g = c.getContext('2d');
  const col = SIGMET_COLORS.VA;
  g.shadowColor = col; g.shadowBlur = 6;
  g.lineWidth = 2.5; g.strokeStyle = col; g.fillStyle = 'rgba(0,0,0,0.6)';
  g.beginPath(); g.moveTo(18, 2); g.lineTo(34, 32); g.lineTo(2, 32); g.closePath(); g.fill(); g.stroke();
  g.shadowBlur = 0;
  g.fillStyle = col;
  g.beginPath(); g.moveTo(13, 30); g.lineTo(16.5, 22); g.lineTo(19.5, 22); g.lineTo(23, 30); g.closePath(); g.fill();
  g.fillStyle = 'rgba(225,225,225,0.95)';
  g.beginPath(); g.arc(15, 17, 3.2, 0, 7); g.arc(19.5, 14.5, 3.8, 0, 7); g.arc(22, 18.5, 2.6, 0, 7); g.fill();
  ashCanvas = named(c, 'sigmet:va');
  return ashCanvas;
}

export function createSigmets(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  let fills = null, lines = null;
  let all = []; // letzte Antwort, daraus wird jede Minute das noch Gültige gezogen
  let list = [];
  let stamp = '';
  const items = new Map();
  const state = { on: false, error: null, loaded: false, timer: null, last: 0 };

  function clearAreas() {
    if (fills) { scene.primitives.remove(fills); fills = null; }
    if (lines) { scene.primitives.remove(lines); lines = null; }
  }

  function draw() {
    clearAreas();
    bbs.removeAll(); labels.removeAll();
    if (!list.length) return;
    const fi = [], li = [];
    // Vulkanasche zuletzt: liegt bei Überlappung oben
    const order = [...list].sort((a, b) => (a.hazard === 'VA') - (b.hazard === 'VA'));
    for (const s of order) {
      const id = { layer: 'sigmet', id: s.id };
      const col = C.Color.fromCssColorString(color(s));
      const va = s.hazard === 'VA';
      const fillA = s.fpos ? 0.08 : va ? 0.38 : 0.2;
      const lineA = s.fpos ? 0.5 : 0.9;
      const width = va && !s.fpos ? 3 : s.fpos ? 1 : 1.6;
      const rings = [...s.polys, ...s.circles.map(([lon, lat, r]) => circleRing(lon, lat, r))];
      for (const ring of rings) {
        try {
          const outer = C.Cartesian3.fromDegreesArray(ring.flat());
          fi.push(new C.GeometryInstance({
            id, geometry: new C.PolygonGeometry({ polygonHierarchy: new C.PolygonHierarchy(outer) }),
            attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(col.withAlpha(fillA)) },
          }));
          li.push(new C.GeometryInstance({
            id, geometry: new C.GroundPolylineGeometry({ positions: [...outer, outer[0]], width }),
            attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(col.withAlpha(lineA)) },
          }));
        } catch { /* ungültige Fläche – weglassen */ }
      }
      for (const line of s.lines) {
        try {
          li.push(new C.GeometryInstance({
            id, geometry: new C.GroundPolylineGeometry({ positions: C.Cartesian3.fromDegreesArray(line.flat()), width: width + 1 }),
            attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(col.withAlpha(lineA)) },
          }));
        } catch { /* ungültige Linie */ }
      }
      const it = items.get(s.id);
      if (!it || s.fpos) continue; // Vorhersage-Lage ohne eigene Beschriftung
      const lb = labels.add({
        position: it.pos, text: va ? `${tr('VULKANASCHE', 'VOLCANIC ASH')}${s.volcano ? ` ${s.volcano}` : ''}\n${band(s)}` : `${SHORT[s.hazard] ?? s.hazard} ${band(s).replace(' – ', '–')}`,
        font: va ? 'bold 12px "Cascadia Mono", Consolas, monospace' : '10px "Cascadia Mono", Consolas, monospace',
        fillColor: col, outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
        horizontalOrigin: va ? C.HorizontalOrigin.LEFT : C.HorizontalOrigin.CENTER, verticalOrigin: C.VerticalOrigin.CENTER,
        pixelOffset: va ? new C.Cartesian2(16, 0) : C.Cartesian2.ZERO,
        distanceDisplayCondition: va ? undefined : new C.DistanceDisplayCondition(0, 4.5e6), id,
      });
      lb.want = state.on;
      if (va) {
        const bb = bbs.add({ position: it.pos, image: ashIcon(), scaleByDistance: new C.NearFarScalar(2e5, 1.1, 2e7, 0.65), id });
        bb.want = state.on;
      }
    }
    if (fi.length) {
      fills = scene.primitives.add(new C.GroundPrimitive({
        geometryInstances: fi, appearance: new C.PerInstanceColorAppearance({ flat: true, translucent: true }), asynchronous: true,
      }));
    }
    if (li.length) {
      lines = scene.primitives.add(new C.GroundPolylinePrimitive({
        geometryInstances: li, appearance: new C.PolylineColorAppearance(), asynchronous: true,
      }));
    }
    applyVisibility();
  }

  function applyVisibility() {
    if (fills) fills.show = state.on;
    if (lines) lines.show = state.on;
    for (const coll of [bbs, labels]) for (let i = 0; i < coll.length; i++) coll.get(i).want = state.on;
  }

  // Abgelaufene herausnehmen; nur neu zeichnen, wenn sich die Menge geändert hat
  function refresh(next) {
    const now = Date.now();
    list = next.filter((s) => !s.to || s.to > now);
    items.clear();
    for (const s of list) {
      const a = anchor(s);
      if (a) items.set(s.id, { s, lon: a[0], lat: a[1], pos: C.Cartesian3.fromDegrees(a[0], a[1], 0) });
    }
    const k = list.map((s) => `${s.id}:${s.to}`).join('|');
    if (k !== stamp) { stamp = k; draw(); }
  }

  async function poll() {
    if (!state.on) return;
    try {
      const next = await api('/api/sigmet');
      state.loaded = true; state.error = null; state.last = Date.now();
      all = next;
      refresh(next);
    } catch (err) {
      state.error = err.message;
    }
  }

  const label = (s) => `${SIGMET_NAMES[s.hazard] ?? s.hazard}${s.volcano ? ` ${cap(s.volcano)}` : ''}`;
  const sub = (s) => `SIGMET ${s.series} · ${s.firName || s.fir} · ${band(s)}`;

  return {
    key: 'sigmet',
    cull: [bbs, labels],
    start() {
      // Abruf alle 5 min; jede Minute Abgelaufenes ausblenden
      state.timer = setInterval(() => {
        if (!state.on) return;
        if (Date.now() - state.last >= 5 * 60_000) poll(); else refresh(all);
      }, 60_000);
      poll();
    },
    stop() { clearInterval(state.timer); clearAreas(); bbs.removeAll(); labels.removeAll(); },
    tick() {},
    get state() { return state; },
    setVisible(on) {
      state.on = on;
      applyVisibility();
      if (on && Date.now() - state.last >= 5 * 60_000) poll();
    },
    // Vorhersage-Lagen gehören zum selben SIGMET und zählen nicht extra
    get count() { return state.on ? list.reduce((n, s) => n + (s.fpos ? 0 : 1), 0) : 0; },
    list: () => list,
    /** Zahl je Gefahr und die Vulkane mit Aschewarnung (Panel). */
    summary() {
      const by = {};
      for (const s of list) if (!s.fpos) by[s.hazard === 'CONV' ? 'TS' : s.hazard] = (by[s.hazard === 'CONV' ? 'TS' : s.hazard] ?? 0) + 1;
      return {
        on: state.on, loaded: state.loaded, error: state.error, total: list.filter((s) => !s.fpos).length,
        hazards: SIGMET_LEGEND.map((h) => ({ ...h, n: by[h.key] ?? 0 })),
        volcanoes: [...new Set(list.filter((s) => s.hazard === 'VA' && s.volcano).map((s) => cap(s.volcano)))],
      };
    },
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const s = it.s;
      const q = qualText(s.qual);
      const now = Date.now();
      return {
        kind: s.hazard === 'CONV' ? 'CONVECTIVE SIGMET' : s.hazard === 'VA' ? tr('SIGMET · VULKANASCHE', 'SIGMET · VOLCANIC ASH') : 'SIGMET',
        title: `${label(s)}${q ? ` (${q})` : ''}`,
        subtitle: `${s.firName || s.fir} · SIGMET ${s.series}`,
        alert: s.hazard === 'VA' ? `${tr('VULKANASCHE', 'VOLCANIC ASH')}${s.volcano ? ` · ${s.volcano}` : ''}` : s.hazard === 'TC' ? tr('TROPISCHER WIRBELSTURM', 'TROPICAL CYCLONE') : s.hazard === 'RDOACT' ? tr('RADIOAKTIVE WOLKE', 'RADIOACTIVE CLOUD') : null,
        rows: [
          [tr('Gefahr', 'Hazard'), SIGMET_NAMES[s.hazard] ?? s.hazard],
          ...(q ? [[tr('Ausprägung', 'Intensity'), q]] : []),
          ...(s.volcano ? [[tr('Vulkan', 'Volcano'), cap(s.volcano)]] : []),
          [tr('Höhe', 'Altitude'), band(s)],
          [tr('Gültig ab', 'Valid from'), fmtTime(s.from)],
          [tr('Gültig bis', 'Valid until'), s.to ? `${fmtTime(s.to)} (${left(s.to - now)})` : '–'],
          [tr('Art', 'Type'), s.fpos ? tr('Vorhergesagte Lage zum Ende der Gültigkeit', 'Forecast position at end of validity') : s.type === 'OBS' ? tr('beobachtet', 'observed') : s.type === 'FCST' ? tr('vorhergesagt', 'forecast') : '–'],
          [tr('Bewegung', 'Movement'), motion(s)],
          ...(s.chng ? [[tr('Entwicklung', 'Trend'), CHNG[s.chng] ?? s.chng]] : []),
          ['FIR', `${s.firName || '–'} (${s.fir})`],
          [tr('Ausgegeben', 'Issued'), s.issued ? tr(`${fmtTime(s.issued)} (${fmtAge(now - s.issued)}) von ${s.office}`, `${fmtTime(s.issued)} (${fmtAge(now - s.issued)}) by ${s.office}`) : s.office],
          ...(s.domestic ? [['Format', tr('US-Inlands-SIGMET', 'US domestic SIGMET')]] : []),
        ],
        note: `${s.raw}\n\n${tr('Quelle: aviationweather.gov (NOAA/NWS Aviation Weather Center). Nur zur Information – nicht für die Flugplanung.', 'Source: aviationweather.gov (NOAA/NWS Aviation Weather Center). For information only – not for flight planning.')}`,
        link: 'https://aviationweather.gov/gfa/',
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const [id, it] of items) if (!it.s.fpos) yield { layer: 'sigmet', id, label: label(it.s), sub: sub(it.s), cls: 'event', position: it.pos };
    },
    search(q) {
      const u = q.trim().toLowerCase();
      if (u.length < 3) return [];
      return list.filter((s) => !s.fpos && [label(s), s.fir, s.firName, s.volcano, 'sigmet'].some((t) => String(t ?? '').toLowerCase().includes(u))).slice(0, 5)
        .map((s) => ({ layer: 'sigmet', id: s.id, label: label(s), sub: sub(s) }));
    },
  };
}
