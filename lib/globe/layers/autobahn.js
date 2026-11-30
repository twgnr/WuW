// Verkehrslage auf den deutschen Autobahnen (Die Autobahn GmbH des Bundes):
// Verkehrsmeldungen (Stau, Unfall, Gefahren) und Sperrungen deutlich, Baustellen dezent und erst
// beim Heranzoomen. Wo die Meldung einen Verlauf hat, zeigt eine kurze Linie die Ausdehnung.
// Geplante Sperrungen und Baustellen (noch nicht begonnen) erscheinen blass und ohne Linie.
import { C, api, fmtAge } from '../util.js';
import { named } from '../icons.js';
import { tr, LOCALE } from '../../i18n.js';

export const AUTOBAHN_KINDS = {
  stau: { name: tr('Stau', 'Traffic jam'), color: '#ff3b30' },
  unfall: { name: tr('Unfall', 'Accident'), color: '#ff2d6f' },
  gefahr: { name: tr('Gefahr', 'Hazard'), color: '#ffc61a' },
  sperrung: { name: tr('Sperrung', 'Closure'), color: '#e8132b' },
  as: { name: tr('Sperrung Anschlussstelle', 'Junction closure'), color: '#e8132b' },
  last: { name: tr('Gewichts-/Höhenbeschränkung', 'Weight/height restriction'), color: '#e8132b' },
  bau: { name: tr('Baustelle', 'Roadworks'), color: '#ff9500' },
  tbau: { name: tr('Tagesbaustelle', 'Short-term roadworks'), color: '#ffb347' },
};
// Name und Farbe der Stau-Meldungen nach Verkehrslage (Code der Schnittstelle, siehe lib/server/autobahn.js)
const STAU = {
  QUEUING_TRAFFIC: { name: tr('Stau', 'Traffic jam'), color: '#ff3b30' },
  STATIONARY_TRAFFIC: { name: tr('Stillstand', 'Stationary traffic'), color: '#ff3b30' },
  SLOW_TRAFFIC: { name: tr('Stockender Verkehr', 'Slow traffic'), color: '#ff8c1a' },
  HEAVY_TRAFFIC: { name: tr('Dichter Verkehr', 'Heavy traffic'), color: '#ffd43b' },
  UNSPECIFIED_ABNORMAL_TRAFFIC: { name: tr('Verkehrsbehinderung', 'Traffic disruption'), color: '#ff8c1a' },
};
const MELDUNG = new Set(['stau', 'unfall', 'gefahr']);
const SPERRUNG = new Set(['sperrung', 'as', 'last']);
const BAU = new Set(['bau', 'tbau']);

// Felder der Meldung (siehe lib/server/autobahn.js)
const F = { id: 0, kind: 1, road: 2, section: 3, dir: 4, lat: 5, lon: 6, start: 7, end: 8, flags: 9, delay: 10, speed: 11, len: 12, vmax: 13, width: 14, windows: 15, total: 16, events: 17, text: 18, line: 19, traffic: 20 };
const PLANNED = 1, BLOCKED = 2, ACTIVE = 4;

const fmtTime = (t) => (t ? new Date(t).toLocaleString(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–');
const fmtNum = (v, d = 1) => v.toLocaleString(LOCALE, { maximumFractionDigits: d });

// ── Symbole ──
const icons = new Map();
function icon(key, size, draw) {
  if (!icons.has(key)) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    draw(c.getContext('2d'), size);
    icons.set(key, named(c, `autobahn:${key}`));
  }
  return icons.get(key);
}

// Warndreieck (Zeichen 101): weiß mit farbigem Rand und Ausrufezeichen; Unfall vollflächig.
function triangleIcon(color, filled) {
  return icon(`tri:${color}:${filled ? 1 : 0}`, 30, (g) => {
    g.shadowColor = color; g.shadowBlur = 5;
    g.beginPath(); g.moveTo(15, 3); g.lineTo(28, 26); g.lineTo(2, 26); g.closePath();
    g.fillStyle = filled ? color : '#ffffff'; g.fill();
    g.shadowBlur = 0;
    g.lineJoin = 'round'; g.lineWidth = 3.5; g.strokeStyle = color; g.stroke();
    g.lineWidth = 1; g.strokeStyle = 'rgba(0,0,0,0.75)'; g.stroke();
    g.fillStyle = filled ? '#ffffff' : '#111111';
    g.fillRect(13.6, 10, 2.8, 9); g.fillRect(13.6, 20.5, 2.8, 2.8);
  });
}

// Verbot der Einfahrt für Fahrzeuge aller Art (Zeichen 250): weißer Kreis mit rotem Ring.
function ringIcon(size, text) {
  return icon(`ring:${size}:${text ?? ''}`, size, (g, s) => {
    const r = s / 2 - 2;
    g.shadowColor = '#ff2030'; g.shadowBlur = 5;
    g.beginPath(); g.arc(s / 2, s / 2, r, 0, Math.PI * 2);
    g.fillStyle = '#ffffff'; g.fill();
    g.shadowBlur = 0;
    g.lineWidth = Math.max(2.5, s * 0.16); g.strokeStyle = '#e8132b';
    g.beginPath(); g.arc(s / 2, s / 2, r - g.lineWidth / 2 + 0.5, 0, Math.PI * 2); g.stroke();
    g.lineWidth = 1; g.strokeStyle = 'rgba(0,0,0,0.7)';
    g.beginPath(); g.arc(s / 2, s / 2, r, 0, Math.PI * 2); g.stroke();
    if (text) {
      g.fillStyle = '#111111'; g.font = `bold ${Math.round(s * 0.34)}px Arial, sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, s / 2, s / 2 + 0.5);
    }
  });
}

// Baustelle: kleiner Leitkegel
function coneIcon(color) {
  return icon(`cone:${color}`, 18, (g) => {
    g.beginPath(); g.moveTo(9, 1.5); g.lineTo(14.5, 15); g.lineTo(3.5, 15); g.closePath();
    g.fillStyle = color; g.fill();
    g.lineWidth = 1; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.stroke();
    g.fillStyle = '#ffffff'; g.fillRect(6.4, 8, 5.2, 2);
    g.fillStyle = 'rgba(0,0,0,0.8)'; g.fillRect(2, 15, 14, 2);
  });
}

function colorOf(r) {
  if (r[F.kind] === 'stau') return STAU[r[F.traffic]]?.color ?? AUTOBAHN_KINDS.stau.color;
  return AUTOBAHN_KINDS[r[F.kind]]?.color ?? '#ffffff';
}

function iconOf(r) {
  const k = r[F.kind];
  if (k === 'stau') return triangleIcon(colorOf(r), false);
  if (k === 'unfall') return triangleIcon(AUTOBAHN_KINDS.unfall.color, true);
  if (k === 'gefahr') return triangleIcon(AUTOBAHN_KINDS.gefahr.color, false);
  if (k === 'sperrung') return ringIcon(26);
  if (k === 'as') return ringIcon(18);
  if (k === 'last') return ringIcon(24, 't');
  return coneIcon(AUTOBAHN_KINDS[k]?.color ?? AUTOBAHN_KINDS.bau.color);
}

// Ab welcher Kameraentfernung (m) Symbol bzw. Linie erscheinen
function iconRange(k) {
  if (MELDUNG.has(k) || k === 'sperrung' || k === 'last') return 4e6;
  if (k === 'as') return 6e5;
  return 3.5e5;
}
const LINE_RANGE = 4e5;

function lineWidth(r) {
  const k = r[F.kind];
  if (MELDUNG.has(k)) return 6;
  if (SPERRUNG.has(k)) return 4.5;
  return 3;
}

const kindName = (r) => (r[F.kind] === 'stau' && STAU[r[F.traffic]] ? STAU[r[F.traffic]].name : AUTOBAHN_KINDS[r[F.kind]]?.name ?? tr('Meldung', 'Traffic report'));
const label = (r) => `${r[F.road]} · ${kindName(r)}${r[F.section] ? ` · ${r[F.section]}` : ''}`;

export function createAutobahn(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  bbs.wbStatic = true; // feste Orte: Horizontprüfung nur bei Kamerabewegung oder Änderung
  const lines = scene.primitives.add(new C.PolylineCollection());
  const items = new Map(); // id → { r, sig, pos, bb, pl }
  const state = { on: false, error: null, timer: null, loaded: false, t: null, failed: 0, counts: {} };

  function removeItem(it) {
    bbs.remove(it.bb);
    if (it.pl) lines.remove(it.pl);
  }

  function addItem(r, sig) {
    const pos = C.Cartesian3.fromDegrees(r[F.lon], r[F.lat], 0);
    const k = r[F.kind];
    const planned = (r[F.flags] & PLANNED) !== 0;
    const id = { layer: 'autobahn', id: r[F.id] };
    const bb = bbs.add({
      position: pos, image: iconOf(r), id,
      color: planned ? new C.Color(1, 1, 1, 0.5) : C.Color.WHITE,
      scaleByDistance: BAU.has(k) ? new C.NearFarScalar(2e4, 1.1, 3.5e5, 0.6) : new C.NearFarScalar(5e4, 1.1, 2.5e6, 0.55),
      distanceDisplayCondition: new C.DistanceDisplayCondition(0, iconRange(k)),
    });
    bb.want = state.on;
    let pl = null;
    const flat = r[F.line];
    if (!planned && flat?.length >= 4) {
      const color = C.Color.fromCssColorString(colorOf(r)).withAlpha(BAU.has(k) ? 0.75 : 0.95);
      // Etwas über dem Boden, damit die Linie beim Heranzoomen nicht mit der Kachel flimmert
      const lonLatH = [];
      for (let i = 0; i + 1 < flat.length; i += 2) lonLatH.push(flat[i], flat[i + 1], 4);
      pl = lines.add({
        positions: C.Cartesian3.fromDegreesArrayHeights(lonLatH), width: lineWidth(r), id,
        material: C.Material.fromType('Color', { color }),
        distanceDisplayCondition: new C.DistanceDisplayCondition(0, LINE_RANGE),
      });
    }
    return { r, sig, pos, bb, pl };
  }

  async function poll() {
    if (!state.on) return;
    try {
      const j = await api('/api/autobahn');
      const next = new Map();
      for (const r of j.list ?? []) if (!next.has(r[F.id])) next.set(r[F.id], r);
      for (const [id, it] of items) if (!next.has(id)) { removeItem(it); items.delete(id); }
      // Gleiche Arten nacheinander anlegen: Linien mit gleicher Farbe zeichnet Cesium dann in einem Zug.
      const order = [...next.values()].sort((a, b) => (a[F.kind] < b[F.kind] ? -1 : a[F.kind] > b[F.kind] ? 1 : 0));
      for (const r of order) {
        const sig = JSON.stringify(r);
        const old = items.get(r[F.id]);
        if (old?.sig === sig) continue;
        if (old) removeItem(old);
        items.set(r[F.id], addItem(r, sig));
      }
      bbs.wbDirty = true;
      lines.show = state.on;
      state.t = j.t ?? Date.now();
      state.failed = j.failed ?? 0;
      state.counts = j.counts ?? {};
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
    for (const it of items.values()) it.bb.want = on;
    bbs.wbDirty = true;
    lines.show = on;
  }

  function countOf(set, activeOnly = false) {
    let n = 0;
    for (const it of items.values()) if (set.has(it.r[F.kind]) && !(activeOnly && (it.r[F.flags] & PLANNED))) n++;
    return n;
  }

  function info(id) {
    const it = items.get(id);
    if (!it) return null;
    const r = it.r;
    const k = r[F.kind];
    const planned = (r[F.flags] & PLANNED) !== 0;
    const blocked = (r[F.flags] & BLOCKED) !== 0;
    const rows = [
      [tr('Art', 'Type'), `${kindName(r)}${planned ? tr(' (geplant)', ' (planned)') : ''}${(r[F.flags] & ACTIVE) ? tr(' · gerade aktiv', ' · active now') : ''}`],
      [tr('Autobahn', 'Motorway'), r[F.road]],
      ...(r[F.dir] ? [[tr('Richtung', 'Direction'), r[F.dir]]] : []),
      ...(r[F.section] ? [[tr('Abschnitt', 'Section'), r[F.section]]] : []),
    ];
    if (r[F.delay] != null) rows.push([tr('Zeitverlust', 'Delay'), `${fmtNum(r[F.delay], 0)} min`]);
    if (r[F.speed] != null) rows.push([tr('Tempo Ø', 'Avg. speed'), `${fmtNum(r[F.speed], 0)} km/h`]);
    if (r[F.events]?.length) rows.push([tr('Meldung', 'Report'), r[F.events].join(', ')]);
    if (MELDUNG.has(k)) rows.push([tr('Seit', 'Since'), r[F.start] ? `${fmtTime(r[F.start])} (${fmtAge(Date.now() - r[F.start])})` : '–']);
    else {
      if (r[F.windows]?.length) rows.push([tr('Zeiträume', 'Time windows'), r[F.windows].map((w) => w.replace(/ Uhr$/, '')).join(' · ')]);
      else {
        if (r[F.start]) rows.push([tr('Beginn', 'Start'), fmtTime(r[F.start])]);
        if (r[F.end]) rows.push([tr('Ende', 'End'), fmtTime(r[F.end])]);
      }
      if (r[F.total]) rows.push([tr('Ende Gesamtmaßnahme', 'Overall project ends'), r[F.total]]);
    }
    if (r[F.len] != null) rows.push([tr('Länge', 'Length'), `${fmtNum(r[F.len], 2)} km`]);
    if (r[F.vmax] != null) rows.push([tr('Höchstgeschwindigkeit', 'Speed limit'), `${r[F.vmax]} km/h`]);
    if (r[F.width] != null) rows.push([tr('Durchfahrtsbreite', 'Lane width'), `${fmtNum(r[F.width], 2)} m`]);
    return {
      kind: `${tr('AUTOBAHN', 'MOTORWAY')} · ${kindName(r).toUpperCase()}`,
      title: `${r[F.road]}${r[F.section] ? ` | ${r[F.section]}` : ''}`,
      subtitle: [kindName(r), r[F.dir]].filter(Boolean).join(' · '),
      alert: blocked ? tr('VOLLSPERRUNG', 'FULL CLOSURE') : k === 'unfall' ? tr('UNFALL', 'ACCIDENT') : k === 'stau' && (r[F.delay] ?? 0) >= 15 ? tr(`STAU +${r[F.delay]} MIN`, `TRAFFIC JAM +${r[F.delay]} MIN`) : null,
      rows,
      note: [r[F.text], `Die Autobahn GmbH des Bundes · ${tr('Stand', 'As of')} ${state.t ? new Date(state.t).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) : '–'}`].filter(Boolean).join('\n\n'),
      link: 'https://verkehr.autobahn.de/',
      position: it.pos,
    };
  }

  return {
    key: 'autobahn',
    cull: [bbs],
    start() {},
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible,
    /** Gezählt werden laufende Verkehrsmeldungen und Sperrungen (ohne geplante); Baustellen stehen in summary(). */
    get count() { return state.on ? countOf(MELDUNG, true) + countOf(SPERRUNG, true) : 0; },
    /** Zahlen je Art und die längsten Staus (für ein Panel). */
    summary() {
      const staus = [...items.values()].filter((it) => MELDUNG.has(it.r[F.kind]))
        .sort((a, b) => (b.r[F.delay] ?? -1) - (a.r[F.delay] ?? -1)).slice(0, 10)
        .map((it) => ({ id: it.r[F.id], label: label(it.r), delay: it.r[F.delay], dir: it.r[F.dir] }));
      return {
        on: state.on, loaded: state.loaded, error: state.error, t: state.t, failed: state.failed,
        meldungen: countOf(MELDUNG), sperrungen: countOf(SPERRUNG, true), geplant: countOf(SPERRUNG) - countOf(SPERRUNG, true), baustellen: countOf(BAU),
        kinds: Object.entries(AUTOBAHN_KINDS).map(([key, v]) => ({ key, ...v, n: countOf(new Set([key])) })),
        staus,
      };
    },
    list: () => [...items.values()].filter((it) => !BAU.has(it.r[F.kind])).map((it) => ({ id: it.r[F.id], label: label(it.r), kind: it.r[F.kind] })),
    position: (id) => items.get(id)?.pos ?? null,
    info,
    *objects() {
      if (!state.on) return;
      // Nur Meldungen und Vollsperrungen – Tausende Baustellen würden die Zielerfassung fluten
      for (const it of items.values()) {
        const k = it.r[F.kind];
        if (!(MELDUNG.has(k) || k === 'sperrung') || (it.r[F.flags] & PLANNED)) continue;
        yield { layer: 'autobahn', id: it.r[F.id], label: `${it.r[F.road]} ${kindName(it.r)}`, sub: it.r[F.section], cls: 'event', position: it.pos };
      }
    },
    search(q) {
      if (!state.on || !state.loaded) return [];
      const u = q.trim().toLowerCase().replace(/\s+/g, ' ');
      if (u.length < 2) return [];
      const road = u.match(/^a ?(\d+[a-z]?)$/)?.[1];
      const hits = [];
      for (const it of items.values()) {
        const r = it.r;
        const hit = road ? r[F.road].toLowerCase() === `a${road}` && !BAU.has(r[F.kind])
          : u.length >= 4 && (r[F.section].toLowerCase().includes(u) || r[F.dir].toLowerCase().includes(u));
        if (hit) hits.push(r);
      }
      // Erst aktuelle Meldungen (längster Stau zuerst), dann Sperrungen, Geplantes zuletzt
      const rank = (r) => (r[F.flags] & PLANNED ? 10 : 0) + (MELDUNG.has(r[F.kind]) ? 0 : r[F.kind] === 'sperrung' ? 1 : SPERRUNG.has(r[F.kind]) ? 2 : 3);
      hits.sort((a, b) => rank(a) - rank(b) || (b[F.delay] ?? -1) - (a[F.delay] ?? -1));
      return hits.slice(0, 6).map((r) => ({ layer: 'autobahn', id: r[F.id], label: label(r), sub: `${tr('Autobahn', 'Motorway')} · ${r[F.dir] || kindName(r)}` }));
    },
  };
}
