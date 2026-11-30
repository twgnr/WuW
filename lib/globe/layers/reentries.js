// Bevorstehende Wiedereintritte. Mit Space-Track-Konto die TIP-Meldungen (Tracking and Impact
// Prediction) des 18th Space Defense Squadron: Zeitpunkt ± Fenster und Ort in 10 km Höhe; die
// Bodenspur über das Fenster rechnet der Server. Ohne Konto die groben Schätzungen von CelesTrak –
// dann rechnet der Browser mit SGP4 den letzten Umlauf vor dem geschätzten Zeitpunkt.
import { C, RAD, api, clock, fmtAge } from '../util.js';
import { named } from '../icons.js';
import { tr, num, LOCALE } from '../../i18n.js';

const nativeImport = new Function('u', 'return import(u)');
async function loadJson2satrec(sgp4) {
  if (sgp4.json2satrec) return sgp4.json2satrec;
  return (await nativeImport('/vendor/satellite/io.js')).json2satrec;
}

export const REENTRY_COLORS = { soon: '#ff3355', day: '#ff922b', later: '#ffd43b', past: '#adb5bd' };
const SHORT_MIN = 10; // ohne Auswahl: nur ±10 min der Spur als Flugrichtung
const HOUR = 3600_000;

const phase = (dt) => (dt < 0 ? 'past' : dt < 6 * HOUR ? 'soon' : dt < 24 * HOUR ? 'day' : 'later');

const icons = new Map();
function reentryIcon(color) {
  if (!icons.has(color)) {
    const c = document.createElement('canvas');
    c.width = c.height = 36;
    const g = c.getContext('2d');
    // Feuerschweif von rechts oben, glühender Kopf links unten
    const grad = g.createLinearGradient(31, 5, 12, 24);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(1, color);
    g.strokeStyle = grad; g.lineCap = 'round';
    for (const [dx, w] of [[0, 5], [-4, 2], [4, 2]]) {
      g.lineWidth = w;
      g.beginPath(); g.moveTo(31 + dx, 5 - dx); g.lineTo(14 + dx * 0.4, 22 - dx * 0.4); g.stroke();
    }
    g.shadowColor = color; g.shadowBlur = 8;
    g.fillStyle = color;
    g.beginPath(); g.arc(11, 25, 6, 0, Math.PI * 2); g.fill();
    g.shadowBlur = 0;
    g.lineWidth = 1.2; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.stroke();
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(10, 26, 2.2, 0, Math.PI * 2); g.fill();
    icons.set(color, named(c, `reentry:${color}`));
  }
  return icons.get(color);
}

function fmtIn(ms) {
  if (ms < 0) return fmtAge(-ms);
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `in ${d} d ${h} h`;
  if (h) return `in ${h} h ${m} min`;
  return `in ${m} min ${s % 60} s`;
}
const fmtTime = (t) => new Date(t).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' });

// [[lat, lon], …] → Teilstücke, an der Datumsgrenze getrennt
function segments(track, height) {
  const out = [[]];
  let prev = null;
  for (const [la, lo] of track) {
    if (prev != null && Math.abs(lo - prev) > 180) out.push([]);
    prev = lo;
    out.at(-1).push(C.Cartesian3.fromDegrees(lo, la, height));
  }
  return out.filter((s) => s.length > 1);
}

// sgp4: { propagate, gstime, eciToEcf, … } aus satellite.js (siehe engine.js), optional json2satrec.
export function createReentries(viewer, sgp4) {
  const { propagate, gstime, eciToEcf } = sgp4;
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const lines = scene.primitives.add(new C.PolylineCollection());
  const items = new Map();
  const state = { on: true, error: null, loaded: false, timer: null, source: null, configured: false, sourceError: null, checked: null, setup: null };
  let json2satrec = null;
  let selId = null;
  let lastLabel = 0;

  // Ohne TIP: letzter Umlauf vor dem geschätzten Zeitpunkt aus den Bahnelementen (SGP4).
  function sgp4Track(r) {
    let rec;
    try { rec = json2satrec(r.omm); } catch { return null; }
    if (rec.error) return null;
    const pts = [];
    for (let t = r.time - 95 * 60_000; t <= r.time; t += 30_000) {
      const d = new Date(t);
      const pv = propagate(rec, d);
      if (!pv || !pv.position || typeof pv.position === 'boolean') continue;
      const e = eciToEcf(pv.position, gstime(d));
      const c = C.Cartographic.fromCartesian(new C.Cartesian3(e.x * 1000, e.y * 1000, e.z * 1000));
      if (c) pts.push([c.latitude / RAD, c.longitude / RAD]);
    }
    return pts.length ? pts : null;
  }

  async function poll() {
    if (!state.on) return; // ausgeschaltet nichts abrufen; beim Einschalten holt setVisible nach
    try {
      const d = await api('/api/reentries');
      if (d.list.some((r) => r.omm)) json2satrec ??= await loadJson2satrec(sgp4);
      const keep = selId;
      lines.removeAll(); bbs.removeAll(); labels.removeAll(); items.clear();
      for (const r of d.list) {
        let lat = r.lat, lon = r.lon, track = r.track;
        if ((lat == null || !track) && r.omm) {
          track = sgp4Track(r);
          if (track) [lat, lon] = track.at(-1);
        }
        if (lat == null || lon == null) continue;
        const pos = C.Cartesian3.fromDegrees(lon, lat, 10_000);
        const ref = { layer: 'reentries', id: r.id };
        const it = {
          r, pos, lat, lon, track, phase: null, short: [], full: [],
          bb: bbs.add({ position: pos, image: reentryIcon(REENTRY_COLORS.later), scaleByDistance: new C.NearFarScalar(3e5, 1.1, 2e7, 0.6), id: ref }),
          lb: labels.add({
            position: pos, text: r.name, font: '11px "Cascadia Mono", Consolas, monospace',
            fillColor: C.Color.WHITE, outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new C.Cartesian2(18, 0), horizontalOrigin: C.HorizontalOrigin.LEFT,
            distanceDisplayCondition: new C.DistanceDisplayCondition(0, 1.2e7), id: ref,
          }),
        };
        items.set(r.id, it);
      }
      Object.assign(state, {
        source: d.source, configured: d.configured, sourceError: d.error ?? null, checked: d.checked ?? null, loaded: true, error: null,
        setup: d.configured ? null : tr('Space-Track nicht eingerichtet – nur grobe Schätzungen von CelesTrak (ohne Unsicherheitsfenster).', 'Space-Track not set up – only rough estimates from CelesTrak (no uncertainty window).'),
      });
      selId = keep && items.has(keep) ? keep : null;
      restyle(true);
    } catch (err) {
      state.error = err.message;
    }
  }

  // Farbe, Beschriftung und Spuren nach der Zeit bis zum Eintritt (auch in der Zeitreise).
  function restyle(force) {
    const now = clock.now();
    for (const it of items.values()) {
      const dt = it.r.time - now;
      const p = phase(dt);
      const color = REENTRY_COLORS[p];
      if (p !== it.phase || force) {
        it.phase = p;
        it.bb.image = reentryIcon(color);
        it.lb.fillColor = C.Color.fromCssColorString(color);
        drawTrack(it, color);
      }
      it.lb.text = `${it.r.name} · ${dt < 0 ? tr('verglüht?', 'burned up?') : fmtIn(dt)}`;
      it.bb.want = it.lb.want = state.on;
    }
  }

  function drawTrack(it, css) {
    for (const l of [...it.short, ...it.full]) lines.remove(l);
    it.short = []; it.full = [];
    if (!state.on || !it.track?.length) return;
    const color = C.Color.fromCssColorString(css);
    const tip = it.r.estimate === 'tip';
    // Kurzes Stück um den vorhergesagten Ort (TIP: Mitte der Spur; Schätzung: Ende des letzten Umlaufs)
    const mid = tip ? Math.floor(it.track.length / 2) : it.track.length - 1;
    const step = tip ? 1 : 0.5; // Minuten je Punkt
    const n = Math.round(SHORT_MIN / step);
    const short = it.track.slice(Math.max(0, mid - n), mid + (tip ? n : 0) + 1);
    it.short = segments(short, 10_000).map((pos) => lines.add({
      positions: pos, width: 3, material: C.Material.fromType('PolylineGlow', { color: color.withAlpha(0.95), glowPower: 0.25 }),
    }));
    if (selId === it.r.id) {
      it.full = segments(it.track, 2000).map((pos) => lines.add({
        positions: pos, width: 1.5, material: C.Material.fromType('PolylineDash', { color: color.withAlpha(0.7), dashLength: 10 }),
      }));
    }
  }

  function select(id) {
    const prev = selId;
    selId = id;
    for (const k of [prev, id]) {
      const it = k ? items.get(k) : null;
      if (it) drawTrack(it, REENTRY_COLORS[it.phase ?? 'later']);
    }
  }

  function row(it) {
    const { r } = it;
    return { id: r.id, name: r.name, type: r.type, time: r.time, window: r.window, lat: it.lat, lon: it.lon, high: Boolean(r.high), estimate: r.estimate };
  }

  return {
    key: 'reentries',
    cull: [bbs, labels],
    start() { poll(); state.timer = setInterval(poll, 10 * 60_000); },
    stop() { clearInterval(state.timer); },
    tick() {
      const now = performance.now();
      if (now - lastLabel < 1000) return;
      lastLabel = now;
      restyle(false);
    },
    get state() { return state; },
    setVisible(on) {
      state.on = on;
      for (const it of items.values()) { it.bb.want = it.lb.want = on; drawTrack(it, REENTRY_COLORS[it.phase ?? 'later']); }
      if (on) poll();
    },
    get count() { return state.on ? items.size : 0; },
    list: () => [...items.values()].map(row),
    summary: () => ({
      on: state.on, loaded: state.loaded, error: state.error, source: state.source, configured: state.configured,
      sourceError: state.sourceError, setup: state.setup, checked: state.checked, list: [...items.values()].map(row),
    }),
    selected(id) { select(id); },
    deselect() { select(null); },
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const { r } = it;
      const dt = r.time - clock.now();
      const tip = r.estimate === 'tip';
      const rows = [
        [tr('Vorhergesagt', 'Predicted'), fmtTime(r.time)],
        ['Countdown', dt < 0 ? `${fmtAge(-dt)} (${tr('vermutlich verglüht', 'probably burned up')})` : fmtIn(dt)],
        [tr('Unsicherheit', 'Uncertainty'), tip && r.window ? `± ${r.window.toLocaleString(LOCALE)} min (${fmtTime(r.time - r.window * 60_000)} – ${fmtTime(r.time + r.window * 60_000)})` : tr('ohne Fenster – grobe Schätzung', 'no window – rough estimate')],
        [tr('Objektart', 'Object type'), r.type],
        ['NORAD', r.id],
        ['COSPAR', r.intl ?? '–'],
      ];
      if (r.country) rows.push([tr('Land', 'Country'), r.country]);
      if (r.size) rows.push([tr('Radarquerschnitt', 'Radar cross section'), r.size]);
      rows.push([tip ? tr('Ort (10 km Höhe)', 'Location (10 km altitude)') : tr('Letzter Bahnpunkt', 'Last orbit point'), `${it.lat.toFixed(2)}, ${it.lon.toFixed(2)}`]);
      if (r.incl != null) rows.push([tr('Bahn', 'Orbit'), `${tr('Inklination', 'Inclination')} ${num(r.incl, 1)}°${r.dir ? ` · ${r.dir.startsWith('asc') ? tr('aufsteigend', 'ascending') : tr('absteigend', 'descending')}` : ''}`]);
      if (tip) {
        if (r.rev) rows.push([tr('Umlauf', 'Revolution'), r.rev.toLocaleString(LOCALE)]);
        if (r.msg) rows.push([tr('TIP-Meldung', 'TIP message'), `${fmtTime(r.msg)}${r.next ? ` · ${tr(`nächste in ${r.next} h`, `next in ${r.next} h`)}` : ''}`]);
      } else {
        if (Number.isFinite(r.perigee)) rows.push([tr('Perigäum / Apogäum', 'Perigee / apogee'), `${r.perigee.toLocaleString(LOCALE)} / ${r.apogee.toLocaleString(LOCALE)} km`]);
        if (r.gpAge != null) rows.push([tr('Bahndaten-Alter', 'Element age'), `${num(r.gpAge, 1)} d`]);
      }
      return {
        kind: tr('WIEDEREINTRITT', 'REENTRY'),
        title: r.name,
        subtitle: `${r.type} · ${tip ? 'Space-Track TIP' : tr('Schätzung CelesTrak', 'CelesTrak estimate')} · ${dt < 0 ? tr('vorbei', 'past') : fmtIn(dt)}`,
        alert: dt > 0 && (r.high || dt < 6 * HOUR) ? (r.high ? tr('WIEDEREINTRITT · HOHES INTERESSE', 'REENTRY · HIGH INTEREST') : tr('WIEDEREINTRITT IN KÜRZE', 'REENTRY IMMINENT')) : null,
        rows,
        note: tip
          ? tr(`Ort, über dem das Objekt laut TIP-Meldung 10 km Höhe erreicht – nicht der Aufschlagort. Innerhalb des Fensters kann der Eintritt überall auf der gestrichelten Bodenspur liegen${r.trackCut ? ' (Spur auf ± 6 h gekürzt)' : ''}.`,
            `Location where the object reaches 10 km altitude according to the TIP message – not the impact point. Within the window, reentry can occur anywhere along the dashed ground track${r.trackCut ? ' (track cut to ± 6 h)' : ''}.`)
          : tr('Ohne Space-Track-Konto: Zeitpunkt, an dem die Bahnrechnung (SGP4) laut CelesTrak versagt, und der letzte Umlauf davor. Zeit und Ort können um Stunden bzw. Tausende Kilometer abweichen.',
            'Without a Space-Track account: the time at which orbit propagation (SGP4) fails according to CelesTrak, and the last revolution before it. Time and location can be off by hours or thousands of kilometers.'),
        link: tip ? 'https://www.space-track.org/#/tip' : 'https://celestrak.org/NORAD/elements/table-last.php?SPECIAL=impending',
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const [id, it] of items) {
        if (!it.bb.show) continue;
        yield { layer: 'reentries', id, label: it.r.name, sub: `${tr('Wiedereintritt', 'Reentry')} · ${fmtTime(it.r.time)}`, cls: 'event', position: it.pos };
      }
    },
    search(q) {
      const u = q.trim().toUpperCase();
      if (u.length < 2) return [];
      const out = [];
      for (const [id, it] of items) {
        if (it.r.name.toUpperCase().includes(u) || id === u) {
          out.push({ layer: 'reentries', id, label: it.r.name, sub: `${tr('Wiedereintritt', 'Reentry')} · ${fmtTime(it.r.time)}` });
          if (out.length >= 6) break;
        }
      }
      return out;
    },
  };
}
