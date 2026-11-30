// Flugzeuge aus drei Abrufen, die sich ergänzen:
//   weltweit  – Schnappschuss von OpenSky, selten erneuert (Kontingent), füllt den ganzen Globus
//   Ausschnitt – adsb.fi / adsb.lol rund um die Bildmitte, alle zehn Sekunden, mit Typ und Kennzeichen
//   Militär   – weltweite Liste von adsb.fi / adsb.lol, jede Minute
// Zwischen den Abrufen werden Positionen per Koppelnavigation fortgeschrieben: aus Kurs und
// Geschwindigkeit, dazu Drehrate (aus zwei aufeinanderfolgenden Meldungen) und Steigrate.
// Weicht eine neue Meldung von der fortgeschriebenen Position ab, gleitet das Symbol hinüber.
import { C, RAD, FT, KT, api, deadReckon, fmtAge, viewCenter, debounce, horizonOccluder, greatCircle, distBearing, fmtDist } from '../util.js';
import { planeIcon } from '../icons.js';
import { icaoCountry, countryName } from '../icao.js';
import { MIL_CATS, milCategory } from '../miltypes.js';
import { tr, LOCALE } from '../../i18n.js';

const COLORS = { civil: '#5fe3ff', mil: '#ff8a3d', gnd: '#8796a3', emg: '#ff3355' };
const LOCAL_LIFE = 120; // Sekunden ohne neue Meldung, solange kein weltweiter Schnappschuss läuft
const LABEL_RANGE2 = 600_000 ** 2; // Beschriftung nur für Flugzeuge näher als 600 km an der Kamera
const LABEL_MAX_CAMERA = 1_500_000;
const TURN_SECS = 15; // eine gemessene Drehrate gilt nur kurz – danach geradeaus weiter
const CLIMB_SECS = 60; // ebenso die Steigrate
const BLEND_MS = 2000; // so lange gleitet ein Symbol auf eine korrigierte Position
const VIEW_MAX_HEIGHT = 1_500_000; // darüber reicht der weltweite Schnappschuss, kein Abruf für den Ausschnitt
const FAR_STEP_MS = 250; // ferne Flugzeuge viermal pro Sekunde, nahe in jedem Bild
const MOVE_PX = 0.3; // ein Symbol erst neu setzen, wenn es so viele Bildpunkte gewandert ist
const LABELS_PER_FRAME = 16; // neue Beschriftungen je Bild – beim Heranzoomen kämen sonst Hunderte auf einmal

export function createFlights(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const lbs = scene.primitives.add(new C.LabelCollection({ scene }));
  const items = new Map();
  const icons = Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [k, planeIcon(v)]));
  // Militärflugzeuge in der Farbe ihrer Art (Tanker gelb, Transport blau, …); unbekannte orange
  for (const [k, c] of Object.entries(MIL_CATS)) icons[`mil:${k}`] = planeIcon(k === 'other' ? COLORS.mil : c.color);
  const state = {
    civil: true, mil: true, error: null, milError: null, globalError: null,
    milFilter: { cats: null, cc: null }, // nur diese Arten (Set) / dieses Land (ISO) zeigen
    areaTimer: null, milTimer: null, globalTimer: null, points: [], hidden: null,
    globalT: 0, // Zeitstempel des letzten weltweiten Schnappschusses
    life: LOCAL_LIFE, // so lange (s) wird ein Flugzeug ohne neue Meldung weitergeführt
    globalInterval: null,
    suspended: new Set(), // Gründe, die Live-Symbole auszublenden: 'replay' (Zeitreise), 'density' (Dichtekarte)
  };
  let keepId = null;

  // Route (je Rufzeichen) und Flugzeugdaten mit Foto (je ICAO-Adresse) von adsbdb, beim Auswählen geladen.
  const routes = new Map(); // Rufzeichen -> { loading } | Antwort
  const aircraft = new Map(); // ICAO -> { loading } | Antwort
  function lookup(map, key, url, then) {
    if (!key || map.has(key)) return map.get(key) ?? null;
    map.set(key, { loading: true });
    api(url).then((r) => { map.set(key, r); then?.(r); }).catch(() => map.set(key, { failed: true }));
    return map.get(key);
  }

  // Bogen der Route für das ausgewählte Flugzeug: Start und Ziel mit Großkreis dazwischen.
  const arcLines = scene.primitives.add(new C.PolylineCollection());
  const arcPts = scene.primitives.add(new C.PointPrimitiveCollection());
  const arcLbs = scene.primitives.add(new C.LabelCollection({ scene }));
  let arcFor = null;
  function clearArc() { arcLines.removeAll(); arcPts.removeAll(); arcLbs.removeAll(); arcFor = null; }
  function drawArc(id, r) {
    clearArc();
    if (!r?.known) return;
    arcFor = id;
    const { origin: o, destination: d } = r;
    const color = C.Color.fromCssColorString('#ffe066');
    arcLines.add({
      positions: greatCircle(o.lat, o.lon, d.lat, d.lon, 3000),
      width: 2, material: C.Material.fromType('PolylineDash', { color: color.withAlpha(0.85), dashLength: 14 }),
    });
    for (const a of [o, d]) {
      const pos = C.Cartesian3.fromDegrees(a.lon, a.lat, 0);
      arcPts.add({ position: pos, color, pixelSize: 8, outlineColor: C.Color.BLACK, outlineWidth: 2 });
      arcLbs.add({
        position: pos, text: a.iata ?? a.icao ?? '', font: 'bold 12px "Cascadia Mono", Consolas, monospace',
        fillColor: color, outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new C.Cartesian2(0, -16),
      });
    }
  }

  const labelStyle = {
    font: '12px "Cascadia Mono", Consolas, monospace',
    fillColor: C.Color.fromCssColorString('#d8f6ff'),
    outlineColor: C.Color.BLACK, outlineWidth: 3,
    style: C.LabelStyle.FILL_AND_OUTLINE,
    pixelOffset: new C.Cartesian2(14, -10),
    horizontalOrigin: C.HorizontalOrigin.LEFT,
  };

  function classOf(f) {
    if (f.emg || ['7500', '7600', '7700'].includes(f.sq)) return 'emg';
    if (f.gnd) return 'gnd';
    return f.mil ? `mil:${milCategory(f.type, f.cat)}` : 'civil';
  }

  function upsert(f, fromMil) {
    const now = Date.now();
    const fixT = now - (f.seen ?? 0) * 1000;
    if (f.seen > Math.max(300, state.life)) return; // Meldung zu alt – nicht mehr anzeigen
    let it = items.get(f.id);
    // Eine ältere Meldung (z. B. aus dem Serverspeicher) überschreibt nie eine neuere.
    if (it && fixT <= it.fixT) { if (fromMil) it.f.mil = true; return; }
    let before = null;
    if (!it) {
      it = {
        f, lb: null, name: '', want: false, turn: 0, corr: null,
        bb: bbs.add({
          image: icons.civil, position: C.Cartesian3.ZERO, alignedAxis: C.Cartesian3.UNIT_Z, show: false,
          scaleByDistance: new C.NearFarScalar(5e4, 0.75, 1.2e7, 0.32), id: { layer: 'flights', id: f.id },
        }),
      };
      items.set(f.id, it);
    } else {
      if (it.bb.show) before = geo(it, now); // wo das Symbol gerade steht
      // Drehrate in Grad pro Sekunde, wenn zwei Meldungen nah genug beieinanderliegen.
      const gap = (fixT - it.fixT) / 1000;
      let turn = 0;
      if (gap >= 2 && gap <= 40 && it.f.trk != null && f.trk != null) {
        const rate = ((((f.trk - it.f.trk) % 360) + 540) % 360 - 180) / gap;
        if (Math.abs(rate) > 0.2 && Math.abs(rate) < 5) turn = rate;
      }
      it.turn = turn;
      // Felder, die eine Quelle nicht liefert, aus früheren Meldungen behalten.
      const merged = { ...it.f };
      for (const [k, v] of Object.entries(f)) if (v != null) merged[k] = v;
      merged.mil = it.f.mil || f.mil || fromMil;
      it.f = merged;
    }
    it.fixT = fixT;
    it.corr = null;
    it.fresh = true; // neue Meldung: beim nächsten Durchlauf auf jeden Fall neu setzen (auch nur Kurs)
    if (before) {
      // Unterschied zwischen alter Anzeige und neuer Rechnung merken und in geo() ausblenden.
      const after = geo(it, now);
      const dLat = before[0] - after[0];
      const dLon = ((before[1] - after[1] + 540) % 360) - 180;
      if (Math.abs(dLat) < 0.3 && Math.abs(dLon) < 0.6) it.corr = { dLat, dLon, dH: before[2] - after[2], t: now };
    }
    const cls = classOf(it.f);
    if (it.cls !== cls) { it.cls = cls; it.bb.image = icons[cls]; }
    it.name = it.f.cs ?? it.f.reg ?? it.f.id.toUpperCase();
    if (it.lb) it.lb.text = it.name;
    applyVisibility(it);
  }

  function visible(it) {
    if (state.hidden === it.f.id || state.suspended.size) return false;
    if (!it.f.mil) return state.civil;
    if (!state.mil) return false;
    const { cats, cc } = state.milFilter;
    if (cats && !cats.has(milCategory(it.f.type, it.f.cat))) return false;
    if (cc && icaoCountry(it.f.id) !== cc) return false;
    return true;
  }
  // want: laut Filter sichtbar. Ob das Symbol wirklich gezeichnet wird, entscheidet tick() –
  // dort kommt die Horizontprüfung dazu.
  function applyVisibility(it) {
    it.want = visible(it);
    if (!it.want) {
      it.bb.show = false;
      if (it.lb) it.lb.show = false;
    }
  }

  function remove(id) {
    const it = items.get(id);
    if (!it) return;
    it.gone = true;
    bbs.remove(it.bb);
    if (it.lb) lbs.remove(it.lb);
    items.delete(id);
  }

  // Aktuelle (fortgeschriebene) Position als [lat, lon, Höhe m].
  function geo(it, now = Date.now()) {
    const f = it.f;
    let lat = f.lat, lon = f.lon;
    const dt = Math.min(state.life, Math.max(0, (now - it.fixT) / 1000));
    if (!f.gnd && f.gs > 30 && f.trk != null) {
      const v = f.gs * KT;
      if (it.turn) {
        // Erst ein Stück Bogen (Kurs in der Mitte des Bogens), danach geradeaus auf dem Endkurs.
        const arc = Math.min(dt, TURN_SECS);
        [lat, lon] = deadReckon(lat, lon, f.trk + (it.turn * arc) / 2, v, arc);
        if (dt > arc) [lat, lon] = deadReckon(lat, lon, f.trk + it.turn * arc, v, dt - arc);
      } else [lat, lon] = deadReckon(lat, lon, f.trk, v, dt);
    }
    let h = f.gnd ? 0 : Math.max(0, ((f.alt ?? 0) + ((f.vr ?? 0) * Math.min(dt, CLIMB_SECS)) / 60) * FT);
    if (it.corr) {
      const k = 1 - (now - it.corr.t) / BLEND_MS;
      if (k > 0) { lat += it.corr.dLat * k; lon += it.corr.dLon * k; h = Math.max(0, h + it.corr.dH * k); }
      else it.corr = null;
    }
    return [lat, lon, h];
  }

  // Kurs für die Anzeige: gemeldeter Kurs plus das Stück Drehung seit der Meldung.
  function heading(it, now = Date.now()) {
    const trk = it.f.trk ?? 0;
    if (!it.turn) return trk;
    return trk + it.turn * Math.min(TURN_SECS, Math.max(0, (now - it.fixT) / 1000));
  }

  let lastFull = 0;
  let near = []; // Flugzeuge nahe der Kamera – die werden in jedem Bild weitergerückt
  let labelBudget = 0; // so viele Beschriftungen dürfen in diesem Bild noch angelegt werden
  let pxScale2 = 0; // (MOVE_PX × Meter je Bildpunkt in 1 m Abstand)² – siehe tick()
  const scratch = new C.Cartesian3();

  // Ein Flugzeug neu platzieren. Gibt zurück, ob es nahe an der Kamera ist.
  function place(it, t, horizon, camPos, labelsOn, nearR2) {
    const [lat, lon, h] = geo(it, t);
    // Eigener Zwischenvektor: Billboard kopiert beim Setzen, ein direkt veränderter Getter-Wert würde nicht erkannt.
    const p = C.Cartesian3.fromDegrees(lon, lat, h, undefined, scratch);
    const inFront = horizon.isPointVisible(p);
    if (it.bb.show !== inFront) it.bb.show = inFront;
    const d2 = C.Cartesian3.distanceSquared(p, camPos);
    // Jede geänderte Position schreibt Cesium neu in den Grafikspeicher (ab einem Zehntel der
    // Sammlung sogar alle). Deshalb nur setzen, wenn das Symbol sichtbar weitergewandert ist.
    const moved = inFront && (it.fresh || C.Cartesian3.distanceSquared(p, it.bb.position) > pxScale2 * d2);
    // Beschriftungen sind teuer: nur für nahe Flugzeuge anlegen und zeigen – und neue nur
    // ein paar je Bild, die übrigen folgen in den nächsten Bildern.
    if (inFront && labelsOn && d2 < LABEL_RANGE2) {
      if (!it.lb && labelBudget > 0) {
        labelBudget--;
        it.lb = lbs.add({ ...labelStyle, text: it.name, position: p, id: { layer: 'flights', id: it.f.id } });
      }
      if (it.lb) {
        if (moved || !it.lb.show) it.lb.position = p;
        if (!it.lb.show) it.lb.show = true;
      }
    } else if (it.lb?.show) it.lb.show = false;
    if (!inFront) return false;
    if (moved) {
      it.fresh = false;
      it.bb.position = p;
      if (it.f.trk != null) it.bb.rotation = -heading(it, t) * RAD;
    }
    return d2 < nearR2;
  }

  function tick(now, moving = false) {
    const t = Date.now();
    const horizon = horizonOccluder(viewer);
    const camPos = viewer.camera.positionWC;
    const camH = viewer.camera.positionCartographic.height;
    const labelsOn = camH < LABEL_MAX_CAMERA;
    // Aus großer Höhe ist die Bewegung kleiner als ein Bildpunkt – dann gibt es keine "nahen" Flugzeuge.
    const nearR2 = camH > 3_000_000 ? 0 : (4 * camH + 300_000) ** 2;
    labelBudget = LABELS_PER_FRAME;
    // Meter je Bildpunkt wachsen mit dem Abstand: Abstand × 2·tan(Öffnungswinkel/2) / Bildhöhe.
    const fovy = viewer.camera.frustum.fovy ?? 1;
    pxScale2 = ((MOVE_PX * 2 * Math.tan(fovy / 2)) / Math.max(1, scene.canvas.clientHeight)) ** 2;
    if (now - lastFull >= FAR_STEP_MS) {
      lastFull = now;
      near = [];
      for (const it of items.values()) {
        if (it.want && place(it, t, horizon, camPos, labelsOn, nearR2)) near.push(it);
      }
    } else {
      for (const it of near) if (it.want && !it.gone) place(it, t, horizon, camPos, labelsOn, nearR2);
      // Dreht sich die Kamera, rutschen Flugzeuge über den Horizont: die sofort ausblenden,
      // nicht erst beim nächsten vollen Durchlauf. (Nur ausblenden – wer neu auftaucht, kommt
      // mit dem vollen Durchlauf, denn verdeckte Symbole tragen eine veraltete Position.)
      if (moving) {
        for (const it of items.values()) {
          if (!it.bb.show || horizon.isPointVisible(it.bb.position)) continue;
          it.bb.show = false;
          if (it.lb?.show) it.lb.show = false;
        }
      }
    }
  }

  let lastView = 0;
  // moved: Aufruf nach einer Kamerabewegung (sofort), sonst der Zehn-Sekunden-Takt.
  async function pollView(moved = false) {
    if (!state.civil && !state.mil) return;
    const cam = viewer.camera;
    const h = cam.positionCartographic.height;
    // Die Positionen laufen ohnehin weiter – abgefragt wird nur, wo neue Meldungen sichtbar etwas ändern:
    // gar nicht aus großer Höhe (dort trägt der weltweite Schnappschuss), sonst je näher, desto öfter.
    if (state.globalT && h > VIEW_MAX_HEIGHT) { prune(); return; }
    const every = h < 150_000 ? 10_000 : h < 600_000 ? 20_000 : 30_000;
    if (!moved && Date.now() - lastView < every - 500) return;
    lastView = Date.now();
    const rect = cam.computeViewRectangle(scene.globe.ellipsoid);
    const c = viewCenter(viewer);
    const bbox = rect
      ? [rect.west, rect.south, rect.east, rect.north].map((v) => (v / RAD).toFixed(3)).join(',')
      : `${c.lon - 5},${c.lat - 5},${c.lon + 5},${c.lat + 5}`;
    try {
      const r = await api(`/api/flights/view?bbox=${bbox}&lat=${c.lat.toFixed(3)}&lon=${c.lon.toFixed(3)}&h=${Math.round(h)}`);
      for (const f of r.flights) upsert(f, false);
      state.points = r.points;
      state.error = null;
    } catch (err) {
      // Solange der weltweite Schnappschuss läuft, ist ein fehlender Ausschnitt kein Fehler für die Anzeige.
      state.error = state.globalT ? null : err.message;
    }
    prune();
  }

  async function pollMil() {
    if (!state.mil) return;
    try {
      const list = await api('/api/military');
      for (const f of list) upsert(f, true);
      state.milError = null;
    } catch (err) {
      state.milError = err.message;
    }
  }

  // Weltweiter Schnappschuss. Der Server erneuert ihn nur alle paar Minuten (Kontingent);
  // hat sich seit dem letzten Abruf nichts geändert, kommt eine leere Antwort.
  async function pollGlobal() {
    if (!state.civil && !state.mil) return;
    try {
      const r = await api(`/api/flights/global?since=${state.globalT}`);
      state.globalInterval = r.interval;
      state.life = Math.max(LOCAL_LIFE, r.interval / 1000 + 180);
      if (r.rows) {
        state.globalT = r.t;
        const nowS = Date.now() / 1000;
        const ids = new Set();
        for (const [id, cs, lat, lon, alt, gs, trk, vr, sq, posT, origin] of r.rows) {
          ids.add(id);
          upsert({ id, cs, lat, lon, alt, gs, trk, vr, sq, origin, gnd: false, seen: Math.max(0, nowS - posT), src: 'opensky' }, false);
        }
        // Wer im neuen Schnappschuss fehlt und auch sonst nicht frisch gemeldet wurde, ist gelandet oder außer Reichweite.
        const cutoff = Date.now() - 180_000;
        for (const [id, it] of items) if (!ids.has(id) && it.fixT < cutoff && id !== keepId) remove(id);
      }
      state.globalError = null;
    } catch (err) {
      state.globalError = err.message;
    }
  }

  function prune() {
    const now = Date.now();
    for (const [id, it] of items) {
      if (now - it.fixT > state.life * 1000 && id !== keepId) remove(id);
    }
  }

  const pollSoon = debounce(() => pollView(true), 700);
  viewer.camera.moveEnd.addEventListener(pollSoon);

  function start() {
    pollGlobal().then(() => pollView(true));
    pollMil();
    state.areaTimer = setInterval(() => pollView(false), 10_000);
    state.milTimer = setInterval(pollMil, 60_000);
    state.globalTimer = setInterval(pollGlobal, 60_000);
  }

  function setFilter(kind, on) {
    state[kind] = on;
    for (const it of items.values()) applyVisibility(it);
    if (on) { if (kind === 'mil') pollMil(); pollView(true); if (!state.globalT) pollGlobal(); }
  }

  function info(id) {
    const it = items.get(id);
    if (!it) return null;
    const f = it.f;
    const [lat, lon, h] = geo(it);
    const fl = f.gnd ? tr('am Boden', 'on ground') : f.alt != null ? `${Math.round(f.alt).toLocaleString(LOCALE)} ft · FL${String(Math.round(f.alt / 100)).padStart(3, '0')}` : '–';
    const age = Date.now() - it.fixT;
    // Nachschlagen nur für das ausgewählte Flugzeug, nicht schon beim Darüberfahren mit der Maus.
    const sel = keepId === id;
    const route = !f.cs ? null : sel ? lookup(routes, f.cs, `/api/route?cs=${encodeURIComponent(f.cs)}`, (r) => { if (arcFor === id) drawArc(id, r); }) : routes.get(f.cs);
    const ac = sel ? lookup(aircraft, f.id, `/api/aircraft?hex=${f.id}`) : aircraft.get(f.id);
    const routeRows = [];
    if (route?.known) {
      const o = route.origin, d = route.destination;
      const done = distBearing(o.lat, o.lon, lat, lon).dist, left = distBearing(lat, lon, d.lat, d.lon).dist;
      routeRows.push(
        ['Route', `${o.iata ?? o.icao} ${o.city || o.name} → ${d.iata ?? d.icao} ${d.city || d.name}`],
        [tr('Fluggesellschaft', 'Airline'), [route.airline, route.flight].filter(Boolean).join(' · ') || '–'],
        [tr('Strecke', 'Distance'), tr(`${fmtDist(done)} geflogen · ${fmtDist(left)} verbleibend`, `${fmtDist(done)} flown · ${fmtDist(left)} to go`)],
      );
    } else if (f.cs) routeRows.push(['Route', route?.loading ? tr('wird geladen …', 'loading …') : tr('unbekannt', 'unknown')]);
    const typeText = [f.type, f.desc].filter(Boolean).join(' · ') || (ac?.known ? [ac.type, ac.owner].filter(Boolean).join(' · ') : '');
    const cc = icaoCountry(f.id);
    const regIn = tr('Registriert in', 'Registered in');
    const originRows = cc ? [[regIn, countryName(cc)]] : f.origin ? [[regIn, f.origin]] : [];
    if (f.mil) originRows.push([tr('Einordnung', 'Classification'), MIL_CATS[milCategory(f.type ?? ac?.icaoType, f.cat)].name]);
    return {
      kind: f.mil ? tr('MIL-FLUG', 'MIL FLIGHT') : tr('FLUG', 'FLIGHT'),
      title: it.name,
      subtitle: typeText || (f.origin ? `${regIn}: ${f.origin}` : tr('Typ unbekannt', 'Type unknown')),
      image: ac?.photo ?? null, refresh: 0,
      imageLink: ac?.photo && (f.reg ?? ac.reg) ? `https://www.airport-data.com/aircraft/${encodeURIComponent(f.reg ?? ac.reg)}.html` : null,
      imageCredit: ac?.photo ? tr('Foto: airport-data.com', 'Photo: airport-data.com') : null,
      rows: [
        ...routeRows,
        ...originRows,
        [tr('ICAO-Adresse', 'ICAO address'), f.id.toUpperCase()],
        [tr('Kennzeichen', 'Registration'), f.reg ?? ac?.reg ?? '–'],
        [tr('Höhe', 'Altitude'), fl],
        [tr('Geschw.', 'Speed'), f.gs != null ? `${Math.round(f.gs)} kt · ${Math.round(f.gs * 1.852)} km/h` : '–'],
        [tr('Kurs', 'Heading'), f.trk != null ? `${Math.round(((heading(it) % 360) + 360) % 360)}°${it.turn ? (it.turn > 0 ? ' ↻' : ' ↺') : ''}` : '–'],
        [tr('Steigrate', 'Vertical rate'), f.vr != null ? `${f.vr > 0 ? '+' : ''}${Math.round(f.vr)} ft/min` : '–'],
        ['Squawk', f.sq ?? '–'],
        ['Position', `${lat.toFixed(4)}, ${lon.toFixed(4)}${age > 60_000 ? tr(' (hochgerechnet)', ' (extrapolated)') : ''}`],
        [tr('Letzte Meldung', 'Last report'), fmtAge(age)],
        [tr('Quelle', 'Source'), f.src],
      ],
      alert: f.emg ? `${tr('NOTFALL', 'EMERGENCY')}: ${f.emg}` : ['7500', '7600', '7700'].includes(f.sq) ? `SQUAWK ${f.sq}` : null,
      canCockpit: !f.gnd,
      position: C.Cartesian3.fromDegrees(lon, lat, h),
    };
  }

  function emergency(f) { return f.emg || ['7500', '7600', '7700'].includes(f.sq); }

  return {
    key: 'flights',
    cull: [arcPts, arcLbs],
    start, tick, setFilter, info,
    /** Beim Auswählen: Route laden und als Bogen zeigen. */
    selected(id) {
      const f = items.get(id)?.f;
      arcFor = id;
      const r = f?.cs ? routes.get(f.cs) : null;
      if (r?.known) drawArc(id, r);
    },
    deselect() { clearArc(); },
    /** Live-Symbole aus einem Grund ausblenden (Zeitreise, Dichtekarte); die Daten laufen weiter. */
    suspend(on, reason = 'replay') {
      if (state.suspended.has(reason) === on) return;
      if (on) state.suspended.add(reason); else state.suspended.delete(reason);
      for (const it of items.values()) applyVisibility(it);
    },
    /** Für Alarme und Tour: Flugzeuge mit Notfall-Squawk. */
    emergencies() {
      const out = [];
      // fixT: Zeit der Positionsmeldung – die Alarme zählen daran, in wie vielen Meldungen der Notfall steht.
      for (const it of items.values()) if (emergency(it.f)) out.push({ id: it.f.id, name: it.name, sq: it.f.sq, emg: it.f.emg, fixT: it.fixT });
      return out;
    },
    /** Flugzeuge, deren Rufzeichen mit einem der Präfixe beginnt. */
    findCallsigns(prefixes) {
      const out = [];
      if (!prefixes.length) return out;
      for (const it of items.values()) {
        const cs = (it.f.cs ?? '').toUpperCase();
        if (cs && prefixes.some((p) => cs.startsWith(p))) out.push({ id: it.f.id, name: it.name });
      }
      return out;
    },
    /** Schnellstes Flugzeug in der Luft (für die Tour). */
    fastest() {
      let best = null;
      for (const it of items.values()) if (!it.f.gnd && it.f.gs != null && it.f.gs < 800 && (!best || it.f.gs > best.f.gs)) best = it;
      return best ? { id: best.f.id, name: best.name, gs: best.f.gs } : null;
    },
    /** Militärflüge auf dem Globus filtern: cats = Liste der Arten oder null, cc = ISO-Land oder null. */
    setMilFilter({ cats = null, cc = null } = {}) {
      state.milFilter = { cats: cats?.length ? new Set(cats) : null, cc: cc || null };
      for (const it of items.values()) if (it.f.mil) applyVisibility(it);
    },
    get milFilter() { return { cats: state.milFilter.cats ? [...state.milFilter.cats] : null, cc: state.milFilter.cc }; },
    /** Militärflugzeuge in der Luft mit Herkunftsland und Einordnung (Militär-Übersicht). */
    milList() {
      const out = [];
      for (const it of items.values()) {
        const f = it.f;
        if (!f.mil || f.gnd) continue;
        // Land und Kategorie ändern sich nicht – einmal je Flugzeug bestimmen.
        if (it.ccFor !== f.id || it.mcatType !== f.type) {
          it.ccFor = f.id; it.mcatType = f.type;
          it.cc = icaoCountry(f.id);
          it.mcat = milCategory(f.type, f.cat);
        }
        const [lat, lon] = geo(it);
        out.push({ id: f.id, name: it.name, type: f.type ?? null, cc: it.cc, mcat: it.mcat, alt: f.alt ?? null, lat, lon });
      }
      return out;
    },
    /** Alle fortgeschriebenen Positionen [Breite, Länge] (Dichtekarte). */
    *positions() {
      const t = Date.now();
      for (const it of items.values()) {
        if (!(it.f.mil ? state.mil : state.civil)) continue;
        const [lat, lon] = geo(it, t);
        yield [lat, lon];
      }
    },
    stop() { clearInterval(state.areaTimer); clearInterval(state.milTimer); clearInterval(state.globalTimer); },
    get state() { return state; },
    get count() {
      let civil = 0, mil = 0;
      for (const it of items.values()) { if (it.f.mil) mil++; else civil++; }
      return { civil, mil };
    },
    keep(id) { keepId = id; },
    hide(id) {
      const prev = state.hidden;
      state.hidden = id;
      for (const x of [prev, id]) if (x && items.has(x)) applyVisibility(items.get(x));
    },
    position(id) {
      const it = items.get(id);
      if (!it) return null;
      const [lat, lon, h] = geo(it);
      return C.Cartesian3.fromDegrees(lon, lat, h);
    },
    // Für die Cockpitsicht: Position, Kurs, Steigrate.
    pose(id) {
      const it = items.get(id);
      if (!it) return null;
      const [lat, lon, h] = geo(it);
      return { lat, lon, h, trk: heading(it), vr: it.f.vr ?? 0, gs: it.f.gs ?? 0, alt: it.f.alt ?? 0, cs: it.name };
    },
    *objects() {
      for (const it of items.values()) {
        if (!it.bb.show) continue;
        yield { layer: 'flights', id: it.f.id, label: it.name, sub: it.f.type ?? '', cls: it.cls.startsWith('mil') ? 'mil' : it.cls, position: it.bb.position };
      }
    },
    search(q) {
      const u = q.toUpperCase();
      const out = [];
      for (const it of items.values()) {
        const f = it.f;
        if ((f.cs ?? '').toUpperCase().includes(u) || (f.reg ?? '').toUpperCase().includes(u) || f.id.toUpperCase() === u) {
          out.push({ layer: 'flights', id: f.id, label: it.name, sub: `${tr('Flug', 'Flight')} · ${f.type ?? ''}` });
          if (out.length >= 8) break;
        }
      }
      return out;
    },
  };
}
