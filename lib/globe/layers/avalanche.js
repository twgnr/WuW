// Lawinenwarnungen der europäischen Lawinenwarndienste (EAWS) als Flächen: je Kleinregion die
// höchste Gefahrenstufe des Tages in den offiziellen EAWS-Farben. Der ausführliche Bericht
// (Höhengrenze, Lawinenprobleme mit Expositionen, Text) wird erst für die ausgewählte Region geladen.
// Außerhalb der Saison gibt es keine Berichte – die Ebene bleibt dann leer und sagt das.
import { C, api, fmtAge } from '../util.js';
import { EN, LOCALE, tr } from '../../i18n.js';

export const EAWS_COLORS = { 1: '#ccff66', 2: '#ffff00', 3: '#ff9900', 4: '#ff0000', 5: '#000000' };
export const EAWS_LEVELS = {
  1: tr('gering', 'low'), 2: tr('mäßig', 'moderate'), 3: tr('erheblich', 'considerable'), 4: tr('groß', 'high'), 5: tr('sehr groß', 'very high'),
  0: tr('kein Schnee', 'no snow'), '-1': tr('keine Einstufung', 'no rating'),
};
const PROBLEMS = {
  new_snow: tr('Neuschnee', 'New snow'), wind_slab: tr('Triebschnee', 'Wind slab'), persistent_weak_layers: tr('Altschnee', 'Persistent weak layers'),
  wet_snow: tr('Nassschnee', 'Wet snow'), gliding_snow: tr('Gleitschnee', 'Gliding snow'), cornices: tr('Wechten', 'Cornices'),
  favourable_situation: tr('Günstige Situation', 'Favorable situation'),
  no_distinct_avalanche_problem: tr('Kein ausgeprägtes Lawinenproblem', 'No distinct avalanche problem'),
};
const ASPECTS = EN
  ? { N: 'N', NE: 'NE', E: 'E', SE: 'SE', S: 'S', SW: 'SW', W: 'W', NW: 'NW' }
  : { N: 'N', NE: 'NO', E: 'O', SE: 'SO', S: 'S', SW: 'SW', W: 'W', NW: 'NW' };
const ASPECT_ORDER = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const TENDENCY = { increasing: tr('steigend', 'increasing'), steady: tr('gleichbleibend', 'steady'), decreasing: tr('fallend', 'decreasing') };
const PERIODS = { earlier: tr('Vormittag', 'Morning'), later: tr('Nachmittag', 'Afternoon') };

const levelText = (v) => (v == null ? '–' : v >= 1 ? `${v} – ${EAWS_LEVELS[v]}` : EAWS_LEVELS[v] ?? '–');
const elev = (b) => (b == null ? null : /^\d+$/.test(String(b)) ? `${Number(b).toLocaleString(LOCALE)} m` : b === 'treeline' ? tr('Waldgrenze', 'treeline') : String(b));
const range = (lo, hi) => (lo && hi ? tr(`${elev(lo)} bis ${elev(hi)}`, `${elev(lo)} to ${elev(hi)}`)
  : lo ? tr(`oberhalb ${elev(lo)}`, `above ${elev(lo)}`) : hi ? tr(`unterhalb ${elev(hi)}`, `below ${elev(hi)}`) : null);
const fmtTime = (t) => (t ? new Date(t).toLocaleString(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–');
const fmtDay = (d) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : '–');

// Mittelpunkt der größten Fläche (für Auswahl und Kamera)
function anchor(polys) {
  let best = null, size = -1;
  for (const poly of polys) {
    let w = 180, e = -180, s = 90, n = -90;
    for (const [lon, lat] of poly[0]) { w = Math.min(w, lon); e = Math.max(e, lon); s = Math.min(s, lat); n = Math.max(n, lat); }
    const a = (e - w) * (n - s);
    if (a > size) { size = a; best = [(w + e) / 2, (s + n) / 2]; }
  }
  return best ?? [11, 47];
}

export function createAvalanche(viewer) {
  const scene = viewer.scene;
  let fills = null;
  let lines = null;
  let shapes = null; // id → { name, polys, pos }
  let rows = new Map(); // id → [id, max, oben, unten, vm, nm, tag, probleme]
  let day = null;
  let stamp = '';
  const details = new Map(); // id → Bericht | { loading } | { failed }
  let selectedId = null;
  const state = { on: false, error: null, timer: null, loaded: false, note: null };

  function clear() {
    if (fills) { scene.primitives.remove(fills); fills = null; }
    if (lines) { scene.primitives.remove(lines); lines = null; }
  }

  const rated = () => [...rows.values()].filter((r) => r[1] >= 1 && shapes?.has(r[0]));

  function draw() {
    clear();
    const list = rated().sort((a, b) => a[1] - b[1]);
    if (!state.on || !list.length) return;
    const fi = [], li = [];
    for (const r of list) {
      const sh = shapes.get(r[0]);
      const lv = r[1];
      const fill = C.Color.fromCssColorString(EAWS_COLORS[lv]).withAlpha(lv === 5 ? 0.6 : lv === 1 ? 0.3 : 0.42);
      // Stufe 5 offiziell rot-schwarz kariert – hier schwarze Fläche mit kräftigem rotem Rand
      const edge = lv === 5 ? C.Color.fromCssColorString('#ff0000') : C.Color.fromCssColorString(EAWS_COLORS[lv]).withAlpha(0.85);
      for (const poly of sh.polys) {
        const [outer, ...holes] = poly.map((ring) => C.Cartesian3.fromDegreesArray(ring.flat()));
        fi.push(new C.GeometryInstance({
          id: { layer: 'avalanche', id: r[0] },
          geometry: new C.PolygonGeometry({ polygonHierarchy: new C.PolygonHierarchy(outer, holes.map((h) => new C.PolygonHierarchy(h))) }),
          attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(fill) },
        }));
        li.push(new C.GeometryInstance({
          geometry: new C.GroundPolylineGeometry({ positions: outer, width: lv >= 4 ? 2.5 : 1.2 }),
          attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(edge) },
        }));
      }
    }
    fills = scene.primitives.add(new C.GroundPrimitive({
      geometryInstances: fi, appearance: new C.PerInstanceColorAppearance({ flat: true, translucent: true }), asynchronous: true,
    }));
    lines = scene.primitives.add(new C.GroundPolylinePrimitive({
      geometryInstances: li, appearance: new C.PolylineColorAppearance(), asynchronous: true, allowPicking: false,
    }));
  }

  async function loadShapes() {
    if (shapes) return;
    const list = await api('/api/avalanche/regions');
    const m = new Map();
    for (const r of list) {
      const [lon, lat] = anchor(r.polys);
      m.set(r.id, { name: r.name, polys: r.polys, pos: C.Cartesian3.fromDegrees(lon, lat, 0) });
    }
    shapes = m;
  }

  async function poll() {
    if (!state.on) return;
    try {
      const [over] = await Promise.all([api('/api/avalanche'), loadShapes()]);
      rows = new Map((over.regions ?? []).map((r) => [r[0], r]));
      day = over.day ?? null;
      state.loaded = true;
      state.error = null;
      const n = rated().length;
      state.note = n ? null : tr('Keine Lawinenberichte für heute – außerhalb der Saison oder noch nicht veröffentlicht.', 'No avalanche bulletins for today – out of season or not yet published.');
      const k = `${day}|${rated().map((r) => `${r[0]}:${r[1]}`).join(',')}`;
      if (k !== stamp || !fills) { stamp = k; details.clear(); draw(); }
    } catch (err) {
      state.error = err.message;
    }
  }

  function setVisible(on) {
    state.on = on;
    clearInterval(state.timer);
    if (on) { stamp = ''; poll(); state.timer = setInterval(poll, 30 * 60_000); } else clear();
  }

  function detail(id) {
    if (!details.has(id)) {
      details.set(id, { loading: true });
      api(`/api/avalanche/bulletin?region=${encodeURIComponent(id)}`).then((d) => details.set(id, d)).catch(() => details.set(id, { failed: true }));
    }
    return details.get(id);
  }

  const nameOf = (id) => shapes?.get(id)?.name ?? id;

  function info(id) {
    const r = rows.get(id);
    const sh = shapes?.get(id);
    if (!r || !sh) return null;
    const [, max, hi, lo, am, pm, rday, probs] = r;
    const d = id === selectedId ? detail(id) : details.get(id);
    const ok = d && !d.loading && !d.failed && !d.missing;
    // Höhengrenze aus dem Bericht (die Stufe mit Untergrenze bzw. Obergrenze)
    const split = ok ? d.ratings.find((x) => x.lo || x.hi) : null;
    const boundary = split ? elev(split.lo ?? split.hi) : null;
    const rowsOut = [[tr('Gefahrenstufe', 'Danger level'), levelText(max)]];
    if (hi != null && lo != null && hi !== lo) {
      rowsOut.push([boundary ? tr(`Oberhalb ${boundary}`, `Above ${boundary}`) : tr('Oberhalb Höhengrenze', 'Above elevation boundary'), levelText(hi)]);
      rowsOut.push([boundary ? tr(`Unterhalb ${boundary}`, `Below ${boundary}`) : tr('Unterhalb Höhengrenze', 'Below elevation boundary'), levelText(lo)]);
    }
    if (am != null && pm != null && am !== pm) rowsOut.push([PERIODS.earlier, levelText(am)], [PERIODS.later, levelText(pm)]);
    if (ok && d.problems.length) {
      for (const p of d.problems) {
        const asp = ASPECT_ORDER.filter((a) => p.aspects.includes(a)).map((a) => ASPECTS[a]);
        const parts = [
          range(p.lo, p.hi),
          asp.length === 8 ? tr('alle Expositionen', 'all aspects') : asp.length ? asp.join(' ') : null,
          p.size ? tr(`Größe ${p.size}`, `size ${p.size}`) : null,
          PERIODS[p.period] ?? null,
        ].filter(Boolean);
        rowsOut.push([PROBLEMS[p.type] ?? p.type, parts.join(' · ') || '–']);
      }
    } else if (probs?.length) {
      rowsOut.push([tr('Lawinenprobleme', 'Avalanche problems'), probs.map((p) => PROBLEMS[p] ?? p).join(', ')]);
    }
    if (ok && d.from && d.to) rowsOut.push([tr('Gültig', 'Valid'), `${fmtTime(d.from)} – ${fmtTime(d.to)}`]);
    else rowsOut.push([tr('Gültig für', 'Valid for'), fmtDay(rday)]);
    if (ok && d.published) rowsOut.push([tr('Ausgegeben', 'Issued'), `${fmtTime(d.published)} (${fmtAge(Date.now() - d.published)})${d.unscheduled ? tr(' · außerplanmäßig', ' · unscheduled') : ''}`]);
    if (ok && d.tendency) rowsOut.push([tr('Tendenz', 'Tendency'), TENDENCY[d.tendency] ?? d.tendency]);
    rowsOut.push([tr('Warndienst', 'Warning service'), ok && d.provider?.name ? d.provider.name : d?.loading ? tr('wird geladen …', 'loading …') : '–']);
    rowsOut.push([tr('Region', 'Region'), id]);
    const text = ok ? [d.highlights, d.activity, d.snowpack].filter((t, i, a) => t && a.indexOf(t) === i).join('\n\n') : '';
    return {
      kind: tr('LAWINENWARNUNG', 'AVALANCHE WARNING'),
      title: sh.name,
      subtitle: `${tr('Stufe', 'Level')} ${levelText(max)}${ok && d.provider?.name ? ` · ${d.provider.name}` : ''}`,
      alert: max === 5 ? tr('SEHR GROSSE LAWINENGEFAHR', 'VERY HIGH AVALANCHE DANGER') : max === 4 ? tr('GROSSE LAWINENGEFAHR', 'HIGH AVALANCHE DANGER') : null,
      rows: rowsOut,
      note: [text || (d?.loading ? tr('Bericht wird geladen …', 'Loading bulletin …') : null), tr(
        `Quelle: Lawinenwarndienste der EAWS über avalanche.report${ok && d.lang && d.lang !== 'de' ? ` (Bericht in Originalsprache: ${d.lang})` : ''}; Regionsgrenzen: EAWS Regions.`,
        `Source: EAWS avalanche warning services via avalanche.report${ok && d.lang && d.lang !== 'en' ? ` (bulletin in original language: ${d.lang})` : ''}; region boundaries: EAWS Regions.`,
      )]
        .filter(Boolean).join('\n\n'),
      link: ok && d.provider?.website ? d.provider.website : 'https://www.avalanches.org/',
      position: sh.pos,
    };
  }

  return {
    key: 'avalanche',
    start() {},
    stop() { clearInterval(state.timer); clear(); },
    tick() {},
    get state() { return state; },
    setVisible,
    /** Zahl der Kleinregionen mit Gefahrenstufe 1–5 */
    get count() { return state.on ? rated().length : 0; },
    summary() {
      const by = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
      for (const r of rated()) by[r[1]]++;
      return { on: state.on, loaded: state.loaded, error: state.error, note: state.note, day, rated: rated().length, levels: by };
    },
    list: () => rated().map((r) => ({ id: r[0], name: nameOf(r[0]), level: r[1] })),
    position: (id) => shapes?.get(id)?.pos ?? null,
    selected(id) { selectedId = id; },
    deselect() { selectedId = null; },
    info,
    *objects() {
      if (!state.on || !shapes) return;
      // Nur ab Stufe 3 – sonst wären es Hunderte Flächen in der Zielerfassung
      for (const r of rated()) if (r[1] >= 3) yield { layer: 'avalanche', id: r[0], label: nameOf(r[0]), sub: tr(`Lawinen · Stufe ${r[1]}`, `Avalanches · level ${r[1]}`), cls: 'event', position: shapes.get(r[0]).pos };
    },
    search(q) {
      const u = q.trim().toLowerCase();
      if (!state.on || u.length < 3 || !shapes) return [];
      return rated().filter((r) => nameOf(r[0]).toLowerCase().includes(u)).slice(0, 5)
        .map((r) => ({ layer: 'avalanche', id: r[0], label: nameOf(r[0]), sub: tr(`Lawinengefahr · Stufe ${levelText(r[1])}`, `Avalanche danger · level ${levelText(r[1])}`) }));
    },
  };
}
