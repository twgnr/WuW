// Flughäfen mit aktuellem Flugwetter (METAR, aviationweather.gov). Die Farbe zeigt die
// Flugwetterkategorie: VFR grün (Sichtflug), MVFR blau, IFR rot, LIFR violett (Instrumentenflug).
import { C, api, fmtAge } from '../util.js';
import { tr, LOCALE, num } from '../../i18n.js';

export const FLIGHT_CATS = {
  VFR: ['#3ddc84', tr('VFR – Sichtflug', 'VFR – visual flight')],
  MVFR: ['#4dabff', tr('MVFR – eingeschränkte Sicht', 'MVFR – marginal visibility')],
  IFR: ['#ff5c5c', tr('IFR – Instrumentenflug', 'IFR – instrument flight')],
  LIFR: ['#e64dff', tr('LIFR – sehr schlechte Sicht', 'LIFR – very poor visibility')],
};
const NONE = '#9aa5ad';

const SKY = tr(
  { FEW: 'wenige', SCT: 'aufgelockert', BKN: 'durchbrochen', OVC: 'bedeckt', OVX: 'Sicht nach oben', VV: 'Vertikalsicht', CLR: 'wolkenlos', SKC: 'wolkenlos', NSC: 'keine signifikanten', CAVOK: 'CAVOK' },
  { FEW: 'few', SCT: 'scattered', BKN: 'broken', OVC: 'overcast', OVX: 'sky obscured', VV: 'vertical visibility', CLR: 'clear', SKC: 'clear', NSC: 'no significant clouds', CAVOK: 'CAVOK' },
);

function visText(v) {
  if (!v) return '–';
  const plus = v.endsWith('+');
  const sm = Number.parseFloat(v);
  if (!Number.isFinite(sm)) return v;
  const km = sm * 1.609;
  if (plus || km >= 9.9) return '≥ 10 km';
  return `${km < 2 ? num(km, 1) : Math.round(km)} km`;
}

export function createAirports(viewer) {
  const scene = viewer.scene;
  const points = scene.primitives.add(new C.PointPrimitiveCollection());
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const items = new Map(); // ICAO -> { row, pos, pt, lb }
  const details = new Map(); // ICAO -> { loading } | Station
  const state = { on: false, error: null, timer: null };
  let selectedId = null; // Details (METAR) nur für die Auswahl laden, nicht schon beim Darüberfahren

  async function poll() {
    if (!state.on) return;
    try {
      const rows = await api('/api/airports');
      const seen = new Set();
      for (const row of rows) {
        const [id, name, iata, lat, lon, cat] = row;
        seen.add(id);
        const color = C.Color.fromCssColorString(FLIGHT_CATS[cat]?.[0] ?? NONE);
        let it = items.get(id);
        if (!it) {
          const pos = C.Cartesian3.fromDegrees(lon, lat, 0);
          it = {
            row, pos,
            pt: points.add({
              position: pos, pixelSize: 6, outlineColor: C.Color.BLACK.withAlpha(0.8), outlineWidth: 1,
              scaleByDistance: new C.NearFarScalar(2e5, 1.5, 1.2e7, 0.6), id: { layer: 'airports', id },
            }),
            lb: labels.add({
              position: pos, text: iata ? `${id} ${iata}` : id, font: '11px "Cascadia Mono", Consolas, monospace',
              outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
              pixelOffset: new C.Cartesian2(8, -8), horizontalOrigin: C.HorizontalOrigin.LEFT,
              distanceDisplayCondition: new C.DistanceDisplayCondition(0, 450_000), id: { layer: 'airports', id },
            }),
          };
          items.set(id, it);
        }
        it.row = row;
        it.pt.color = color;
        it.lb.fillColor = color;
        it.pt.want = it.lb.want = state.on;
        details.delete(id); // neue Meldung – Details beim nächsten Anklicken frisch holen
      }
      for (const [id, it] of items) {
        if (seen.has(id)) continue;
        points.remove(it.pt); labels.remove(it.lb); items.delete(id);
      }
      state.error = null;
    } catch (err) {
      state.error = err.message;
    }
  }

  function setVisible(on) {
    state.on = on;
    clearInterval(state.timer);
    if (on) { poll(); state.timer = setInterval(poll, 10 * 60_000); }
    for (const it of items.values()) it.pt.want = it.lb.want = on;
  }

  function detail(id) {
    if (!details.has(id)) {
      details.set(id, { loading: true });
      api(`/api/airports?id=${encodeURIComponent(id)}`).then((d) => details.set(id, d)).catch(() => details.set(id, { failed: true }));
    }
    return details.get(id);
  }

  return {
    key: 'airports',
    cull: [points, labels],
    start() {},
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible,
    get count() { return state.on ? items.size : 0; },
    position: (id) => items.get(id)?.pos ?? null,
    selected(id) { selectedId = id; },
    deselect() { selectedId = null; },
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const [, name, iata, lat, lon, cat] = it.row;
      const d = id === selectedId ? detail(id) : details.get(id);
      const rows = [[tr('Kategorie', 'Category'), FLIGHT_CATS[cat]?.[1] ?? tr('unbekannt', 'unknown')]];
      if (d?.raw) {
        const wind = d.wspd == null ? '–'
          : d.wspd === 0 ? tr('still', 'calm')
            : `${d.wdir === 'VRB' ? tr('wechselnd', 'variable') : `${String(d.wdir).padStart(3, '0')}°`} ${d.wspd} kt (${Math.round(d.wspd * 1.852)} km/h)${d.gust ? tr(`, Böen ${d.gust} kt`, `, gusts ${d.gust} kt`) : ''}`;
        const sky = d.sky?.length
          ? d.sky.map(([cov, ft]) => `${SKY[cov] ?? cov}${ft != null ? ` ${ft.toLocaleString(LOCALE)} ft` : ''}`).join(', ')
          : '–';
        rows.push(
          ['Wind', wind],
          [tr('Sicht', 'Visibility'), visText(d.vis)],
          [tr('Wolken', 'Clouds'), sky],
          ...(d.wx ? [[tr('Wetter', 'Weather'), d.wx]] : []),
          [tr('Temperatur', 'Temperature'), d.temp != null ? tr(`${d.temp} °C · Taupunkt ${d.dew ?? '–'} °C`, `${d.temp} °C · dew point ${d.dew ?? '–'} °C`) : '–'],
          ['QNH', d.qnh != null ? `${d.qnh} hPa` : '–'],
          [tr('Meldung', 'Report'), d.time ? fmtAge(Date.now() - Date.parse(d.time)) : '–'],
          ['METAR', d.raw],
        );
      } else rows.push(['METAR', d?.failed ? tr('nicht verfügbar', 'unavailable') : tr('wird geladen …', 'loading …')]);
      return {
        kind: tr('FLUGHAFEN', 'AIRPORT'),
        title: iata ? `${id} · ${iata}` : id,
        subtitle: name || tr('Wetterstation', 'Weather station'),
        rows,
        link: `https://aviationweather.gov/data/metar/?ids=${encodeURIComponent(id)}&hours=12&decoded=yes`,
        position: C.Cartesian3.fromDegrees(lon, lat, 0),
      };
    },
    *objects() {},
    search(q) {
      if (!state.on) return [];
      const u = q.trim().toUpperCase();
      const out = [];
      for (const [id, it] of items) {
        const [, name, iata] = it.row;
        if (id === u || iata === u || (u.length >= 4 && name.toUpperCase().includes(u))) {
          out.push({ layer: 'airports', id, label: `${id}${iata ? ` · ${iata}` : ''} ${name}`, sub: tr('Flughafen', 'Airport') });
          if (out.length >= 6) break;
        }
      }
      return out;
    },
  };
}
