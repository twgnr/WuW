// Seewarnungen und Piraterie (NGA Maritime Safety Information), zwei Ebenen in einer Datei:
// - navwarn: gültige Navigationswarnungen (NAVAREA IV/XII, HYDROLANT, HYDROPAC, HYDROARC) mit der aus
//   dem Text gelesenen Lage: Flächen, Linien, Kreise, Punkte. Raketenstarts, Weltraumschrott,
//   Schießgebiete und Minen sind hervorgehoben (kräftige Fläche, Beschriftung, immer sichtbar).
// - asam: Überfälle auf Schiffe der letzten zwölf Monate als Punkte, Farbe nach Art des Vorfalls.
// Getrennt, weil das eine der aktuelle Verkehrshinweis ist und das andere ein Jahresrückblick
// zur Sicherheitslage – beides will man unabhängig ein- und ausschalten.
import { C, api, fmtAge, destination } from '../util.js';
import { named } from '../icons.js';
import { tr, LOCALE } from '../../i18n.js';

const fmtTime = (t) => (t ? new Date(t).toLocaleString(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC' : '–');
const fmtDate = (t) => (t ? new Date(t).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }) : '–');
const cap = (s) => String(s ?? '').toLowerCase().replace(/(^|[\s/(-])(\p{L})/gu, (m) => m.toUpperCase());

// ───────────────────────── Arten ─────────────────────────

export const NAVWARN_CATS = {
  rocket: { name: tr('Raketenstart/-stufen', 'Rocket launch/stages'), color: '#ff4757', alert: tr('RAKETEN-SPERRGEBIET', 'ROCKET HAZARD AREA'), notable: true },
  debris: { name: tr('Weltraumschrott', 'Space debris'), color: '#cc5de8', alert: tr('WELTRAUMSCHROTT', 'SPACE DEBRIS'), notable: true },
  gunnery: { name: tr('Schießübung/Manöver', 'Gunnery/exercises'), color: '#ff922b', alert: tr('SCHIESSGEBIET', 'FIRING AREA'), notable: true },
  mines: { name: tr('Minen/Kampfmittel', 'Mines/ordnance'), color: '#fab005', alert: tr('MINENGEFAHR', 'MINE DANGER'), notable: true },
  security: { name: tr('Sicherheitslage', 'Security'), color: '#ff6b6b', alert: tr('SICHERHEITSWARNUNG', 'SECURITY WARNING'), notable: true },
  hazops: { name: tr('Gefährliche Vorgänge', 'Hazardous operations'), color: '#ffa8a8', alert: null, notable: true },
  restrict: { name: tr('Sperr-/Schutzgebiet', 'Restricted/protected area'), color: '#f783ac', alert: null, notable: false },
  gnss: { name: tr('GNSS-Störung', 'GNSS interference'), color: '#20c997', alert: tr('GNSS-STÖRUNG', 'GNSS INTERFERENCE'), notable: true },
  sar: { name: tr('Seenot/Suche', 'Distress/search'), color: '#4dabf7', alert: null, notable: false },
  hazard: { name: tr('Hindernis/Treibgut', 'Obstruction/drifting object'), color: '#ffe066', alert: null, notable: false },
  ops: { name: tr('Arbeiten (Kabel, Vermessung …)', 'Operations (cables, surveys …)'), color: '#91a7ff', alert: null, notable: false },
  aton: { name: tr('Seezeichen', 'Aids to navigation'), color: '#69db7c', alert: null, notable: false },
  comms: { name: tr('Funkdienst', 'Radio services'), color: '#a5d8ff', alert: null, notable: false },
  other: { name: tr('Sonstiges', 'Other'), color: '#adb5bd', alert: null, notable: false },
};
const catOf = (w) => NAVWARN_CATS[w.cat] ?? NAVWARN_CATS.other;
// Beschriftung am Globus für die hervorgehobenen Arten
const SHORT = tr(
  { rocket: 'RAKETE', debris: 'WELTRAUMSCHROTT', gunnery: 'SCHIESSGEBIET', mines: 'MINEN', security: 'SICHERHEIT', hazops: 'GEFAHR', gnss: 'GNSS' },
  { rocket: 'ROCKET', debris: 'SPACE DEBRIS', gunnery: 'FIRING AREA', mines: 'MINES', security: 'SECURITY', hazops: 'HAZARD', gnss: 'GNSS' },
);

export const ASAM_KINDS = {
  hijack: { name: tr('Entführung/Kaperung', 'Hijacking/kidnapping'), color: '#ff1f5a' },
  attack: { name: tr('Angriff/Beschuss', 'Attack/gunfire'), color: '#ff6b1a' },
  boarding: { name: tr('Überfall/Diebstahl an Bord', 'Boarding/robbery'), color: '#ffc53d' },
  approach: { name: tr('Verdächtige Annäherung', 'Suspicious approach'), color: '#8ce99a' },
  other: { name: tr('Sonstiger Vorfall', 'Other incident'), color: '#ced4da' },
};

// ───────────────────────── Symbole ─────────────────────────

const iconCache = new Map();
function makeIcon(key, size, draw) {
  if (iconCache.has(key)) return iconCache.get(key);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  iconCache.set(key, named(c, key));
  return c;
}

// Plakette in der Farbe der Art (hervorgehobene als Raute, übrige rund) mit weißem Zeichen
function catIcon(cat) {
  const def = NAVWARN_CATS[cat] ?? NAVWARN_CATS.other;
  return makeIcon(`navwarn:${cat}`, def.notable ? 30 : 22, (g, s) => {
    const h = s / 2;
    g.translate(h, h);
    g.beginPath();
    if (def.notable) { g.moveTo(0, -h + 1); g.lineTo(h - 1, 0); g.lineTo(0, h - 1); g.lineTo(-h + 1, 0); g.closePath(); }
    else g.arc(0, 0, h - 1.5, 0, Math.PI * 2);
    g.shadowColor = def.color; g.shadowBlur = def.notable ? 6 : 3;
    g.fillStyle = def.color; g.fill();
    g.shadowBlur = 0;
    g.lineWidth = 1.4; g.strokeStyle = 'rgba(0,0,0,0.85)'; g.stroke();
    g.fillStyle = g.strokeStyle = 'rgba(0,0,0,0.85)';
    g.lineWidth = 1.8; g.lineCap = 'round';
    const k = s / 30;
    g.scale(k, k);
    if (cat === 'rocket') {
      g.beginPath(); g.moveTo(0, -9); g.quadraticCurveTo(4, -4, 3, 4); g.lineTo(5, 8); g.lineTo(-5, 8); g.lineTo(-3, 4); g.quadraticCurveTo(-4, -4, 0, -9); g.fill();
    } else if (cat === 'debris') {
      for (const [x, y, r] of [[-4, -4, 2.2], [3, -1, 1.8], [-1, 4, 2.4], [5, 6, 1.4]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
      g.beginPath(); g.moveTo(-8, -8); g.lineTo(-5.5, -5.5); g.moveTo(1, -4); g.lineTo(2, -2.5); g.stroke();
    } else if (cat === 'gunnery') {
      g.beginPath(); g.arc(0, 0, 5.5, 0, 7); g.moveTo(0, -9); g.lineTo(0, 9); g.moveTo(-9, 0); g.lineTo(9, 0); g.stroke();
    } else if (cat === 'mines') {
      g.beginPath(); g.arc(0, 0, 4.5, 0, 7); g.fill();
      for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; g.beginPath(); g.moveTo(Math.cos(a) * 4, Math.sin(a) * 4); g.lineTo(Math.cos(a) * 7.5, Math.sin(a) * 7.5); g.stroke(); }
    } else if (cat === 'gnss') {
      for (const r of [3, 6.5]) { g.beginPath(); g.arc(-3, 3, r, -Math.PI / 2, 0); g.stroke(); }
      g.beginPath(); g.arc(-3, 3, 1.6, 0, 7); g.fill();
      g.beginPath(); g.moveTo(3, -7); g.lineTo(7, -3); g.stroke();
    } else if (cat === 'sar') {
      g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 5, 0, 7); g.stroke();
    } else if (cat === 'restrict') {
      g.lineWidth = 3; g.beginPath(); g.moveTo(-5, 0); g.lineTo(5, 0); g.stroke();
    } else if (cat === 'aton') {
      g.beginPath(); g.moveTo(0, -6); g.lineTo(3, 3); g.lineTo(-3, 3); g.closePath(); g.fill();
      g.beginPath(); g.moveTo(-5, 5); g.lineTo(5, 5); g.stroke();
    } else if (cat === 'comms') {
      for (const r of [3, 6]) { g.beginPath(); g.arc(0, 4, r, -Math.PI * 0.8, -Math.PI * 0.2); g.stroke(); }
    } else if (cat === 'ops') {
      g.beginPath(); g.rect(-4, -4, 8, 8); g.fill();
    } else if (cat === 'other') {
      g.beginPath(); g.arc(0, 0, 2.5, 0, 7); g.fill();
    } else {
      // Ausrufezeichen: Sicherheit, Gefahr, Hindernis
      g.lineWidth = 2.6; g.beginPath(); g.moveTo(0, -7); g.lineTo(0, 2); g.stroke();
      g.beginPath(); g.arc(0, 6.5, 1.6, 0, 7); g.fill();
    }
  });
}

// Überfall auf ein Schiff: Schiffsrumpf im Warnring, Farbe nach Art
function asamIcon(kind) {
  const col = ASAM_KINDS[kind]?.color ?? ASAM_KINDS.other.color;
  return makeIcon(`asam:${kind}`, 28, (g) => {
    g.translate(14, 14);
    g.beginPath(); g.arc(0, 0, 12, 0, Math.PI * 2);
    g.fillStyle = 'rgba(0,0,0,0.6)'; g.fill();
    g.shadowColor = col; g.shadowBlur = 6;
    g.lineWidth = 2.4; g.strokeStyle = col; g.stroke();
    g.shadowBlur = 0;
    g.fillStyle = col;
    // Rumpf und Aufbau
    g.beginPath(); g.moveTo(-8, 1); g.lineTo(8, 1); g.lineTo(5, 6); g.lineTo(-5, 6); g.closePath(); g.fill();
    g.fillRect(-3, -3, 5, 4);
    // Enterhaken bzw. Blitz über dem Schiff
    g.lineWidth = 1.8; g.strokeStyle = '#fff'; g.lineCap = 'round';
    g.beginPath(); g.moveTo(5, -9); g.lineTo(3, -4); g.lineTo(6, -4); g.lineTo(4, 0); g.stroke();
  });
}

// ───────────────────────── Geometrie ─────────────────────────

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

const wrap = (lon) => ((lon + 540) % 360) - 180;

// Bezugspunkt einer Warnung: größte Fläche, sonst Kreis, Linienmitte, erster Punkt
function anchor(w) {
  let best = null, size = -1;
  for (const ring of w.polys) {
    let we = Infinity, e = -Infinity, s = 90, n = -90;
    for (const [lon, lat] of ring) { we = Math.min(we, lon); e = Math.max(e, lon); s = Math.min(s, lat); n = Math.max(n, lat); }
    const a = (e - we) * (n - s);
    if (a > size) { size = a; best = [(we + e) / 2, (s + n) / 2]; }
  }
  if (!best && w.circles.length) best = w.circles[0];
  if (!best && w.lines.length) best = w.lines[0][Math.floor(w.lines[0].length / 2)];
  if (!best && w.points.length) best = w.points[0];
  return best ? [wrap(best[0]), best[1]] : null;
}

function geoSummary(w) {
  const parts = [];
  const n = (k, one, many) => { if (k) parts.push(`${k} ${k === 1 ? one : many}`); };
  n(w.polys.length, tr('Fläche', 'area'), tr('Flächen', 'areas'));
  n(w.circles.length, tr('Kreis', 'circle'), tr('Kreise', 'circles'));
  n(w.lines.length, tr('Linie', 'line'), tr('Linien', 'lines'));
  n(w.points.length, tr('Punkt', 'point'), tr('Punkte', 'points'));
  return parts.join(', ') || '–';
}

// ───────────────────────── Seewarnungen ─────────────────────────

export function createNavWarnings(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  let fills = null, lines = null;
  let data = { list: [], skipped: 0, via: null, asOf: null };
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
    const fi = [], li = [];
    // Unauffällige zuerst, hervorgehobene zuletzt (liegen oben)
    const order = [...list].sort((a, b) => Number(catOf(a).notable) - Number(catOf(b).notable));
    for (const w of order) {
      const it = items.get(w.id);
      if (!it) continue;
      const def = catOf(w);
      const id = { layer: 'navwarn', id: w.id };
      const col = C.Color.fromCssColorString(def.color);
      const fillA = def.notable ? 0.3 : 0.15;
      const width = def.notable ? 2.4 : 1.3;
      const rings = [...w.polys, ...w.circles.map(([lon, lat, r]) => circleRing(lon, lat, r))];
      for (const ring of rings) {
        try {
          const outer = C.Cartesian3.fromDegreesArray(ring.flat());
          fi.push(new C.GeometryInstance({
            id, geometry: new C.PolygonGeometry({ polygonHierarchy: new C.PolygonHierarchy(outer) }),
            attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(col.withAlpha(fillA)) },
          }));
          li.push(new C.GeometryInstance({
            id, geometry: new C.GroundPolylineGeometry({ positions: [...outer, outer[0]], width }),
            attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(col.withAlpha(0.9)) },
          }));
        } catch { /* ungültige Fläche */ }
      }
      for (const line of w.lines) {
        try {
          li.push(new C.GeometryInstance({
            id, geometry: new C.GroundPolylineGeometry({ positions: C.Cartesian3.fromDegreesArray(line.flat()), width: width + 0.8 }),
            attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(col.withAlpha(0.95)) },
          }));
        } catch { /* ungültige Linie */ }
      }
      // Symbol an jedem Einzelpunkt; bei Flächen, Kreisen und Linien eines am Bezugspunkt,
      // damit auch kleine Gebiete aus der Ferne auffallen.
      const spots = w.points.length ? w.points.map(([lon, lat]) => C.Cartesian3.fromDegrees(wrap(lon), lat, 0)) : [];
      if (w.polys.length || w.circles.length || w.lines.length) spots.push(it.pos);
      // Unauffällige Arten erst beim Heranzoomen, sonst wäre die Weltkarte übersät
      const ddc = def.notable ? undefined : new C.DistanceDisplayCondition(0, 7e6);
      for (const pos of spots) {
        const bb = bbs.add({
          position: pos, image: catIcon(w.cat), id, distanceDisplayCondition: ddc,
          scaleByDistance: new C.NearFarScalar(1e5, 1.1, 1.5e7, def.notable ? 0.7 : 0.5),
        });
        bb.want = state.on;
      }
      if (def.notable && SHORT[w.cat]) {
        const lb = labels.add({
          position: it.pos, text: SHORT[w.cat], font: 'bold 11px "Cascadia Mono", Consolas, monospace',
          fillColor: col, outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new C.Cartesian2(17, 0), horizontalOrigin: C.HorizontalOrigin.LEFT, verticalOrigin: C.VerticalOrigin.CENTER,
          distanceDisplayCondition: new C.DistanceDisplayCondition(0, 9e6), id,
        });
        lb.want = state.on;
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

  // Aufgehobene (Ablaufzeit im Text) und beendete Wirkzeiten herausnehmen
  function refresh() {
    const now = Date.now();
    list = data.list.filter((w) => !(w.cancel && w.cancel < now) && !(w.to && w.to < now - 3600_000));
    items.clear();
    for (const w of list) {
      const a = anchor(w);
      if (a) items.set(w.id, { w, lon: a[0], lat: a[1], pos: C.Cartesian3.fromDegrees(a[0], a[1], 0) });
    }
    const k = list.map((w) => w.id).join('|');
    if (k !== stamp) { stamp = k; draw(); }
  }

  async function poll() {
    if (!state.on) return;
    try {
      data = await api('/api/navwarn');
      state.loaded = true; state.error = null; state.last = Date.now();
      refresh();
    } catch (err) {
      state.error = err.message;
    }
  }

  const label = (w) => `${catOf(w).name}${w.region?.length ? ` · ${cap(w.region.at(-1))}` : ''}`;

  return {
    key: 'navwarn',
    cull: [bbs, labels],
    start() {
      state.timer = setInterval(() => {
        if (!state.on) return;
        if (Date.now() - state.last >= 30 * 60_000) poll(); else refresh();
      }, 5 * 60_000);
      poll();
    },
    stop() { clearInterval(state.timer); clearAreas(); bbs.removeAll(); labels.removeAll(); },
    tick() {},
    get state() { return state; },
    setVisible(on) {
      state.on = on;
      applyVisibility();
      if (on && Date.now() - state.last >= 30 * 60_000) poll();
    },
    get count() { return state.on ? list.length : 0; },
    list: () => list,
    /** Zahl je Art, Quelle und Stand (Panel). */
    summary() {
      const by = {};
      for (const w of list) by[w.cat] = (by[w.cat] ?? 0) + 1;
      return {
        on: state.on, loaded: state.loaded, error: state.error, total: list.length, skipped: data.skipped ?? 0,
        via: data.via, asOf: data.asOf,
        cats: Object.entries(NAVWARN_CATS).map(([key, c]) => ({ key, name: c.name, color: c.color, notable: c.notable, n: by[key] ?? 0 })),
      };
    },
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const w = it.w;
      const def = catOf(w);
      return {
        kind: `${tr('SEEWARNUNG', 'NAV WARNING')} · ${w.area}`,
        title: label(w),
        subtitle: `${w.id} · ${cap(w.title)}`,
        alert: def.alert,
        rows: [
          [tr('Art', 'Type'), def.name],
          [tr('Meldung', 'Message'), w.id],
          ...(w.region?.length ? [[tr('Gebiet', 'Region'), w.region.map(cap).join(' · ')]] : []),
          [tr('Ausgegeben', 'Issued'), w.issued ? `${fmtTime(w.issued)} (${fmtAge(Date.now() - w.issued)})` : '–'],
          ...(w.from || w.to ? [[tr('Wirkzeit', 'In effect'), `${fmtTime(w.from)} – ${fmtTime(w.to)}`]] : []),
          ...(w.cancel ? [[tr('Aufgehoben ab', 'Cancelled at'), fmtTime(w.cancel)]] : []),
          [tr('Lage', 'Geometry'), geoSummary(w)],
          ['Position', `${it.lat.toFixed(3)}, ${it.lon.toFixed(3)}`],
          ...(data.via === 'daily' && data.asOf ? [[tr('Stand', 'As of'), tr(`NGA-Tagesübersicht vom ${fmtTime(data.asOf)}`, `NGA daily memorandum of ${fmtTime(data.asOf)}`)]] : []),
        ],
        note: `${w.text}\n\n${tr('Quelle: NGA Maritime Safety Information (gemeinfrei). Die Lage wurde maschinell aus dem Text gelesen – maßgeblich ist der Wortlaut der Warnung. Nicht für die Navigation.', 'Source: NGA Maritime Safety Information (public domain). The location was parsed automatically from the text – the wording of the warning is authoritative. Not for navigation.')}`,
        link: 'https://msi.nga.mil/NavWarnings',
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const [id, it] of items) yield { layer: 'navwarn', id, label: label(it.w), sub: `${it.w.id} · ${it.w.title}`, cls: 'event', position: it.pos };
    },
    search(q) {
      const u = q.trim().toLowerCase();
      if (u.length < 3) return [];
      return list.filter((w) => [w.id, w.title, catOf(w).name, ...(w.region ?? [])].some((t) => String(t ?? '').toLowerCase().includes(u))).slice(0, 5)
        .map((w) => ({ layer: 'navwarn', id: w.id, label: label(w), sub: `${tr('Seewarnung', 'Nav warning')} · ${w.id}` }));
    },
  };
}

// ───────────────────────── Piraterie (ASAM) ─────────────────────────

const RECENT = 90 * 86400_000;

// „MALAYSIA: On 7 September …“ – Land bzw. Seegebiet steht vor dem Doppelpunkt
const placeOf = (a) => a.text.match(/^([A-Z][A-Z .,'()/-]{2,40}):/)?.[1]?.trim() ?? null;

export function createAsam(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  bbs.wbStatic = true; // feste Orte: Horizontprüfung nur bei Kamerabewegung oder Änderung
  let data = { list: [], asOf: null, stale: false };
  const items = new Map();
  const state = { on: false, error: null, loaded: false, timer: null, last: 0 };

  function draw() {
    bbs.removeAll(); items.clear();
    const now = Date.now();
    // Ältere zuerst: die jüngsten liegen oben
    for (const a of [...data.list].sort((x, y) => x.time - y.time)) {
      const pos = C.Cartesian3.fromDegrees(a.lon, a.lat, 0);
      const recent = now - a.time < RECENT;
      const bb = bbs.add({
        position: pos, image: asamIcon(a.kind), id: { layer: 'asam', id: a.id },
        color: recent ? C.Color.WHITE : C.Color.WHITE.withAlpha(0.7),
        scaleByDistance: new C.NearFarScalar(1e5, recent ? 1.1 : 0.85, 1.5e7, recent ? 0.6 : 0.42),
      });
      bb.want = state.on;
      items.set(a.id, { a, pos, place: placeOf(a) });
    }
    bbs.wbDirty = true;
  }

  function applyVisibility() {
    for (let i = 0; i < bbs.length; i++) bbs.get(i).want = state.on;
    bbs.wbDirty = true;
  }

  async function poll() {
    if (!state.on) return;
    try {
      data = await api('/api/asam');
      state.loaded = true; state.error = data.stale ? tr('NGA nicht erreichbar – letzter gespeicherter Stand', 'NGA unreachable – last saved data') : null; state.last = Date.now();
      draw();
    } catch (err) {
      state.error = err.message;
    }
  }

  const label = (it) => `${ASAM_KINDS[it.a.kind]?.name ?? tr('Vorfall', 'Incident')}${it.place ? ` · ${cap(it.place)}` : ''}`;

  return {
    key: 'asam',
    cull: [bbs],
    start() {
      state.timer = setInterval(() => { if (state.on && Date.now() - state.last >= 6 * 60 * 60_000) poll(); }, 30 * 60_000);
      poll();
    },
    stop() { clearInterval(state.timer); bbs.removeAll(); },
    tick() {},
    get state() { return state; },
    setVisible(on) {
      state.on = on;
      applyVisibility();
      if (on && Date.now() - state.last >= 6 * 60 * 60_000) poll();
    },
    get count() { return state.on ? items.size : 0; },
    list: () => data.list,
    /** Zahl je Art, davon in den letzten 90 Tagen (Panel). */
    summary() {
      const now = Date.now();
      return {
        on: state.on, loaded: state.loaded, error: state.error, total: data.list.length, asOf: data.asOf, stale: data.stale,
        recent: data.list.filter((a) => now - a.time < RECENT).length,
        kinds: Object.entries(ASAM_KINDS).map(([key, k]) => ({ key, ...k, n: data.list.filter((a) => a.kind === key).length })),
      };
    },
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const a = it.a;
      return {
        kind: tr('PIRATERIE · ASAM', 'PIRACY · ASAM'),
        title: label(it),
        subtitle: `${fmtDate(a.time)} · ${a.victim ? cap(a.victim) : tr('Schiff', 'Vessel')}`,
        alert: a.kind === 'hijack' ? tr('ENTFÜHRUNG/KAPERUNG', 'HIJACKING') : a.kind === 'attack' ? tr('ANGRIFF AUF SCHIFF', 'ATTACK ON VESSEL') : null,
        rows: [
          [tr('Datum', 'Date'), `${fmtDate(a.time)} (${fmtAge(Date.now() - a.time)})`],
          [tr('Art', 'Type'), ASAM_KINDS[a.kind]?.name ?? a.kind],
          ...(a.hostility ? [[tr('Angreifer', 'Aggressor'), cap(a.hostility)]] : []),
          ...(a.victim ? [[tr('Betroffen', 'Victim'), cap(a.victim)]] : []),
          ['Position', `${a.lat.toFixed(3)}, ${a.lon.toFixed(3)}`],
          ...(a.navArea ? [['NAVAREA', `${a.navArea}${a.subreg ? tr(` · Unterregion ${a.subreg}`, ` · subregion ${a.subreg}`) : ''}`]] : []),
          [tr('Referenz', 'Reference'), a.id],
          ...(data.stale && data.asOf ? [[tr('Stand', 'As of'), tr(`gespeichert am ${new Date(data.asOf).toLocaleString(LOCALE)}`, `saved ${new Date(data.asOf).toLocaleString(LOCALE)}`)]] : []),
        ],
        note: `${a.text}\n\n${tr('Quelle: NGA Anti-Shipping Activity Messages (gemeinfrei).', 'Source: NGA Anti-Shipping Activity Messages (public domain).')}`,
        link: 'https://msi.nga.mil/Piracy',
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const [id, it] of items) yield { layer: 'asam', id, label: label(it), sub: `ASAM ${id} · ${fmtDate(it.a.time)}`, cls: 'event', position: it.pos };
    },
    search(q) {
      const u = q.trim().toLowerCase();
      if (u.length < 4) return [];
      const out = [];
      for (const [id, it] of items) {
        if (out.length >= 5) break;
        if ([id, it.place, it.a.victim].some((t) => String(t ?? '').toLowerCase().includes(u))) out.push({ layer: 'asam', id, label: label(it), sub: `${tr('Piraterie', 'Piracy')} · ${fmtDate(it.a.time)}` });
      }
      return out;
    },
  };
}
