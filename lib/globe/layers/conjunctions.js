// Annäherungen zwischen Objekten im Erdorbit (CelesTrak SOCRATES Plus): die kritischsten Begegnungen
// der nächsten Tage. Der Ort der Begegnung wird im Browser mit SGP4 aus genau den Bahnelementen
// gerechnet, mit denen SOCRATES gearbeitet hat (Abweichung zum gemeldeten Abstand: wenige Meter).
// Beim Auswählen: beide Bahnstücke um den Begegnungszeitpunkt (TCA) und wo die Objekte gerade sind.
import { C, RAD, api, clock, fmtAge } from '../util.js';
import { named } from '../icons.js';
import { tr, num, LOCALE } from '../../i18n.js';

// json2satrec (Bahnelemente im OMM-Format) – Katalognummern ab 100000 gibt es nicht mehr als TLE.
// engine.js reicht es (noch) nicht mit; dann dasselbe Modul direkt laden wie dort, am Bundler vorbei.
const nativeImport = new Function('u', 'return import(u)');
async function loadJson2satrec(sgp4) {
  if (sgp4.json2satrec) return sgp4.json2satrec;
  return (await nativeImport('/vendor/satellite/io.js')).json2satrec;
}

export const CONJ_COLORS = { high: '#ff3355', mid: '#ff922b', low: '#ffd43b', min: '#74c0fc' };
const OBJ_COLORS = ['#5ce1ff', '#ff6bd6'];
const ARC_MIN = 12; // Bahnstück ± Minuten um den TCA

const level = (p) => (p >= 0.1 ? 'high' : p >= 0.01 ? 'mid' : p >= 0.001 ? 'low' : 'min');

const icons = new Map();
function conjIcon(color) {
  if (!icons.has(color)) {
    const c = document.createElement('canvas');
    c.width = c.height = 36;
    const g = c.getContext('2d');
    g.shadowColor = color; g.shadowBlur = 6;
    g.strokeStyle = color; g.lineWidth = 2;
    g.beginPath(); g.arc(18, 18, 15, 0, Math.PI * 2); g.stroke();
    // zwei Bahnbögen, die sich in der Mitte kreuzen
    g.lineWidth = 2.4;
    g.beginPath(); g.moveTo(6, 25); g.quadraticCurveTo(18, 4, 30, 23); g.stroke();
    g.beginPath(); g.moveTo(6, 11); g.quadraticCurveTo(18, 32, 30, 13); g.stroke();
    g.shadowBlur = 0;
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(18, 18, 2.6, 0, Math.PI * 2); g.fill();
    icons.set(color, named(c, `conj:${color}`));
  }
  return icons.get(color);
}

const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
export function fmtProb(p) {
  if (!Number.isFinite(p) || p <= 0) return '–';
  if (p >= 0.001) return `${(p * 100).toLocaleString(LOCALE, { maximumFractionDigits: p >= 0.1 ? 0 : 2 })} %`;
  const [m, e] = p.toExponential(1).split('e');
  return `${num(m, 1)}·10${String(Number(e)).replace(/./g, (ch) => SUP[ch] ?? ch)}`;
}
const fmtRange = (km) => (km < 1 ? `${Math.round(km * 1000).toLocaleString(LOCALE)} m` : `${num(km, 2)} km`);
const fmtNum = (v, d) => num(v, d);

// Countdown: „in 2 d 4 h“, „in 3 h 12 min“, „in 4 min 10 s“ – danach „vor …“.
export function fmtIn(ms) {
  if (ms < 0) return fmtAge(-ms);
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `in ${d} d ${h} h`;
  if (h) return `in ${h} h ${m} min`;
  return `in ${m} min ${s % 60} s`;
}

// sgp4: { propagate, gstime, eciToEcf, … } aus satellite.js (siehe engine.js), optional json2satrec.
export function createConjunctions(viewer, sgp4) {
  const { propagate, gstime, eciToEcf } = sgp4;
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const pts = scene.primitives.add(new C.PointPrimitiveCollection());
  const lines = scene.primitives.add(new C.PolylineCollection());
  const items = new Map();
  const state = { on: true, error: null, loaded: false, timer: null, run: null, sourceError: null };
  let json2satrec = null;
  let sel = null; // { id, arcs, objs: [{ pt, lb, rec }], last }

  function ecef(rec, date, out = new C.Cartesian3()) {
    const pv = propagate(rec, date);
    if (!pv || !pv.position || typeof pv.position === 'boolean') return null;
    const e = eciToEcf(pv.position, gstime(date));
    return C.Cartesian3.fromElements(e.x * 1000, e.y * 1000, e.z * 1000, out);
  }

  async function poll() {
    if (!state.on) return; // ausgeschaltet nichts abrufen; beim Einschalten holt setVisible nach
    try {
      json2satrec ??= await loadJson2satrec(sgp4);
      const d = await api('/api/conjunctions');
      const keep = sel?.id ?? null;
      clearSelection();
      bbs.removeAll(); labels.removeAll(); items.clear();
      for (const c of d.list) {
        let ra, rb;
        try { ra = json2satrec(c.a.omm); rb = json2satrec(c.b.omm); } catch { continue; }
        if (ra.error || rb.error) continue;
        const date = new Date(c.tca);
        const pa = ecef(ra, date), pb = ecef(rb, date);
        if (!pa || !pb) continue;
        const pos = C.Cartesian3.midpoint(pa, pb, new C.Cartesian3());
        const carto = C.Cartographic.fromCartesian(pos);
        if (!carto) continue;
        const color = CONJ_COLORS[level(c.prob)];
        const ref = { layer: 'conjunctions', id: c.id };
        items.set(c.id, {
          c, pos, ra, rb, alt: carto.height / 1000, lat: carto.latitude / RAD, lon: carto.longitude / RAD,
          calc: C.Cartesian3.distance(pa, pb) / 1000, // nachgerechneter Abstand am TCA, km
          bb: bbs.add({ position: pos, image: conjIcon(color), scaleByDistance: new C.NearFarScalar(5e5, 1.1, 3e7, 0.55), id: ref }),
          lb: labels.add({
            position: pos, text: `${fmtRange(c.range)} · ${fmtProb(c.prob)}`, font: '11px "Cascadia Mono", Consolas, monospace',
            fillColor: C.Color.fromCssColorString(color), outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new C.Cartesian2(16, 0), horizontalOrigin: C.HorizontalOrigin.LEFT,
            distanceDisplayCondition: new C.DistanceDisplayCondition(0, 9e6), id: ref,
          }),
        });
      }
      state.run = d.run;
      state.sourceError = d.error ?? null;
      state.loaded = true;
      state.error = null;
      applyVisibility();
      if (keep && items.has(keep)) drawSelection(keep);
    } catch (err) {
      state.error = err.message;
    }
  }

  function applyVisibility() {
    for (const it of items.values()) it.bb.want = it.lb.want = state.on;
    if (!state.on) clearSelection();
  }

  // ── Auswahl: Bahnstücke ±12 min um den TCA und die Objekte zur aktuellen (Zeitreise-)Zeit ──
  function drawSelection(id) {
    clearSelection();
    const it = items.get(id);
    if (!it || !state.on) return;
    const arcs = [], objs = [];
    [it.ra, it.rb].forEach((rec, k) => {
      const color = C.Color.fromCssColorString(OBJ_COLORS[k]);
      const path = [];
      for (let s = -ARC_MIN * 60; s <= ARC_MIN * 60; s += 15) {
        const p = ecef(rec, new Date(it.c.tca + s * 1000));
        if (p) path.push(p);
      }
      if (path.length > 1) {
        arcs.push(lines.add({ positions: path, width: 2, material: C.Material.fromType('PolylineGlow', { color: color.withAlpha(0.9), glowPower: 0.18 }) }));
      }
      const o = k === 0 ? it.c.a : it.c.b;
      const ref = { layer: 'conjunctions', id };
      const pt = pts.add({ position: it.pos, color, pixelSize: 7, outlineColor: C.Color.BLACK.withAlpha(0.7), outlineWidth: 1, id: ref });
      const lb = labels.add({
        position: it.pos, text: o.name, font: '11px "Cascadia Mono", Consolas, monospace', fillColor: color,
        outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new C.Cartesian2(10, 0), horizontalOrigin: C.HorizontalOrigin.LEFT, id: ref,
      });
      pt.want = lb.want = false;
      objs.push({ pt, lb, rec });
    });
    sel = { id, arcs, objs, last: 0 };
    moveObjects(true);
  }

  function moveObjects(force) {
    if (!sel) return;
    const now = performance.now();
    if (!force && now - sel.last < 250) return;
    sel.last = now;
    const date = new Date(clock.now());
    for (const o of sel.objs) {
      const p = ecef(o.rec, date, o.pos ?? new C.Cartesian3());
      o.pt.want = o.lb.want = Boolean(p);
      if (!p) continue;
      o.pos = p;
      o.pt.position = p;
      o.lb.position = p;
    }
  }

  function clearSelection() {
    if (!sel) return;
    for (const a of sel.arcs) lines.remove(a);
    for (const o of sel.objs) { pts.remove(o.pt); labels.remove(o.lb); }
    sel = null;
  }

  function row(it) {
    const { c } = it;
    return { id: c.id, rank: c.rank, a: c.a.name, b: c.b.name, aId: c.a.id, bId: c.b.id, tca: c.tca, range: c.range, speed: c.speed, prob: c.prob, alt: Math.round(it.alt) };
  }

  return {
    key: 'conjunctions',
    cull: [bbs, labels, pts],
    start() { poll(); state.timer = setInterval(poll, 30 * 60_000); },
    stop() { clearInterval(state.timer); clearSelection(); },
    tick() { moveObjects(false); },
    get state() { return state; },
    setVisible(on) { state.on = on; applyVisibility(); if (on) poll(); },
    get count() { return state.on ? items.size : 0; },
    list: () => [...items.values()].map(row),
    summary: () => ({ on: state.on, loaded: state.loaded, error: state.error, sourceError: state.sourceError, run: state.run, list: [...items.values()].map(row) }),
    selected(id) { drawSelection(id); },
    deselect() { clearSelection(); },
    /** Nach einem Zeitsprung in der Zeitreise die Objekte sofort versetzen. */
    refresh() { moveObjects(true); },
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const { c } = it;
      const dt = c.tca - clock.now();
      const obj = (o) => `${o.name} · NORAD ${o.id}${o.intl ? ` · ${o.intl}` : ''} · ${o.status}`;
      const run = state.run;
      return {
        kind: tr('ANNÄHERUNG', 'CONJUNCTION'),
        title: `${c.a.name} × ${c.b.name}`,
        subtitle: `${tr('Rang', 'Rank')} ${c.rank} · ${fmtIn(dt)} · ${fmtRange(c.range)}`,
        alert: c.prob >= 0.1 && dt > 0 ? tr('HOHE KOLLISIONSWAHRSCHEINLICHKEIT', 'HIGH COLLISION PROBABILITY') : null,
        rows: [
          [tr('Zeitpunkt (TCA)', 'Time (TCA)'), `${new Date(c.tca).toLocaleString(LOCALE)}`],
          ['Countdown', fmtIn(dt)],
          [tr('Mindestabstand', 'Minimum range'), `${fmtRange(c.range)} (${tr('nachgerechnet', 'recomputed')} ${fmtRange(it.calc)})`],
          [tr('Relativgeschw.', 'Relative speed'), `${fmtNum(c.speed, 2)} km/s`],
          [tr('Max. Wahrscheinl.', 'Max. probability'), fmtProb(c.prob)],
          [tr('Verdünnungsschwelle', 'Dilution threshold'), Number.isFinite(c.dilution) ? `${fmtNum(c.dilution, 3)} km` : '–'],
          [tr('Objekt 1', 'Object 1'), obj(c.a)],
          [tr('Objekt 2', 'Object 2'), obj(c.b)],
          [tr('Höhe', 'Altitude'), `${Math.round(it.alt).toLocaleString(LOCALE)} km`],
          [tr('Ort', 'Location'), `${it.lat.toFixed(2)}, ${it.lon.toFixed(2)}`],
          [tr('Bahndaten-Alter', 'Element age'), `${fmtNum(c.a.dse, 1)} d / ${fmtNum(c.b.dse, 1)} d ${tr('bis TCA', 'before TCA')}`],
          [tr('SOCRATES-Lauf', 'SOCRATES run'), run?.start ? `${new Date(run.start).toLocaleString(LOCALE)} – ${new Date(run.stop).toLocaleString(LOCALE)}` : '–'],
        ],
        note: tr('SOCRATES rechnet mit den öffentlichen Bahndaten (GP/SGP4) ohne echte Kovarianz. Die Wahrscheinlichkeit ist der Höchstwert über alle denkbaren Bahnunsicherheiten, kein Erwartungswert. Angedockte Raumschiffe und im Verband fliegende Objekte sind ausgefiltert.',
          'SOCRATES works with the public orbit data (GP/SGP4) without real covariance. The probability is the maximum over all conceivable orbit uncertainties, not an expected value. Docked spacecraft and objects flying in formation are filtered out.'),
        link: `https://celestrak.org/SOCRATES/table-socrates.php?CATNR=${c.a.id},${c.b.id}&ORDER=MINRANGE&MAX=10`,
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const [id, it] of items) {
        if (!it.bb.show) continue;
        yield { layer: 'conjunctions', id, label: `${it.c.a.name} × ${it.c.b.name}`, sub: `${tr('Annäherung', 'Conjunction')} · ${fmtRange(it.c.range)}`, cls: 'event', position: it.pos };
      }
    },
    search(q) {
      const u = q.trim().toUpperCase();
      if (u.length < 2) return [];
      const out = [];
      for (const [id, it] of items) {
        const { a, b } = it.c;
        if (a.name.toUpperCase().includes(u) || b.name.toUpperCase().includes(u) || a.id === u || b.id === u) {
          out.push({ layer: 'conjunctions', id, label: `${a.name} × ${b.name}`, sub: `${tr('Annäherung', 'Conjunction')} · ${new Date(it.c.tca).toLocaleString(LOCALE)}` });
          if (out.length >= 6) break;
        }
      }
      return out;
    },
  };
}
