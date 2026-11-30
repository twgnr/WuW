// Auswahl, Verfolgen mit Spur und Cockpitsicht.
// Der Zustand geht über ui.onTrack / ui.onHover / ui.onCockpitFrame an die React-Oberfläche.
import { C, RAD, KT } from './util.js';
import { reticleIcon } from './icons.js';
import { tr } from '../i18n.js';

const RANGES = {
  flights: 30_000, sats: 2_000_000, ships: 6_000, quakes: 250_000, events: 300_000, cams: 2_500, fires: 120_000, launches: 60_000, wx: 400_000,
  airports: 40_000, storms: 2_500_000, volcanoes: 60_000, tsunami: 1_500_000, replay: 30_000, front: 900_000, conflict: 600_000, trade: 7_000_000,
  gpsjam: 900_000, orbits: 600_000, airalert: 900_000, frontfire: 60_000, bases: 25_000, choro: 6_000_000,
  chokepoints: 1_500_000, cables: 3_000_000, power: 1_500_000, dwd: 400_000, nina: 120_000, space: 1e9, spacewx: 4_000_000,
  trains: 15_000, fireballs: 800_000, autobahn: 8_000, avalanche: 120_000, conjunctions: 3_000_000, reentries: 2_500_000,
  sigmet: 1_500_000, navwarn: 600_000, asam: 250_000, radiation: 60_000, gauges: 25_000, internet: 3_000_000, news: 1_200_000,
};

export function createTracker(viewer, layers, ui) {
  const scene = viewer.scene;
  const camera = viewer.camera;
  const marks = scene.primitives.add(new C.BillboardCollection({ scene }));
  const trails = scene.primitives.add(new C.PolylineCollection());
  const reticle = marks.add({ image: reticleIcon(), show: false, scale: 0.7, disableDepthTestDistance: Number.POSITIVE_INFINITY, position: C.Cartesian3.ZERO });
  reticle.want = false;
  let sel = null; // { layer, id }
  let mode = 'none'; // none | follow | cockpit
  let trail = null;
  let trailPts = [];
  let lastTrail = 0;
  let lastInfo = 0;
  let ck = { hdg: 0, pitch: 0 };
  // Fängt Klicks ab, solange ein Werkzeug aktiv ist (Messen): { click(pos), rightClick(pos) } → true = erledigt
  let intercept = null;

  const layerOf = (s) => (s ? layers[s.layer] : null);

  function setMode(next) {
    mode = next;
    ui.onTrack({ mode });
  }

  function select(layer, id, { fly = false } = {}) {
    if (sel && (sel.layer !== layer || sel.id !== id)) {
      stop();
      layers[sel.layer]?.deselect?.(sel.id);
    }
    if (sel?.layer === 'sats') layers.sats.select(null);
    sel = layer ? { layer, id } : null;
    layers.flights.keep(sel?.layer === 'flights' ? id : null);
    clearTrail();
    if (!sel) {
      reticle.want = false;
      ui.onTrack({ info: null, lost: false });
      return;
    }
    if (layer === 'sats') layers.sats.select(id);
    layers[layer]?.selected?.(id);
    pushInfo(true);
    if (fly) flyTo();
  }

  function flyTo() {
    // Ebenen mit eigenem Bezugssystem (Sonnensystem) fliegen selbst
    if (layerOf(sel)?.flyTo) { layerOf(sel).flyTo(sel.id); return; }
    const pos = layerOf(sel)?.position(sel.id);
    if (!pos) return;
    camera.flyToBoundingSphere(new C.BoundingSphere(pos, 1), {
      offset: new C.HeadingPitchRange(camera.heading, -0.75, RANGES[sel.layer] ?? 100_000),
      duration: 1.8,
    });
  }

  // Infoleiste höchstens einmal pro Sekunde auffrischen.
  function pushInfo(force) {
    if (!sel) return;
    const now = performance.now();
    if (!force && now - lastInfo < 1000) return;
    lastInfo = now;
    const info = layerOf(sel).info(sel.id);
    if (!info) { ui.onTrack({ lost: true }); return; }
    // Ort für das Wetter in der Infoleiste – nicht bei Satelliten und Himmelskörpern (im All) und nicht
    // bei den Weltraumwetter-Linien (rund um den Pol, ein einzelner Ort sagt dort nichts).
    let at = null;
    const pos = ['sats', 'space', 'spacewx', 'conjunctions'].includes(sel.layer) ? null : layerOf(sel).position(sel.id);
    if (pos) {
      const c = C.Cartographic.fromCartesian(pos);
      if (c) at = { lat: c.latitude / RAD, lon: c.longitude / RAD };
    }
    ui.onTrack({
      lost: false,
      info: {
        kind: info.kind, title: info.title, subtitle: info.subtitle ?? '', alert: info.alert ?? null,
        rows: info.rows, canCockpit: Boolean(info.canCockpit),
        image: info.image ?? null, video: info.video ?? null, refresh: info.refresh ?? null,
        live: Boolean(info.live), imageLink: info.imageLink ?? null,
        link: info.link && /^https?:\/\//.test(info.link) ? info.link : undefined,
        imageCredit: info.imageCredit ?? null, note: info.note ?? null,
        links: (info.links ?? []).map((l) => (l.url && !/^https?:\/\//.test(l.url) ? { ...l, url: undefined } : l)),
        passes: Boolean(info.passes), layer: sel.layer, id: String(sel.id),
        at,
      },
    });
  }

  function clearTrail() {
    if (trail) trails.remove(trail);
    trail = null;
    trailPts = [];
  }

  function recordTrail(pos) {
    const now = performance.now();
    if (now - lastTrail < 1000 || !(sel.layer === 'flights' || sel.layer === 'ships')) return;
    lastTrail = now;
    trailPts.push(C.Cartesian3.clone(pos));
    if (trailPts.length > 900) trailPts.shift();
    if (trailPts.length < 2) return;
    if (!trail) {
      trail = trails.add({
        positions: trailPts, width: 3,
        material: C.Material.fromType('PolylineGlow', { color: C.Color.fromCssColorString('#7cffb2').withAlpha(0.9), glowPower: 0.2 }),
      });
    } else trail.positions = trailPts;
  }

  // ── Verfolgen ──
  function follow() {
    if (!sel) return;
    if (mode === 'cockpit') exitCockpit();
    if (mode === 'follow') { stop(); return; }
    // Sonnensystem: Verfolgen heißt, den Fokus auf das Objekt legen
    if (layerOf(sel)?.follow) { layerOf(sel).follow(sel.id); return; }
    const pos = layerOf(sel).position(sel.id);
    if (!pos) return;
    camera.lookAt(pos, new C.HeadingPitchRange(camera.heading, -0.6, RANGES[sel.layer] ?? 100_000));
    setMode('follow');
  }

  function stop() {
    if (mode === 'cockpit') exitCockpit();
    if (mode === 'follow') camera.lookAtTransform(C.Matrix4.IDENTITY);
    if (mode !== 'none') setMode('none');
  }

  // ── Cockpit ──
  function cockpit() {
    if (!sel || sel.layer !== 'flights') { ui.toast(tr('Cockpit gibt es nur für Flugzeuge.', 'Cockpit view is only available for aircraft.')); return; }
    const pose = layers.flights.pose(sel.id);
    if (!pose) return;
    if (mode === 'follow') camera.lookAtTransform(C.Matrix4.IDENTITY);
    ck = { hdg: pose.trk, pitch: 0 };
    layers.flights.hide(sel.id);
    scene.screenSpaceCameraController.enableInputs = false;
    document.body.classList.add('in-cockpit');
    ui.onHover(null);
    setMode('cockpit');
  }

  function exitCockpit() {
    layers.flights.hide(null);
    scene.screenSpaceCameraController.enableInputs = true;
    document.body.classList.remove('in-cockpit');
    setMode('none');
    const pos = sel ? layerOf(sel)?.position(sel.id) : null;
    if (pos) camera.lookAt(pos, new C.HeadingPitchRange(ck.hdg * RAD, -0.5, 25_000));
    camera.lookAtTransform(C.Matrix4.IDENTITY);
  }

  function cockpitFrame() {
    const p = layers.flights.pose(sel.id);
    if (!p) { exitCockpit(); ui.toast(tr('Signal verloren – Cockpit beendet.', 'Signal lost – cockpit view ended.')); return; }
    // Weich nachführen, damit neue Kursmeldungen nicht ruckeln.
    const d = ((p.trk - ck.hdg + 540) % 360) - 180;
    ck.hdg = (ck.hdg + d * 0.04 + 360) % 360;
    const climb = p.gs > 40 ? Math.atan2(p.vr * 0.00508, p.gs * KT) / RAD : 0;
    ck.pitch += (climb - ck.pitch) * 0.05;
    camera.setView({
      destination: C.Cartesian3.fromDegrees(p.lon, p.lat, p.h + 3),
      orientation: { heading: ck.hdg * RAD, pitch: (ck.pitch - 4) * RAD, roll: 0 },
    });
    ui.onCockpitFrame({ pitch: ck.pitch - 4, gs: p.gs, alt: p.alt, vr: p.vr });
  }

  // Wird vor jedem Bild aufgerufen.
  function frame() {
    if (!sel) return;
    const pos = layerOf(sel).position(sel.id);
    if (pos) {
      reticle.position = pos;
      reticle.want = mode !== 'cockpit'; // gezeichnet nur vor dem Horizont (engine.js)
      recordTrail(pos);
      if (mode === 'follow') camera.lookAtTransform(C.Transforms.eastNorthUpToFixedFrame(pos));
    } else reticle.want = false;
    if (mode === 'cockpit') cockpitFrame();
    pushInfo(false);
  }

  function escape() {
    if (mode !== 'none') { stop(); return; }
    select(null);
  }

  // Klick und Hover
  const handler = new C.ScreenSpaceEventHandler(scene.canvas);
  const pickId = (pos) => {
    const picked = scene.pick(pos);
    const id = picked?.id ?? picked?.primitive?.id;
    return id && typeof id === 'object' && id.layer ? id : null;
  };
  handler.setInputAction((ev) => {
    if (mode === 'cockpit') return;
    if (intercept?.click(ev.position)) return;
    const id = pickId(ev.position);
    if (id) select(id.layer, id.id);
  }, C.ScreenSpaceEventType.LEFT_CLICK);

  // Wetter an einer beliebigen Stelle: Nadel setzen und auswählen.
  function weatherAt(lat, lon) {
    if (!layers.wx || mode === 'cockpit') return;
    select('wx', layers.wx.place(lat, lon));
  }
  // Rechtsklick ohne Ziehen (Rechtsziehen zoomt weiterhin)
  handler.setInputAction((ev) => {
    if (mode === 'cockpit') return;
    if (intercept?.rightClick(ev.position)) return;
    const ray = camera.getPickRay(ev.position);
    const p = (ray && scene.globe.show && scene.globe.pick(ray, scene)) || camera.pickEllipsoid(ev.position, scene.globe.ellipsoid);
    if (!p) return;
    const c = C.Cartographic.fromCartesian(p);
    weatherAt(c.latitude / RAD, c.longitude / RAD);
  }, C.ScreenSpaceEventType.RIGHT_CLICK);

  let hoverAt = 0;
  let hovering = false;
  handler.setInputAction((ev) => {
    const now = performance.now();
    if (now - hoverAt < 90) return;
    hoverAt = now;
    const id = mode === 'cockpit' ? null : pickId(ev.endPosition);
    const info = id ? layers[id.layer]?.info(id.id) : null;
    if (!info) {
      if (hovering) { hovering = false; ui.onHover(null); scene.canvas.style.cursor = ''; }
      return;
    }
    hovering = true;
    ui.onHover({ title: info.title, kind: info.kind, x: ev.endPosition.x, y: ev.endPosition.y });
    scene.canvas.style.cursor = 'pointer';
  }, C.ScreenSpaceEventType.MOUSE_MOVE);

  return {
    select, follow, cockpit, escape, frame, flyTo, weatherAt,
    close() { stop(); select(null); },
    get mode() { return mode; },
    set intercept(v) { intercept = v; },
    cull: [marks],
    get selection() { return sel; },
    destroy() {
      handler.destroy();
      document.body.classList.remove('in-cockpit');
    },
  };
}
