// Sonnensystem im selben Globus: Sonne, Planeten, Mond, Zwergplaneten, rund 11.000 Asteroiden und Kometen
// und Raumsonden, mit Bahnen. Die Ebene erwacht erst, wenn sich die Kamera weiter als SHOW_DIST von der
// Erde entfernt – in Erdnähe wird nichts geladen und nichts gerechnet.
//
// Bezugssysteme: Cesium rechnet in erdfesten Koordinaten, die sich einmal am Tag drehen. Draußen im
// Sonnensystem würde sich damit alles um die Erde drehen. Deshalb hängt die Kamera ab ENGAGE_DIST an
// einem eigenen Bezugssystem: Mittelpunkt ist das Objekt im Fokus, die Achsen sind die der Ekliptik
// (z = Nordpol der Ekliptik, Bahnen liegen waagerecht). Die Erde dreht sich darunter, wie sie es tut.
// Alle Objekte liegen heliozentrisch (ICRF) in Sammlungen, deren Modellmatrix sie in jedem Bild nach
// erdfest umrechnet – so muss nicht jeder Punkt einzeln umgerechnet werden.
//
// Zeit: viewer.clock – dieselbe Uhr, nach der Cesium Sonne, Mond und Beleuchtung zeichnet. Der
// Zeitraffer stellt nur deren Geschwindigkeit um; in Erdnähe geht sie wieder auf jetzt.
import { C, api, clock, fmtDist } from '../util.js';
import {
  AU, PLANETS, SUN, MOON, jdOf, planetPosition, planetOrbit, bodyFromRow, bodyPosition, craftPosition, orbitPoints, ECLIPTIC_AXES,
  setPlanetEphemeris, moonKepler, moonOrbitPoints,
} from '../solar.js';
import { createSunSphere, sunAxes, sunDir, sunRotation, cmeEarthHit } from '../sun.js';
import { createPlanet, createMoonSphere, TEXTURE_CREDIT } from '../planets3d.js';
import { LOCALE, num, tr } from '../../i18n.js';

const DAY = 86400_000;
const CME_MAX_DIST = 3 * AU;   // weiter draußen ist ein Auswurf verweht
const CME_MAX_AGE = 6 * DAY;
const SDO_REFRESH = 15 * 60_000;
// Magnetische Klasse einer Region: je komplexer (Delta), desto eher starke Flares
const regionColor = (mag) => (/D/i.test(mag ?? '') ? '#ff4d4d' : /G/i.test(mag ?? '') ? '#ffa94d' : '#ffe066');
const MAG_NAMES = {
  A: tr('Alpha (einfach)', 'Alpha (simple)'), B: tr('Beta (zweipolig)', 'Beta (bipolar)'), BG: tr('Beta-Gamma (komplex)', 'Beta-gamma (complex)'),
  BGD: tr('Beta-Gamma-Delta (sehr komplex)', 'Beta-gamma-delta (very complex)'), BD: tr('Beta-Delta (komplex)', 'Beta-delta (complex)'), G: 'Gamma', GD: tr('Gamma-Delta', 'Gamma-delta'),
};
const fmtWhen = (t) => new Date(t).toLocaleString(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const MAX_DIST = 300 * AU; // weiter hinaus gibt es nichts mehr zu sehen (Voyager 1: etwa 170 AE)
const SHOW_DIST = 3e7;     // ab hier (Abstand vom Erdmittelpunkt) wird das Sonnensystem gezeigt
const ENGAGE_DIST = 6e7;   // ab hier hängt die Kamera am Bezugssystem des Sonnensystems
const RELEASE_DIST = 4e7;  // darunter (Fokus Erde) wieder erdfest
const LIGHT = 299_792_458;
const BODY_STEP_MS = 100;  // Kleinkörper höchstens zehnmal pro Sekunde neu rechnen
const FLY_MS = 2600;

const CLASS_NAMES = {
  MBA: tr('Hauptgürtel', 'Main belt'), IMB: tr('Innerer Hauptgürtel', 'Inner main belt'), OMB: tr('Äußerer Hauptgürtel', 'Outer main belt'),
  APO: tr('Apollo – kreuzt die Erdbahn', 'Apollo – crosses Earth\'s orbit'), ATE: tr('Aten – kreuzt die Erdbahn', 'Aten – crosses Earth\'s orbit'),
  AMO: tr('Amor – erdnah', 'Amor – near-Earth'), IEO: tr('Atira – innerhalb der Erdbahn', 'Atira – inside Earth\'s orbit'), TJN: tr('Jupiter-Trojaner', 'Jupiter trojan'),
  CEN: tr('Zentaur', 'Centaur'), TNO: tr('Transneptun-Objekt', 'Trans-Neptunian object'), MCA: tr('Marsbahnkreuzer', 'Mars-crosser'), AST: 'Asteroid',
  JFc: tr('Jupiter-Familie', 'Jupiter family'), JFC: tr('Jupiter-Familie', 'Jupiter family'), HTC: tr('Halley-Typ', 'Halley-type'), ETc: tr('Encke-Typ', 'Encke-type'),
  CTc: tr('Chiron-Typ', 'Chiron-type'), COM: tr('Komet', 'Comet'),
};
const DWARFS = /^(1 Ceres|134340 Pluto|136199 Eris|136108 Haumea|136472 Makemake)\b/;
const NAMED = /^(4 Vesta|2 Pallas|3 Juno|10 Hygiea|99942 Apophis|101955 Bennu|162173 Ryugu|433 Eros|65803 Didymos|16 Psyche|1P\/Halley|2P\/Encke|67P\/Churyumov)/;

function bodyColor(b) {
  if (b.kind === 'c') return '#66d9ff';
  if (b.pha) return '#ff6b6b';
  if (b.neo) return '#ffa94d';
  if (b.cls === 'TNO') return '#74c0fc';
  if (b.cls === 'TJN') return '#d0bfff';
  if (b.cls === 'CEN') return '#63e6be';
  return '#c4b393'; // Hauptgürtel
}

const fmtSpeed = (ms) => `${(ms / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} km/s`;
function fmtLight(m) {
  const s = m / LIGHT;
  if (s < 60) return `${num(s, 1)} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} h`;
}
const fmtYears = (y) => (y < 2 ? `${Math.round(y * 365.25).toLocaleString(LOCALE)} ${tr('Tage', 'days')}` : `${y.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} ${tr('Jahre', 'years')}`);
const fmtKm = (m) => `${Math.round(m / 1000).toLocaleString(LOCALE)} km`;
const designation = (name) => name.match(/\(([^)]+)\)/)?.[1] ?? name.replace(/^\d+\s+/, '');
// Kurzname ohne vorläufige Bezeichnung – Objekte, die nur eine haben („(2026 WK1)“), behalten sie
const shortOf = (name) => name.replace(/\s*\([^)]*\)$/, '') || designation(name);

// ── Nahe Vorbeiflüge an der Erde (JPL Close-Approach Data, /api/neo/…) ──
const AU_KM = 149_597_870.7;
const LD_KM = 384_400;
const NEO_REFRESH = 3 * 3600_000;
const NEO_LABEL_FAR = 0.3 * AU;
const NEO_MOON_COLOR = '#ff4d4d';
// Bezeichnung für die CAD: Nummer, sonst die vorläufige Bezeichnung
const cadDes = (name) => name.match(/^(\d+)(\s|$)/)?.[1] ?? designation(name);
// Nur Objekte, deren Bahn der Erdbahn nahekommen kann (Perihel unter 1,3 AE), haben Vorbeiflüge in der CAD
const mayApproach = (b) => b && b.kind !== 'c' && (b.neo || b.pha || b.a * (1 - b.e) < 1.3);
const ldText = (au) => {
  const ld = (au * AU_KM) / LD_KM;
  return ld.toLocaleString(LOCALE, { maximumFractionDigits: ld < 1 ? 2 : 1 });
};
function relDays(t) {
  const d = (t - Date.now()) / DAY;
  if (Math.abs(d) < 1) return d >= 0 ? `in ${Math.max(1, Math.round(d * 24))} h` : tr(`vor ${Math.max(1, Math.round(-d * 24))} h`, `${Math.max(1, Math.round(-d * 24))} h ago`);
  if (Math.abs(d) < 730) return d >= 0 ? tr(`in ${Math.round(d)} Tagen`, `in ${Math.round(d)} days`) : tr(`vor ${Math.round(-d)} Tagen`, `${Math.round(-d)} days ago`);
  return d >= 0 ? tr(`in ${Math.round(d / 365.25)} Jahren`, `in ${Math.round(d / 365.25)} years`) : tr(`vor ${Math.round(-d / 365.25)} Jahren`, `${Math.round(-d / 365.25)} years ago`);
}
// „13.04.2029, 21:46 (in 3 Jahren) · 0,1 Mondentfernungen (38.000 km) · 7,4 km/s“
function fmtApproach(a) {
  const when = new Date(a.t).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const km = Math.round((a.dist * AU_KM) / 1000) * 1000;
  const sigma = a.sigma && !String(a.sigma).startsWith('<') ? ` ± ${String(a.sigma).replace('_', ' d ')} h` : '';
  return `${when}${sigma} (${relDays(a.t)}) · ${ldText(a.dist)} ${tr('Mondentfernungen', 'lunar distances')} (${km.toLocaleString(LOCALE)} km) · ${a.v.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} km/s`;
}
// Größe aus der Helligkeit H bei unbekannter Rückstrahlung (Albedo 0,25 bis 0,05)
function sizeFromH(H) {
  if (H == null) return null;
  const d = (p) => (1329 / Math.sqrt(p)) * 10 ** (-H / 5) * 1000; // m
  const fmt = (m) => (m >= 1000 ? `${(m / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} km` : `${Math.round(m)} m`);
  return `≈ ${fmt(d(0.25))} – ${fmt(d(0.05))}`;
}

export function createSpace(viewer, ui) {
  const scene = viewer.scene;
  const camera = viewer.camera;

  // ── Zustand ──
  const state = { on: true, active: false, engaged: false, loaded: false, loading: false, error: null };
  const show = { bodies: true, comets: true, craft: true, orbits: true, sun: true, moons: true };
  // Sonnenaktivität (/api/spacewx) und gewählter SDO-Kanal
  const swx = { data: null, t: 0, error: null, channel: 'HMIIC', channels: null };
  // Nahe Vorbeiflüge (7 Tage zurück bis 60 voraus, unter 0,05 AE); id = Objekt im Sonnensystem oder null
  const neo = { list: [], t: 0, error: null, loading: false };
  const items = new Map(); // id → { id, kind, name, color, r, helio, point, label, b (Kleinkörper), c (Sonde) }
  let focus = { id: 'p:earth', at: null };
  let anim = null;
  let selectedId = null;
  let lastBodies = 0;
  let lastUi = 0;
  let orbitJd = null;

  // ── Rechengrößen je Bild ──
  const R = new C.Matrix3();          // ICRF → erdfest
  const RE = new C.Matrix3();         // Ekliptik → erdfest
  const E = new C.Matrix3(...ECLIPTIC_AXES[0].map((_, row) => ECLIPTIC_AXES.map((col) => col[row])).flat());
  const sunGeo = new C.Cartesian3();  // Sonne von der Erde aus (ICRF)
  const earthHelio = new C.Cartesian3();
  const moonGeo = new C.Cartesian3();
  const M = new C.Matrix4();          // heliozentrisch (ICRF) → erdfest
  const T = new C.Matrix4();
  const lastSet = new C.Matrix4();
  const center = new C.Cartesian3();  // heliozentrischer Mittelpunkt der Kamera
  const camHelio = new C.Cartesian3();
  const tmp = new C.Cartesian3(), tmp2 = new C.Cartesian3(), arr = [0, 0, 0];
  const sp = new C.Cartesian3(), sd = new C.Cartesian3(), su = new C.Cartesian3(), sr = new C.Cartesian3();
  let ms = Date.now(), jd = jdOf(ms);

  function updateFrame() {
    const time = viewer.clock.currentTime;
    C.CelestialFrameTransforms.computeIcrfToCentralBodyFixedMatrix(time, R);
    C.Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(time, sunGeo);
    C.Simon1994PlanetaryPositions.computeMoonPositionInEarthInertialFrame(time, moonGeo);
    C.Cartesian3.negate(sunGeo, earthHelio);
    C.Matrix4.fromRotationTranslation(R, C.Matrix3.multiplyByVector(R, sunGeo, tmp), M);
    C.Matrix3.multiply(R, E, RE);
    ms = C.JulianDate.toDate(time).getTime();
    jd = jdOf(ms);
    // Kamera heliozentrisch: erdfest → ICRF (R ist eine Drehung, die Umkehrung also die Transponierte)
    const rt = C.Matrix3.transpose(R, scratchM3);
    C.Matrix3.multiplyByVector(rt, camera.positionWC, camHelio);
    C.Cartesian3.subtract(camHelio, sunGeo, camHelio);
  }
  const scratchM3 = new C.Matrix3();

  // ── Darstellung ──
  const pts = scene.primitives.add(new C.PointPrimitiveCollection());
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const orbits = scene.primitives.add(new C.PolylineCollection());
  const selOrbit = scene.primitives.add(new C.PolylineCollection());
  const cmeLines = scene.primitives.add(new C.PolylineCollection());
  const spheres = new Map(); // id → Primitive (Sonne und Planeten außer Erde; Mond zeichnet Cesium)
  // Mondbahnen je Planet: eigene Sammlung, deren Modellmatrix mit dem Planeten mitwandert
  const moonOrbits = { jupiter: scene.primitives.add(new C.PolylineCollection()), saturn: scene.primitives.add(new C.PolylineCollection()) };
  for (const c of Object.values(moonOrbits)) c.show = false;
  const collections = [pts, labels, orbits, selOrbit, cmeLines];
  for (const c of collections) c.show = false;

  const LABEL_FONT = '12px "Cascadia Mono", Consolas, monospace';
  // labelFar: Beschriftung nur bis zu diesem Abstand der Kamera (Meter) – sonst ballen sich in der
  // Übersicht die Namen der Sonden und kleinen Asteroiden rund um die Erde zu einem Knäuel.
  function addItem(id, kind, name, color, { r = 0, size = 3, label = false, labelFar = null, b = null, c = null } = {}) {
    const it = { id, kind, name, color, r, b, c, labelFar, helio: new C.Cartesian3(), ok: true };
    it.point = pts.add({ position: C.Cartesian3.ZERO, pixelSize: size, color: C.Color.fromCssColorString(color), id: { layer: 'space', id } });
    if (size >= 5) { it.point.outlineColor = C.Color.BLACK.withAlpha(0.6); it.point.outlineWidth = 1; }
    if (label) it.label = addLabel(it, labelFar);
    items.set(id, it);
    return it;
  }
  function addLabel(it, far = null) {
    return labels.add({
      distanceDisplayCondition: far ? new C.DistanceDisplayCondition(0, far) : undefined,
      position: C.Cartesian3.ZERO, text: it.name, font: LABEL_FONT, fillColor: C.Color.fromCssColorString(it.color),
      outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
      pixelOffset: new C.Cartesian2(9, -2), horizontalOrigin: C.HorizontalOrigin.LEFT, verticalOrigin: C.VerticalOrigin.CENTER,
      // vor die Kugel rücken, sonst verdeckt der Planet seine eigene Beschriftung
      eyeOffset: new C.Cartesian3(0, 0, -(it.r * 1.3 || 0)), id: { layer: 'space', id: it.id },
    });
  }
  // Feste Körper sofort anlegen; Kleinkörper und Sonden erst beim ersten Ausflug laden.
  addItem('sun', 'sun', SUN.name, SUN.color, { r: SUN.r, size: 12, label: true });
  const sun = createSunSphere(scene, SUN.r, { layer: 'space', id: 'sun' });
  spheres.set('sun', sun.primitive);
  const earthDir = new C.Cartesian3();
  const axes = sunAxes(new C.Cartesian3(1, 0, 0));
  // Planeten mit Oberfläche, Achse und Sonnenlicht (die Erde zeichnet Cesium selbst)
  const globes = new Map();
  for (const [key, p] of Object.entries(PLANETS)) {
    addItem(`p:${key}`, 'planet', p.name, p.color, { r: p.r, size: key === 'earth' ? 7 : 8, label: true });
    if (key !== 'earth') globes.set(`p:${key}`, createPlanet(scene, key, { layer: 'space', id: `p:${key}` }));
  }
  addItem('moon', 'moon', MOON.name, MOON.color, { r: MOON.r, size: 5, label: true });

  // ── Mehrkörper-Rechnung im Web Worker (public/workers/nbody.js) ──
  // Der Worker liefert alle paar hundert Millisekunden die Lage aller Kleinkörper zu seiner Zeit nb.jd.
  // Zwischen zwei Lieferungen (und während er im Zeitraffer hinterherrechnet) kommt die Zweikörper-
  // Änderung seit nb.jd dazu: Lage = Mehrkörper(nb.jd) + [Kepler(jetzt) − Kepler(nb.jd)].
  const nb = { worker: null, items: [], jd: null, pos: null, kep: null, progress: 0, perturbed: true, error: null, lastTarget: null, lastSend: 0 };
  const NB_BLEND_DAYS = 60; // weiter auseinander: lieber reine Zweikörperrechnung, bis der Worker aufholt

  function startNbody(planetTable, elems) {
    try {
      const w = new Worker('/workers/nbody.js', { type: 'module', name: 'WUW Bahnen' });
      w.onmessage = (ev) => {
        const m = ev.data;
        if (m.type === 'progress') nb.progress = m.p;
        else if (m.type === 'state') {
          nb.pos = m.pos;
          nb.jd = m.jd;
          nb.perturbed = m.perturbed;
          // Zweikörper-Lage zur Zeit des Workers, für die Differenz
          nb.kep ??= new Float64Array(nb.items.length * 3);
          for (let i = 0; i < nb.items.length; i++) {
            bodyPosition(nb.items[i].b, m.jd, arr);
            nb.kep[i * 3] = arr[0]; nb.kep[i * 3 + 1] = arr[1]; nb.kep[i * 3 + 2] = arr[2];
          }
          lastBodies = 0;
        }
      };
      w.onerror = (e) => { nb.error = e.message || tr('Bahnrechnung fehlgeschlagen', 'Orbit computation failed'); };
      w.postMessage({ type: 'init', planets: planetTable, elems, jd }, [elems.buffer]);
      nb.worker = w;
      nb.lastTarget = jd;
    } catch (err) {
      nb.error = err.message;
    }
  }

  function steerNbody(now) {
    if (!nb.worker || Math.abs(jd - nb.lastTarget) < 0.1 || now - nb.lastSend < 100) return;
    nb.worker.postMessage({ type: 'target', jd });
    nb.lastTarget = jd;
    nb.lastSend = now;
  }

  // Ausgewähltes Objekt: exakte Bahn von JPL Horizons (Lage in km, 1 bzw. 10 Tage Abstand)
  const toTrack = (p) => ({ t0: p.t0, step: p.step, pos: Array.from({ length: p.pos.length / 3 }, (_, i) => [p.pos[i * 3], p.pos[i * 3 + 1], p.pos[i * 3 + 2]]) });
  async function loadEphemeris(it) {
    if (!it?.b || it.ephem || it.ephemLoading) return;
    it.ephemLoading = true;
    try {
      const e = await api(`/api/space/ephem?name=${encodeURIComponent(it.b.name)}`);
      it.ephem = { fine: toTrack(e.fine), coarse: toTrack(e.coarse) };
      if (selectedId === it.id) showSelOrbit(it);
      lastBodies = 0;
    } catch (err) {
      it.ephemError = err.message;
    } finally {
      it.ephemLoading = false;
    }
  }
  const ephemAt = (it, t, out) => (it.ephem ? craftPosition(it.ephem.fine, t, out) ?? craftPosition(it.ephem.coarse, t, out) : null);

  // Lage eines Kleinkörpers (m): JPL-Bahn, sonst Mehrkörper mit Zweikörper-Differenz, sonst Zweikörper
  function bodyNow(it, out) {
    if (it.ephem && ephemAt(it, ms, out)) { it.mode = 'jpl'; return out; }
    bodyPosition(it.b, jd, out);
    if (nb.pos && it.nb != null && Math.abs(jd - nb.jd) < NB_BLEND_DAYS) {
      const i = it.nb * 3;
      out[0] = nb.pos[i] * AU + (out[0] - nb.kep[i]);
      out[1] = nb.pos[i + 1] * AU + (out[1] - nb.kep[i + 1]);
      out[2] = nb.pos[i + 2] * AU + (out[2] - nb.kep[i + 2]);
      it.mode = nb.perturbed ? 'nbody' : 'sun';
    } else it.mode = 'kepler';
    return out;
  }

  async function load() {
    if (state.loaded || state.loading) return;
    state.loading = true;
    try {
      const [bodies, craft, eph, moonData] = await Promise.allSettled([
        api('/api/space/bodies'), api('/api/space/craft'), api('/api/space/planets'), api('/api/space/moons'),
      ]);
      if (eph.status === 'fulfilled') { setPlanetEphemeris(eph.value); orbitJd = null; }
      if (moonData.status === 'fulfilled') {
        for (const mo of moonData.value.list) {
          const it = addItem(`m:${mo.id}`, 'pmoon', mo.name, mo.color, { r: mo.r, size: mo.r > 1e6 ? 4 : 3, label: true, labelFar: 0.12 * AU });
          it.moon = { ...mo, track: { t0: mo.t0, step: mo.step, pos: Array.from({ length: mo.pos.length / 3 }, (_, i) => [mo.pos[i * 3], mo.pos[i * 3 + 1], mo.pos[i * 3 + 2]]) } };
          it.sphere = createMoonSphere(scene, { layer: 'space', id: it.id }, mo.r, mo.color);
          moonOrbits[mo.planet]?.add({
            positions: moonOrbitPoints(mo.el).map((q) => new C.Cartesian3(q[0], q[1], q[2])), width: 1,
            material: C.Material.fromType('Color', { color: C.Color.fromCssColorString(mo.color).withAlpha(0.35) }),
          });
        }
      }
      const elems = [];
      if (bodies.status === 'fulfilled') {
        for (const row of bodies.value.list) {
          const b = bodyFromRow(row);
          if (b.M0 == null) continue;
          const dwarf = DWARFS.test(b.name);
          const named = dwarf || NAMED.test(b.name);
          const shortName = b.kind === 'c' ? b.name : shortOf(b.name);
          const it = addItem(`b:${b.name}`, dwarf ? 'dwarf' : b.kind === 'c' ? 'comet' : 'asteroid', shortName, dwarf ? '#ffffff' : bodyColor(b),
            { size: dwarf ? 5 : named ? 4 : b.kind === 'c' ? 3 : 2, label: named, labelFar: dwarf ? null : 4 * AU, b });
          // Für die Mehrkörper-Rechnung: Elemente zur Epoche (ohne mittlere Anomalie: aus der Perihelzeit)
          const [, , a, e, i, om, w, ma, epoch, tp] = row;
          const ep = epoch ?? tp;
          it.nb = nb.items.length;
          nb.items.push(it);
          elems.push(a, e, i, om, w, ma ?? (0.9856076686 / a ** 1.5) * (ep - tp), ep);
        }
      }
      if (craft.status === 'fulfilled') {
        for (const c of craft.value.list) addItem(`c:${c.id}`, 'craft', c.name, '#7cffb2', { size: 6, label: true, labelFar: 3 * AU, c });
      }
      if (eph.status === 'fulfilled' && elems.length) startNbody(eph.value, new Float64Array(elems));
      state.error = bodies.status === 'rejected' ? bodies.reason.message : craft.status === 'rejected' ? craft.reason.message : null;
      state.loaded = true;
      lastBodies = 0;
      applyShow();
      loadNeo();
    } catch (err) {
      state.error = err.message;
    } finally {
      state.loading = false;
    }
  }

  // ── Nahe Vorbeiflüge: Liste laden, fehlende Objekte nachtragen, Ziele beschriften ──
  async function loadNeo() {
    if (neo.loading) return;
    neo.loading = true;
    try {
      const d = await api('/api/neo/approaches');
      // Kleine, frisch entdeckte Objekte stehen nicht im Grunddatensatz: mit ihren Bahnelementen nachtragen.
      // Sie laufen nicht in der Mehrkörper-Rechnung mit (Zweikörper), die nächsten bekommen die JPL-Bahn.
      for (const row of d.rows ?? []) {
        const id = `b:${row[0]}`;
        if (items.has(id)) continue;
        const b = bodyFromRow(row);
        if (b.M0 == null) continue;
        const it = addItem(id, 'asteroid', shortOf(b.name), bodyColor(b), { size: 3, b });
        it.neoOnly = true;
      }
      const now = Date.now();
      neo.list = (d.list ?? []).map((a) => ({ ...a, id: items.has(`b:${a.name}`) ? `b:${a.name}` : null }));
      // Je Objekt der Vorbeiflug im Fenster: der nächste künftige, sonst der letzte
      for (const it of items.values()) if (it.b) it.cadWin = null;
      for (const a of neo.list) {
        const it = a.id && items.get(a.id);
        if (!it) continue;
        const cur = it.cadWin;
        if (!cur || (cur.t < now && a.t >= now) || (a.t >= now && a.t < cur.t) || (a.t < now && cur.t < now && a.t > cur.t)) it.cadWin = a;
      }
      // Beschriften: die nächsten fünf und alle innerhalb der Mondentfernung
      const upcoming = neo.list.filter((a) => a.t >= now - 6 * 3600_000).slice(0, 5);
      const tagged = new Set([...upcoming, ...neo.list.filter((a) => a.moon)].map((a) => a.id).filter(Boolean));
      for (const it of items.values()) {
        if (it.neoLabel && !tagged.has(it.id)) { labels.remove(it.label); it.label = null; it.neoLabel = false; }
      }
      for (const id of tagged) {
        const it = items.get(id);
        if (neo.list.some((a) => a.id === id && a.moon)) {
          it.color = NEO_MOON_COLOR;
          it.point.color = C.Color.fromCssColorString(NEO_MOON_COLOR);
        }
        if (!it.label) { it.label = addLabel(it, NEO_LABEL_FAR); it.neoLabel = true; }
      }
      neo.t = now;
      neo.error = d.error ?? null;
      applyShow();
      lastBodies = 0;
      emitUi(true);
      // Nachgetragene unter den nächsten fünf: genaue Bahn von JPL Horizons, nacheinander
      for (const a of upcoming) {
        const it = a.id && items.get(a.id);
        if (it?.neoOnly && state.active) await loadEphemeris(it);
      }
    } catch (err) {
      neo.error = err.message;
      neo.t = Date.now() - NEO_REFRESH + 5 * 60_000; // nach einem Fehler in 5 Minuten noch einmal
    } finally {
      neo.loading = false;
    }
  }

  // Künftige Vorbeiflüge eines ausgewählten Objekts bis 2200 (der nächste und der engste)
  async function loadApproach(it) {
    if (!mayApproach(it?.b) || it.approach !== undefined || it.approachLoading) return;
    it.approachLoading = true;
    try {
      it.approach = await api(`/api/neo/approach?des=${encodeURIComponent(cadDes(it.b.name))}`);
    } catch {
      it.approach = null;
    } finally {
      it.approachLoading = false;
    }
  }

  function visible(it) {
    if (it.kind === 'asteroid') return show.bodies;
    if (it.kind === 'comet') return show.comets;
    if (it.kind === 'craft') return show.craft && it.ok;
    if (it.kind === 'region' || it.kind === 'cme') return show.sun && it.ok;
    if (it.kind === 'pmoon') return show.moons;
    return true;
  }

  // Mond relativ zu seinem Planeten (m, ICRF): genau aus Horizons im Fenster ±15 Tage, sonst Bahnelemente
  function moonRel(it, t, out) {
    return craftPosition(it.moon.track, t, out) ?? moonKepler(it.moon.el, t, out);
  }

  function removeItem(it) {
    pts.remove(it.point);
    if (it.label) labels.remove(it.label);
    if (it.selLabel) labels.remove(it.selLabel);
    items.delete(it.id);
  }

  // ── Sonnenaktivität: aktive Regionen und koronale Massenauswürfe (alle 5 Minuten) ──
  async function loadSwx() {
    if (swx.loading) return;
    swx.loading = true;
    try {
      const [d, ch] = await Promise.all([api('/api/spacewx'), swx.channels ? null : api('/api/sun/channels')]);
      if (ch) swx.channels = ch;
      swx.data = d;
      swx.error = null;
      rebuildSwxItems();
    } catch (err) {
      swx.error = err.message;
    } finally {
      swx.loading = false;
      swx.t = Date.now();
    }
  }

  function rebuildSwxItems() {
    for (const it of [...items.values()]) if (it.kind === 'region' || it.kind === 'cme') removeItem(it);
    const d = swx.data;
    if (!d) return;
    swx.obsT = d.regions?.date ? Date.parse(`${d.regions.date}T00:00:00Z`) : Date.now();
    for (const r of d.regions?.list ?? []) {
      const it = addItem(`ar:${r.id}`, 'region', `AR ${r.id + 10000}`, regionColor(r.mag), { size: 5, label: true, labelFar: 80 * SUN.r });
      it.region = r;
    }
    for (const c of d.cmes ?? []) {
      const earth = cmeEarthHit(c);
      const it = addItem(`cme:${c.id}`, 'cme', `CME ${Math.round(c.speed)} km/s${earth ? tr(' → Erde', ' → Earth') : ''}`, earth ? '#ff4d4d' : '#ff922b', { size: 6, label: true, labelFar: 2.5 * AU });
      it.cme = c;
      it.earth = earth;
      it.ok = false;
    }
    applyShow();
    lastCme = 0;
  }

  // Front des Auswurfs mit gleichbleibender Geschwindigkeit nach außen, als Kegel (Ring und vier Kanten)
  let lastCme = 0;
  const ringU = new C.Cartesian3(), ringV = new C.Cartesian3(), dirTmp = new C.Cartesian3();
  function updateCmes(now) {
    if (now - lastCme < 200) return;
    lastCme = now;
    cmeLines.removeAll();
    for (const it of items.values()) {
      if (it.kind !== 'cme') continue;
      const c = it.cme;
      const dist = Math.max(1.2 * SUN.r, 21.5 * SUN.r + c.speed * (ms - c.t21));
      const ok = ms >= (c.start ?? c.t21) && ms - c.t21 < CME_MAX_AGE && dist < CME_MAX_DIST;
      if (ok !== it.ok) { it.ok = ok; it.point.show = visible(it); if (it.label) it.label.show = it.point.show; }
      if (!ok || !show.sun) continue;
      const dir = sunDir(axes, c.lat, c.lon, dirTmp);
      C.Cartesian3.multiplyByScalar(dir, dist, it.helio);
      C.Cartesian3.normalize(C.Cartesian3.cross(dir, Math.abs(dir.z) < 0.9 ? C.Cartesian3.UNIT_Z : C.Cartesian3.UNIT_X, ringU), ringU);
      C.Cartesian3.cross(dir, ringU, ringV);
      const rr = dist * Math.tan(Math.min(80, c.half) * Math.PI / 180);
      const ring = [];
      for (let k = 0; k <= 48; k++) {
        const a = (2 * Math.PI * k) / 48;
        ring.push(new C.Cartesian3(
          it.helio.x + rr * (Math.cos(a) * ringU.x + Math.sin(a) * ringV.x),
          it.helio.y + rr * (Math.cos(a) * ringU.y + Math.sin(a) * ringV.y),
          it.helio.z + rr * (Math.cos(a) * ringU.z + Math.sin(a) * ringV.z),
        ));
      }
      const color = C.Color.fromCssColorString(it.color);
      const mat = C.Material.fromType('Color', { color: color.withAlpha(0.8) });
      // Der Ring ist anklickbar wie der Punkt (Infoleiste zum Auswurf); die Kanten nicht – sie laufen alle
      // an der Sonne zusammen und würden dort die Klicks auf die Sonne abfangen.
      cmeLines.add({ positions: ring, width: 1.5, material: mat, id: { layer: 'space', id: it.id } });
      const base = C.Cartesian3.multiplyByScalar(dir, SUN.r, new C.Cartesian3());
      for (const k of [0, 12, 24, 36]) cmeLines.add({ positions: [base, ring[k]], width: 1, material: C.Material.fromType('Color', { color: color.withAlpha(0.45) }) });
    }
  }
  function applyShow() {
    for (const it of items.values()) {
      const v = visible(it) && it.ok;
      it.point.show = v;
      if (it.label) it.label.show = v;
    }
    orbits.show = state.active && show.orbits;
  }

  // ── Positionen ──
  function helioAt(it, t, out) {
    const j = jdOf(t);
    switch (it.kind) {
      case 'sun': return C.Cartesian3.clone(C.Cartesian3.ZERO, out);
      case 'planet':
        if (it.id === 'p:earth') {
          const jt = C.JulianDate.fromDate(new Date(t));
          return C.Cartesian3.negate(C.Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(jt, out), out);
        }
        return C.Cartesian3.fromArray(planetPosition(it.id.slice(2), j, arr), 0, out);
      case 'moon': {
        const jt = C.JulianDate.fromDate(new Date(t));
        const s = C.Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(jt, tmp2);
        const m = C.Simon1994PlanetaryPositions.computeMoonPositionInEarthInertialFrame(jt, out);
        return C.Cartesian3.subtract(m, s, out);
      }
      case 'craft': {
        const p = craftPosition(it.c, t, arr);
        return p ? C.Cartesian3.fromArray(p, 0, out) : null;
      }
      case 'region': case 'cme': return C.Cartesian3.clone(it.helio, out);
      case 'pmoon': {
        const p = planetPosition(it.moon.planet, j, [0, 0, 0]);
        const r = moonRel(it, t, arr);
        return C.Cartesian3.fromElements(p[0] + r[0], p[1] + r[1], p[2] + r[2], out);
      }
      default: {
        // für die Geschwindigkeit in der Infoleiste: JPL-Bahn, wenn geladen, sonst Zweikörper
        const p = ephemAt(it, t, arr) ?? bodyPosition(it.b, j, arr);
        return C.Cartesian3.fromArray(p, 0, out);
      }
    }
  }

  function setPos(it, p) {
    it.point.position = p;
    if (it.label) it.label.position = p;
  }

  function updatePositions(now) {
    // Sonne, Planeten, Mond und Sonden in jedem Bild; die vielen Kleinkörper seltener
    for (const it of items.values()) {
      if (it.b) continue;
      switch (it.kind) {
        case 'sun': C.Cartesian3.clone(C.Cartesian3.ZERO, it.helio); break;
        case 'moon': C.Cartesian3.add(earthHelio, moonGeo, it.helio); break;
        case 'planet':
          if (it.id === 'p:earth') C.Cartesian3.clone(earthHelio, it.helio);
          else C.Cartesian3.fromArray(planetPosition(it.id.slice(2), jd, arr), 0, it.helio);
          break;
        case 'craft': {
          const p = craftPosition(it.c, ms, arr);
          const ok = Boolean(p);
          if (ok !== it.ok) { it.ok = ok; it.point.show = ok && visible(it); if (it.label) it.label.show = it.point.show; }
          if (ok) C.Cartesian3.fromArray(p, 0, it.helio);
          break;
        }
        case 'pmoon': {
          // Planeten stehen in items vor den Monden, ihre Lage ist in diesem Durchlauf schon neu
          const p = items.get(`p:${it.moon.planet}`).helio;
          moonRel(it, ms, arr);
          it.helio.x = p.x + arr[0]; it.helio.y = p.y + arr[1]; it.helio.z = p.z + arr[2];
          break;
        }
        case 'region': {
          // Die Sonne dreht sich: Länge seit der Beobachtung (0 Uhr UTC) weiterrechnen
          const r = it.region;
          const lon = r.lon + (sunRotation(r.lat) * (ms - swx.obsT)) / DAY;
          C.Cartesian3.multiplyByScalar(sunDir(axes, r.lat, lon, tmp), SUN.r * 1.004, it.helio);
          break;
        }
        default: break; // CMEs setzt updateCmes
      }
      setPos(it, it.helio);
    }
    if (now - lastBodies >= BODY_STEP_MS) {
      lastBodies = now;
      for (const it of items.values()) {
        if (!it.b || (!it.point.show && it.id !== selectedId)) continue;
        C.Cartesian3.fromArray(bodyNow(it, arr), 0, it.helio);
        setPos(it, it.helio);
      }
    }
  }

  function updateSpheres() {
    for (const [id, prim] of spheres) {
      const it = items.get(id);
      const d = C.Cartesian3.distance(it.helio, camHelio);
      const on = d < it.r * 300;
      prim.show = on;
      if (on) C.Matrix4.multiplyByTranslation(M, it.helio, prim.modelMatrix);
    }
    // Monde je Planet (für Schatten auf dem Planeten), Mondkugeln mit Verfinsterung durch den Planeten
    const byPlanet = { jupiter: [], saturn: [] };
    for (const it of items.values()) {
      if (it.kind !== 'pmoon') continue;
      const planet = items.get(`p:${it.moon.planet}`);
      byPlanet[it.moon.planet]?.push({ helio: it.helio, r: it.r });
      const near = show.moons && C.Cartesian3.distance(it.helio, camHelio) < it.r * 800;
      it.sphere.update(near, M, it.helio, planet.helio, globes.get(planet.id).radius);
    }
    // Planeten erst zeichnen, wenn sie mehr als ein paar Bildpunkte groß wären
    for (const [id, g] of globes) {
      const it = items.get(id);
      g.update(C.Cartesian3.distance(it.helio, camHelio) < it.r * 800, M, it.helio, jd, show.moons ? byPlanet[id.slice(2)] ?? [] : []);
    }
    // Mondbahnen nur in der Nähe des Planeten
    for (const [key, coll] of Object.entries(moonOrbits)) {
      const p = items.get(`p:${key}`);
      coll.show = show.moons && show.orbits && coll.length > 0 && C.Cartesian3.distance(p.helio, camHelio) < 0.25 * AU;
      if (coll.show) C.Matrix4.multiplyByTranslation(M, p.helio, coll.modelMatrix);
    }
  }

  function buildOrbits() {
    orbits.removeAll();
    orbitJd = jd;
    for (const [key, p] of Object.entries(PLANETS)) {
      orbits.add({
        positions: planetOrbit(key, jd, 360).map((q) => new C.Cartesian3(q[0], q[1], q[2])), width: 1,
        material: C.Material.fromType('Color', { color: C.Color.fromCssColorString(p.color).withAlpha(0.4) }),
      });
    }
  }

  // Bahn des ausgewählten Objekts hervorheben. Mit JPL-Bahn: ein Umlauf um die aktuelle Zeit (bei sehr
  // langen Umläufen der ganze Zeitraum 1950–2100), so wie das Objekt tatsächlich fliegt; sonst die Ellipse.
  function showSelOrbit(it) {
    selOrbit.removeAll();
    if (!it) return;
    let positions = null;
    if (it.ephem) {
      const tr = it.ephem.coarse;
      const half = Math.min(75 * 365.25, (it.b.a ** 1.5 * 365.25) / 2) * DAY;
      positions = tr.pos.filter((_, i) => Math.abs(tr.t0 + i * tr.step - ms) <= half).map((q) => new C.Cartesian3(q[0] * 1000, q[1] * 1000, q[2] * 1000));
      if (positions.length < 3) positions = null;
    }
    if (!positions && it.b) positions = orbitPoints(it.b, 360).map((q) => new C.Cartesian3(q[0], q[1], q[2]));
    else if (!positions && it.c) positions = it.c.pos.map((q) => new C.Cartesian3(q[0] * 1000, q[1] * 1000, q[2] * 1000));
    if (!positions) return;
    selOrbit.add({ positions, width: 1.6, material: C.Material.fromType('Color', { color: C.Color.fromCssColorString(it.color).withAlpha(0.85) }) });
    if (it.b && !it.label) it.selLabel = addLabel(it);
  }

  // ── Kamera ──
  function focusTransform(c, out) {
    C.Cartesian3.add(c, sunGeo, tmp);
    C.Matrix3.multiplyByVector(R, tmp, tmp);
    return C.Matrix4.fromRotationTranslation(RE, tmp, out);
  }
  function focusHelio(out) {
    if (!focus.id) return C.Cartesian3.clone(focus.at, out);
    const it = items.get(focus.id);
    return it ? C.Cartesian3.clone(it.helio, out) : C.Cartesian3.clone(center, out);
  }
  const minDist = (id) => {
    const it = id && items.get(id);
    if (!it) return 1e5;
    if (it.id === 'p:earth') return RELEASE_DIST * 0.5;
    return it.r ? it.r * 1.3 : 2e5;
  };
  function focusDist(id) {
    const it = items.get(id);
    if (!it) return 1e9;
    if (id === 'p:earth') return 1.5e8;
    if (id === 'sun') return 8e9;
    if (it.kind === 'moon') return 1.2e7;
    if (it.kind === 'planet') return it.r * 9;
    if (it.kind === 'craft') return 3e8;
    if (it.kind === 'cme') return Math.max(5e9, C.Cartesian3.magnitude(it.helio) * 1.6);
    if (it.kind === 'pmoon') return it.r * 10;
    return 6e8;
  }

  // Aktive Region: auf die Sonne zielen und von außen senkrecht auf die Region schauen
  const Et = C.Matrix3.transpose(E, new C.Matrix3());
  function focusRegion(it) {
    const dir = C.Cartesian3.normalize(it.helio, new C.Cartesian3());
    flyFocus('sun', { dist: 3.2 * SUN.r, dir1: C.Matrix3.multiplyByVector(Et, dir, dir) });
  }
  const focusAny = (id) => {
    updateFrame(); // Erde und Zeit aktuell, auch wenn die Ebene bisher schlief
    const it = items.get(id);
    // Schlief die Ebene, hat das Ziel noch keine Position – sonst würde die Blickrichtung NaN
    if (it && it.kind !== 'region' && it.kind !== 'cme') helioAt(it, ms, it.helio);
    if (it?.kind === 'region') focusRegion(it);
    // Sonne von der Erde aus: dort liegt das aktuelle SDO-Bild
    else if (id === 'sun') flyFocus('sun', { dir1: C.Matrix3.multiplyByVector(Et, C.Cartesian3.normalize(earthHelio, new C.Cartesian3()), new C.Cartesian3()) });
    // Planeten schräg von der Sonnenseite: etwa drei Viertel beleuchtet, die Tag-Nacht-Grenze noch im Bild
    else if ((it?.kind === 'planet' && id !== 'p:earth') || it?.kind === 'pmoon') {
      const toSun = C.Matrix3.multiplyByVector(Et, C.Cartesian3.normalize(C.Cartesian3.negate(it.helio, new C.Cartesian3()), new C.Cartesian3()), new C.Cartesian3());
      const north = C.Cartesian3.UNIT_Z;
      const side = C.Cartesian3.normalize(C.Cartesian3.cross(north, toSun, new C.Cartesian3()), new C.Cartesian3());
      const dir = new C.Cartesian3(
        0.75 * toSun.x + 0.45 * side.x, 0.75 * toSun.y + 0.45 * side.y, 0.75 * toSun.z + 0.45 * side.z + 0.3,
      );
      flyFocus(id, { dir1: dir });
    } else flyFocus(id);
  };

  function engage() {
    if (camera._currentFlight) camera.cancelFlight();
    updateFrame();
    focus = { id: 'p:earth', at: null };
    C.Cartesian3.clone(earthHelio, center);
    camera.lookAtTransform(focusTransform(center, T)); // Lage der Kamera bleibt, nur das Bezugssystem wechselt
    C.Matrix4.clone(camera.transform, lastSet);
    state.engaged = true;
  }
  function release() {
    if (!state.engaged) return;
    state.engaged = false;
    anim = null;
    focus = { id: 'p:earth', at: null };
    if (C.Matrix4.equals(camera.transform, lastSet)) camera.lookAtTransform(C.Matrix4.IDENTITY);
  }

  // dir1: Blickrichtung am Ende (vom Mittelpunkt zur Kamera, Achsen der Ekliptik); sonst wie jetzt
  function flyFocus(id, { dist, dir1 } = {}) {
    if (!state.on || !items.has(id)) return;
    if (!state.engaged) engage();
    const p = camera.position;
    const d0 = Math.max(1, C.Cartesian3.magnitude(p));
    const finite = (v) => v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z) && C.Cartesian3.magnitudeSquared(v) > 0;
    const d1 = dist ?? focusDist(id);
    anim = {
      from: C.Cartesian3.clone(center), t0: performance.now(), d0, d1: Number.isFinite(d1) && d1 > 0 ? d1 : d0,
      dir0: finite(p) ? C.Cartesian3.normalize(p, new C.Cartesian3()) : new C.Cartesian3(0, -0.6, 0.8),
      dir1: finite(dir1) ? C.Cartesian3.normalize(dir1, new C.Cartesian3()) : null,
    };
    focus = { id, at: null };
    emitUi(true);
  }

  function updateCamera() {
    if (!C.Matrix4.equals(camera.transform, lastSet)) {
      // Jemand anderes hat die Kamera übernommen (Verfolgen, Flug, Zurücksetzen): loslassen.
      state.engaged = false;
      anim = null;
      focus = { id: 'p:earth', at: null };
      return;
    }
    if (anim) {
      const k = Math.min(1, (performance.now() - anim.t0) / FLY_MS);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      focusHelio(tmp2);
      C.Cartesian3.lerp(anim.from, tmp2, e, center);
      const dist = Math.exp(Math.log(anim.d0) + (Math.log(anim.d1) - Math.log(anim.d0)) * e);
      const dir = anim.dir1 ? C.Cartesian3.normalize(C.Cartesian3.lerp(anim.dir0, anim.dir1, e, sd), sd) : anim.dir0;
      const offset = C.Cartesian3.multiplyByScalar(dir, dist, sp);
      // Schutz: Eine einzige NaN-Lage hält Cesiums Darstellung dauerhaft an
      if (![offset.x, offset.y, offset.z, center.x, center.y, center.z].every(Number.isFinite)) { anim = null; return; }
      camera.lookAtTransform(focusTransform(center, T), offset); // blickt auf den Mittelpunkt
      if (k >= 1) anim = null;
    } else {
      focusHelio(center);
      C.Cartesian3.clone(camera.position, sp);
      C.Cartesian3.clone(camera.direction, sd);
      C.Cartesian3.clone(camera.up, su);
      C.Cartesian3.clone(camera.right, sr);
      camera.lookAtTransform(focusTransform(center, T));
      // nicht in den Körper hineinzoomen und nicht ins Leere hinaus
      const d = C.Cartesian3.magnitude(sp), min = focus.id ? minDist(focus.id) : 1e5;
      if (d < min && d > 0) C.Cartesian3.multiplyByScalar(sp, min / d, sp);
      else if (d > MAX_DIST) C.Cartesian3.multiplyByScalar(sp, MAX_DIST / d, sp);
      C.Cartesian3.clone(sp, camera.position);
      C.Cartesian3.clone(sd, camera.direction);
      C.Cartesian3.clone(su, camera.up);
      C.Cartesian3.clone(sr, camera.right);
      // Nah an der Erde wieder erdfest – dort gelten die gewohnten Ebenen und Steuerung.
      if (focus.id === 'p:earth' && C.Cartesian3.magnitude(sp) < RELEASE_DIST) {
        state.engaged = false;
        camera.lookAtTransform(C.Matrix4.IDENTITY);
        return;
      }
    }
    C.Matrix4.clone(camera.transform, lastSet);
  }

  // Quellennennung, solange das Sonnensystem zu sehen ist (CC BY verlangt sie für die Texturen)
  const credit = new C.Credit(`${tr('Sonnensystem', 'Solar system')}: NASA/JPL, SDO, DONKI, NOAA SWPC · ${TEXTURE_CREDIT}`, true);

  function setActive(on) {
    if (on === state.active) return;
    state.active = on;
    if (on) viewer.creditDisplay.addStaticCredit(credit);
    else viewer.creditDisplay.removeStaticCredit(credit);
    for (const c of collections) c.show = on;
    orbits.show = on && show.orbits;
    if (!on) {
      for (const prim of spheres.values()) prim.show = false;
      for (const g of globes.values()) g.hide();
      for (const it of items.values()) it.sphere?.hide();
      for (const c of Object.values(moonOrbits)) c.show = false;
      // Zeitraffer endet in Erdnähe – dort sollen Flüge, Wetter und Tageslicht wieder zur echten Zeit passen.
      if (clock.live && (viewer.clock.multiplier !== 1 || Math.abs(C.JulianDate.secondsDifference(viewer.clock.currentTime, C.JulianDate.now())) > 60)) now();
    } else load();
    emitUi(true);
  }

  // ── Zeit ──
  function setRate(r) {
    if (!clock.live) { ui.toast(tr('In der Zeitreise läuft die Zeit nach der Aufzeichnung.', 'In time travel, time follows the recording.')); return; }
    viewer.clock.multiplier = r;
    viewer.clock.shouldAnimate = true;
    emitUi(true);
  }
  function now() {
    viewer.clock.currentTime = C.JulianDate.now();
    viewer.clock.multiplier = 1;
    emitUi(true);
  }

  // ── Oberfläche ──
  function emitUi(force) {
    const t = performance.now();
    if (!force && t - lastUi < 500) return;
    lastUi = t;
    if (!state.active) { ui.onSpace?.(null); return; }
    const f = focus.id ? items.get(focus.id) : null;
    const counts = { bodies: 0, comets: 0, craft: 0 };
    let shown = 0;
    for (const it of items.values()) {
      if (it.kind === 'asteroid' || it.kind === 'dwarf') counts.bodies++;
      else if (it.kind === 'comet') counts.comets++;
      else if (it.kind === 'craft') counts.craft++;
      if (it.point.show) shown++;
    }
    state.count = shown;
    const d = swx.data;
    let cmeN = 0, cmeEarth = 0;
    for (const it of items.values()) if (it.kind === 'cme' && it.ok) { cmeN++; if (it.earth) cmeEarth++; }
    ui.onSpace?.({
      engaged: state.engaged, focusId: focus.id, focus: f?.name ?? null, free: !focus.id,
      time: ms, rate: viewer.clock.multiplier, replay: !clock.live,
      show: { ...show }, loading: state.loading, error: state.error, counts,
      orbits: {
        progress: nb.worker && !nb.pos ? nb.progress : null, error: nb.error,
        mode: !nb.worker ? 'kepler' : !nb.pos ? 'sync' : Math.abs(jd - nb.jd) >= NB_BLEND_DAYS ? 'catching' : nb.perturbed ? 'nbody' : 'sun',
        lag: nb.jd != null ? Math.round(Math.abs(jd - nb.jd)) : null,
      },
      sun: {
        channel: swx.channel, channels: Object.entries(swx.channels ?? {}).map(([k, c]) => [k, c.name]),
        xray: d?.xray?.cls ?? null, regions: d?.regions?.list?.length ?? null, cmes: cmeN, cmesEarth: cmeEarth,
        kp: d?.kp?.now ?? null, g: d?.noaa?.now?.G ?? null, error: swx.error,
      },
      neo: neoUi(),
    });
  }

  // Für die Leiste: die nächsten fünf Vorbeiflüge (ab 6 Stunden zurück), dazu Zählung im ganzen Fenster
  function neoUi() {
    const now = Date.now();
    const brief = (a) => ({
      id: a.id, name: shortOf(a.name), t: a.t, ld: (a.dist * AU_KM) / LD_KM, km: Math.round(a.dist * AU_KM), v: a.v,
      moon: a.moon, size: a.diameter != null ? `${a.diameter.toLocaleString(LOCALE, { maximumFractionDigits: 2 })} km` : sizeFromH(a.h),
    });
    const upcoming = neo.list.filter((a) => a.t >= now - 6 * 3600_000);
    const closest = neo.list.reduce((m, a) => (!m || a.dist < m.dist ? a : m), null);
    return {
      list: upcoming.slice(0, 5).map(brief),
      closest: closest ? brief(closest) : null,
      total: neo.list.length, upcoming: upcoming.length, moon: neo.list.filter((a) => a.moon).length,
      loading: neo.loading && !neo.list.length, error: neo.error,
    };
  }

  function velocity(it) {
    const a = helioAt(it, ms, new C.Cartesian3());
    const b = helioAt(it, ms + 60_000, new C.Cartesian3());
    return a && b ? C.Cartesian3.distance(a, b) / 60 : null;
  }

  // ── Schnittstelle der Ebene ──
  return {
    key: 'space',
    start() {},
    stop() { setActive(false); nb.worker?.terminate(); nb.worker = null; },
    tick(now) {
      if (!state.on) { if (state.active) setActive(false); return; }
      const dist = C.Cartesian3.magnitude(camera.positionWC);
      if (!state.engaged && dist > ENGAGE_DIST && C.Matrix4.equals(camera.transform, C.Matrix4.IDENTITY) && !camera._currentFlight) engage();
      const active = state.engaged || dist > SHOW_DIST;
      setActive(active);
      if (!active) return;
      updateFrame();
      if (state.engaged) {
        updateCamera();
        updateFrame(); // Kamera hat sich bewegt: heliozentrische Lage neu
      }
      for (const c of collections) C.Matrix4.clone(M, c.modelMatrix);
      if (orbitJd == null || Math.abs(jd - orbitJd) > 3650) buildOrbits();
      // Sonne: Blickrichtung der Erde, SDO-Bild (alle 15 Minuten neu), Sonnenaktivität (alle 5 Minuten)
      C.Cartesian3.normalize(earthHelio, earthDir);
      sunAxes(earthDir, axes);
      sun.orient(earthDir, axes);
      const ch = swx.channels?.[swx.channel];
      if (ch) sun.setImage(swx.channel, ch.r, Math.floor(Date.now() / SDO_REFRESH));
      if (Date.now() - swx.t > 5 * 60_000) loadSwx();
      if (state.loaded && Date.now() - neo.t > NEO_REFRESH) loadNeo();
      steerNbody(now);
      updateCmes(now);
      updatePositions(now);
      updateSpheres();
      emitUi(false);
    },
    get state() { return state; },
    setVisible(on) { state.on = on; if (!on) { release(); setActive(false); } },
    get count() { return state.active ? state.count ?? 0 : 0; },

    // Bedienung (über engine.space)
    overview() {
      if (!state.on) return;
      // schräg von oben auf die Ekliptik, bis etwa zur Saturnbahn
      flyFocus('sun', { dist: 2.2e12, dir1: new C.Cartesian3(0, -0.62, 0.78) });
    },
    focusOn: (id) => focusAny(id),
    /**
     * Verschieben mit beiden Maustasten (Bildpunkte): der Drehpunkt wandert parallel zum Bildschirm, die
     * Kamera mit. Gibt false zurück, wenn die Kamera nicht am Sonnensystem hängt (dann verschiebt pan.js).
     */
    pan(dxPx, dyPx) {
      if (!state.engaged) return false;
      const d = C.Cartesian3.magnitude(camera.position);
      const mpp = (2 * d * Math.tan(camera.frustum.fovy / 2)) / Math.max(1, scene.canvas.clientHeight);
      // Bildschirmachsen der Kamera (im Bezugssystem der Ekliptik) → ICRF
      const r = C.Matrix3.multiplyByVector(E, camera.right, new C.Cartesian3());
      const u = C.Matrix3.multiplyByVector(E, camera.up, new C.Cartesian3());
      const at = C.Cartesian3.clone(center);
      // Maus nach rechts → Bild nach rechts → Drehpunkt nach links; Maus nach unten → Drehpunkt nach oben
      C.Cartesian3.subtract(at, C.Cartesian3.multiplyByScalar(r, dxPx * mpp, r), at);
      C.Cartesian3.add(at, C.Cartesian3.multiplyByScalar(u, dyPx * mpp, u), at);
      anim = null;
      focus = { id: null, at };
      emitUi(true);
      return true;
    },
    /** Zurück zur Erde: anfliegen bis unter RELEASE_DIST, dann übernimmt die gewohnte Steuerung. */
    home() { if (state.engaged) flyFocus('p:earth', { dist: 2.5e7 }); },
    free() {
      if (!state.engaged) return;
      anim = null;
      focus = { id: null, at: C.Cartesian3.clone(center) };
      emitUi(true);
    },
    release,
    setRate, now,
    setShow(key, on) { show[key] = on; applyShow(); lastCme = 0; if (key === 'sun' && !on) cmeLines.removeAll(); emitUi(true); },
    setSunChannel(ch) { if (swx.channels?.[ch] || !swx.channels) { swx.channel = ch; emitUi(true); } },
    /** Für Schnellwahl: Sonne, Planeten, Mond. */
    majors: () => ['sun', ...Object.keys(PLANETS).map((k) => `p:${k}`), 'moon'].map((id) => [id, items.get(id).name]),

    /** Heliozentrische Lage in AE (ICRF) und Art der Bahnrechnung – zum Prüfen gegen JPL. */
    helio(id) {
      const it = items.get(id);
      return it ? { x: it.helio.x / AU, y: it.helio.y / AU, z: it.helio.z / AU, mode: it.mode ?? null } : null;
    },

    // Auswahl, Infoleiste, Suche (Tracker)
    position(id) {
      const it = items.get(id);
      if (!it || !state.active) return null;
      return C.Matrix4.multiplyByPoint(M, it.helio, new C.Cartesian3());
    },
    selected(id) {
      const before = selectedId && items.get(selectedId);
      if (before?.selLabel) { labels.remove(before.selLabel); before.selLabel = null; }
      selectedId = id;
      showSelOrbit(items.get(id));
      loadEphemeris(items.get(id));
      loadApproach(items.get(id));
      focusAny(id);
    },
    deselect() {
      const before = selectedId && items.get(selectedId);
      if (before?.selLabel) { labels.remove(before.selLabel); before.selLabel = null; }
      selectedId = null;
      selOrbit.removeAll();
    },
    flyTo(id) { if (focus.id !== id && !(items.get(id)?.kind === 'region' && focus.id === 'sun')) focusAny(id); },
    follow(id) { focusAny(id); },
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const dE = C.Cartesian3.distance(it.helio, earthHelio);
      const dS = C.Cartesian3.magnitude(it.helio);
      const onSun = it.kind === 'region' || it.kind === 'cme';
      const v = onSun ? null : velocity(it);
      const rows = [];
      if (it.id !== 'p:earth' && !onSun) rows.push([tr('Abstand zur Erde', 'Distance from Earth'), fmtDist(dE)], [tr('Licht braucht', 'Light time'), fmtLight(dE)]);
      if (it.kind !== 'sun' && !onSun) rows.push([tr('Abstand zur Sonne', 'Distance from Sun'), fmtDist(dS)]);
      if (v != null && it.kind !== 'sun') rows.push([tr('Geschwindigkeit', 'Speed'), `${fmtSpeed(v)} ${tr('(um die Sonne)', '(around the Sun)')}`]);
      const base = { title: it.name, rows, position: this.position(id), link: undefined, note: null };
      const d = swx.data;
      switch (it.kind) {
        case 'sun': {
          rows.push([tr('Durchmesser', 'Diameter'), fmtKm(SUN.r * 2)]);
          if (d?.xray) rows.push([tr('Röntgen jetzt', 'X-ray now'), tr(`${d.xray.cls} (6 h: höchstens ${d.xray.max6h})`, `${d.xray.cls} (6 h: max ${d.xray.max6h})`)]);
          const day = (d?.flares ?? []).filter((f) => f.max > Date.now() - DAY);
          if (d) rows.push(['Flares 24 h', day.length ? `${day.length}, ${tr('stärkster', 'strongest')} ${day.reduce((a, b) => ((b.flux ?? 0) > (a.flux ?? 0) ? b : a)).cls}` : tr('keine', 'none')]);
          if (d) rows.push([tr('Aktive Regionen', 'Active regions'), String(d.regions?.list?.length ?? 0)]);
          const cmes = [...items.values()].filter((x) => x.kind === 'cme' && x.ok);
          if (d) rows.push([tr('CMEs unterwegs', 'CMEs in transit'), cmes.length ? tr(`${cmes.length}, davon ${cmes.filter((x) => x.earth).length} Richtung Erde`, `${cmes.length}, ${cmes.filter((x) => x.earth).length} of them Earth-directed`) : tr('keine', 'none')]);
          rows.push([tr('Bild', 'Image'), swx.channels?.[swx.channel]?.name ?? '–']);
          return {
            ...base, kind: tr('STERN', 'STAR'), subtitle: tr('Mittelpunkt des Sonnensystems', 'Center of the solar system'),
            note: tr('Die zur Erde gewandte Seite zeigt das aktuelle Bild des Solar Dynamics Observatory (NASA), Stand höchstens 15 Minuten. Die Rückseite kann von der Erde aus niemand sehen – dort eine gleichmäßige Oberfläche.', 'The Earth-facing side shows the latest Solar Dynamics Observatory (NASA) image, at most 15 minutes old. Nobody on Earth can see the far side – it shows a uniform surface.'),
            link: 'https://sdo.gsfc.nasa.gov/data/',
          };
        }
        case 'region': {
          const r = it.region;
          rows.push([tr('Ort (Beobachtung)', 'Location (observed)'), `${r.loc} ${tr('am', 'on')} ${new Date(swx.obsT).toLocaleDateString(LOCALE)}`]);
          // Regionen ohne Flecken (nur helle Fackelgebiete) meldet NOAA ohne Fläche und Klasse
          if (r.area) rows.push([tr('Fläche', 'Area'), tr(`${r.area} Millionstel der Halbkugel`, `${r.area} millionths of the hemisphere`)]);
          if (r.spots) rows.push([tr('Flecken', 'Spots'), `${r.spots}${r.cls ? tr(` (Klasse ${r.cls})`, ` (class ${r.cls})`) : ''}`]);
          if (r.mag) rows.push([tr('Magnetfeld', 'Magnetic field'), MAG_NAMES[String(r.mag).toUpperCase()] ?? r.mag]);
          rows.push([tr('Flares heute', 'Flares today'), `C ${r.c} · M ${r.m} · X ${r.x}`]);
          return {
            ...base, kind: tr('AKTIVE REGION', 'ACTIVE REGION'), subtitle: r.spots ? tr('Sonnenflecken-Gruppe (NOAA)', 'Sunspot group (NOAA)') : tr('aktive Region ohne Flecken (NOAA)', 'active region without spots (NOAA)'),
            note: tr('Je verwickelter das Magnetfeld (Gamma, Delta), desto eher kommen starke Flares. Die Position dreht die Sonne seit der Beobachtung weiter (etwa 13° pro Tag).', 'The more tangled the magnetic field (gamma, delta), the likelier strong flares are. The position is advanced by solar rotation since the observation (about 13° per day).'),
            link: 'https://www.spaceweatherlive.com/de/sonnenaktivitat/aktive-regionen.html',
          };
        }
        case 'cme': {
          const c = it.cme;
          const front = C.Cartesian3.magnitude(it.helio);
          const ang = Math.acos(Math.cos(c.lat * Math.PI / 180) * Math.cos(c.lon * Math.PI / 180)) * 180 / Math.PI;
          const e = it.earth;
          rows.push(
            [tr('Ausbruch', 'Eruption'), fmtWhen(c.start ?? c.t21)],
            [tr('Geschwindigkeit', 'Speed'), `${Math.round(c.speed).toLocaleString(LOCALE)} km/s`],
            [tr('Richtung', 'Direction'), `${c.lat >= 0 ? 'N' : 'S'}${Math.abs(c.lat)} ${c.lon >= 0 ? 'W' : tr('O', 'E')}${Math.abs(c.lon)} · ${Math.round(ang)}° ${tr('neben der Erde', 'off Earth')}`],
            [tr('Öffnung', 'Half-width'), `±${c.half}°`],
            ['Front', fmtDist(front)],
            [tr('Erde', 'Earth'), e ? `${e.at > Date.now() ? tr('Ankunft', 'arrival') : tr('angekommen', 'arrived')} ${fmtWhen(e.at)}${e.glancing ? tr(', streifend', ', glancing blow') : ''}${e.model ? tr(' (Modell WSA-Enlil)', ' (WSA-Enlil model)') : tr(' (grob geschätzt)', ' (rough estimate)')}` : tr('verfehlt die Erde', 'misses Earth')],
          );
          if (c.kp != null && e) rows.push([tr('Erwarteter Kp', 'Expected Kp'), String(c.kp)]);
          const craft = c.hits.filter((h) => h.where !== 'Earth');
          if (craft.length) rows.push([tr('Trifft Sonden', 'Hits spacecraft'), craft.map((h) => `${h.where} ${fmtWhen(h.at)}`).join(', ')]);
          return {
            ...base, kind: tr('KORONALER MASSENAUSWURF', 'CORONAL MASS EJECTION'), title: tr(`CME vom ${fmtWhen(c.start ?? c.t21)}`, `CME of ${fmtWhen(c.start ?? c.t21)}`),
            subtitle: e ? tr('Richtung Erde – geomagnetischer Sturm möglich', 'Earth-directed – geomagnetic storm possible') : tr('nicht Richtung Erde', 'not Earth-directed'),
            alert: e && e.at > Date.now() ? tr('RICHTUNG ERDE', 'EARTH-DIRECTED') : null,
            note: c.note || null, link: c.link ?? 'https://kauai.ccmc.gsfc.nasa.gov/DONKI/',
          };
        }
        case 'moon':
          rows.push([tr('Durchmesser', 'Diameter'), fmtKm(MOON.r * 2)]);
          return { ...base, kind: tr('MOND', 'MOON'), subtitle: tr('Begleiter der Erde', 'Earth\'s companion') };
        case 'planet': {
          const p = PLANETS[it.id.slice(2)];
          rows.push([tr('Umlaufzeit', 'Orbital period'), fmtYears(p.period)], [tr('Durchmesser', 'Diameter'), fmtKm(p.r * 2)]);
          const moonsOf = [...items.values()].filter((x) => x.kind === 'pmoon' && x.moon.planet === it.id.slice(2));
          if (moonsOf.length) rows.push([tr('Monde (gezeigt)', 'Moons (shown)'), moonsOf.map((x) => x.name).join(', ')]);
          return { ...base, kind: 'PLANET', subtitle: p.note };
        }
        case 'pmoon': {
          const mo = it.moon;
          const planet = items.get(`p:${mo.planet}`);
          const periodDays = 360 / mo.el.n / 86400;
          const inWindow = Boolean(craftPosition(mo.track, ms, [0, 0, 0]));
          rows.length = 0;
          rows.push(
            [tr('Abstand zum Planeten', 'Distance from planet'), fmtKm(C.Cartesian3.distance(it.helio, planet.helio))],
            [tr('Umlaufzeit', 'Orbital period'), periodDays < 2 ? `${(periodDays * 24).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} ${tr('Stunden', 'hours')}` : `${periodDays.toLocaleString(LOCALE, { maximumFractionDigits: 2 })} ${tr('Tage', 'days')}`],
            [tr('Durchmesser', 'Diameter'), fmtKm(it.r * 2)],
            [tr('Abstand zur Erde', 'Distance from Earth'), fmtDist(dE)],
            [tr('Bahnrechnung', 'Orbit model'), inWindow ? tr('JPL Horizons (exakt)', 'JPL Horizons (exact)') : tr('Bahnelemente von heute (Näherung)', 'today\'s orbital elements (approximation)')],
          );
          return { ...base, kind: tr('MOND', 'MOON'), subtitle: tr(`Mond des ${planet.name}`, `Moon of ${planet.name}`), link: 'https://ssd.jpl.nasa.gov/sats/' };
        }
        case 'craft':
          return { ...base, kind: tr('RAUMSONDE', 'SPACECRAFT'), subtitle: tr('Bahn: NASA/JPL Horizons', 'Trajectory: NASA/JPL Horizons'), note: it.c.desc, link: 'https://ssd.jpl.nasa.gov/horizons/' };
        default: {
          const b = it.b;
          rows.push(
            [tr('Bahn', 'Orbit'), `${b.a.toLocaleString(LOCALE, { maximumFractionDigits: 3 })} ${tr('AE', 'AU')}, e = ${num(b.e, 3)}, i = ${num(b.i, 1)}°`],
            [tr('Sonnennähe / -ferne', 'Perihelion / aphelion'), `${(b.a * (1 - b.e)).toLocaleString(LOCALE, { maximumFractionDigits: 2 })} / ${(b.a * (1 + b.e)).toLocaleString(LOCALE, { maximumFractionDigits: 2 })} ${tr('AE', 'AU')}`],
            [tr('Umlaufzeit', 'Orbital period'), fmtYears(b.a ** 1.5)],
            [tr('Bahnrechnung', 'Orbit model'), {
              jpl: tr('JPL Horizons (exakt)', 'JPL Horizons (exact)'), nbody: tr('Sonne und 8 Planeten', 'Sun and 8 planets'),
              sun: tr('nur Sonne (außerhalb 1950–2100)', 'Sun only (outside 1950–2100)'), kepler: tr('Zweikörper (Näherung)', 'two-body (approximation)'),
            }[it.mode] ?? (it.ephemLoading ? tr('JPL-Bahn lädt …', 'JPL orbit loading …') : '–')],
          );
          if (b.diameter) rows.push([tr('Durchmesser', 'Diameter'), `${b.diameter.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} km`]);
          else if (b.H != null) rows.push([tr('Helligkeit H', 'Magnitude H'), num(b.H, 1)], [tr('Größe (geschätzt)', 'Size (estimated)'), sizeFromH(b.H)]);
          // Erdvorbeiflüge: aus der Liste der nächsten 60 Tage und, nach der Auswahl, alle künftigen bis 2200
          const now = Date.now();
          const win = it.cadWin, ap = it.approach;
          if (win && win.t < now - 6 * 3600_000) rows.push([tr('Letzter Erdvorbeiflug', 'Last Earth flyby'), fmtApproach(win)]);
          const next = ap?.next ?? (win && win.t >= now - 6 * 3600_000 ? win : null);
          if (next) rows.push([tr('Nächster Erdvorbeiflug', 'Next Earth flyby'), fmtApproach(next)]);
          else if (it.approachLoading) rows.push([tr('Nächster Erdvorbeiflug', 'Next Earth flyby'), tr('lädt …', 'loading …')]);
          else if (ap && mayApproach(b)) rows.push([tr('Nächster Erdvorbeiflug', 'Next Earth flyby'), tr('keiner näher als 0,2 AE bis 2200', 'none closer than 0.2 AU until 2200')]);
          if (ap?.closest) rows.push([tr('Engster bis 2200', 'Closest until 2200'), fmtApproach(ap.closest)]);
          const soon = [win, next].find((a) => a?.moon && Math.abs(a.t - now) < 7 * DAY);
          const kind = it.kind === 'dwarf' ? tr('ZWERGPLANET', 'DWARF PLANET') : it.kind === 'comet' ? tr('KOMET', 'COMET') : 'ASTEROID';
          return {
            ...base, kind,
            subtitle: [CLASS_NAMES[b.cls] ?? b.cls, b.pha ? tr('potenziell gefährlich (PHA)', 'potentially hazardous (PHA)') : null].filter(Boolean).join(' · '),
            alert: soon ? tr('INNERHALB DER MONDENTFERNUNG', 'WITHIN LUNAR DISTANCE') : null,
            note: it.neoOnly
              ? tr('Kleines erdnahes Objekt aus der Vorbeiflugliste der NASA/JPL (Close-Approach Data), nicht im Grunddatensatz. Ohne JPL-Bahn ist die Lage nur eine Zweikörper-Näherung – nahe der Erde kann sie um Zehntausende Kilometer abweichen.', 'Small near-Earth object from the NASA/JPL flyby list (Close-Approach Data), not in the base dataset. Without a JPL orbit its position is only a two-body approximation – near Earth it can be off by tens of thousands of kilometers.')
              : next || win ? tr('Vorbeiflüge: NASA/JPL Close-Approach Data (Abstand zum Erdmittelpunkt, Zeit ± Unsicherheit der Bahn). Eine Mondentfernung sind im Mittel 384.400 km.', 'Flybys: NASA/JPL Close-Approach Data (distance from Earth\'s center, time ± orbit uncertainty). One lunar distance is 384,400 km on average.') : null,
            link: `https://ssd.jpl.nasa.gov/tools/sbdb_lookup.html#/?sstr=${encodeURIComponent(designation(b.name))}`,
          };
        }
      }
    },
    *objects() {},
    search(q) {
      const u = q.trim().toLowerCase();
      if (u.length < 3) return [];
      const out = [];
      for (const it of items.values()) {
        const n = it.name.toLowerCase();
        if (n === u || n.startsWith(u) || (u.length >= 4 && n.includes(u))) {
          out.push({ layer: 'space', id: it.id, label: it.name, sub: { sun: tr('Stern', 'Star'), planet: 'Planet', moon: tr('Mond', 'Moon'), pmoon: tr(`Mond des ${PLANETS[it.moon?.planet]?.name ?? ''}`, `Moon of ${PLANETS[it.moon?.planet]?.name ?? ''}`), dwarf: tr('Zwergplanet', 'Dwarf planet'), asteroid: 'Asteroid', comet: tr('Komet', 'Comet'), craft: tr('Raumsonde', 'Spacecraft') }[it.kind] });
          if (out.length >= 6) break;
        }
      }
      // Planeten zuerst, sonst verdrängen Asteroiden mit ähnlichem Namen sie
      return out.sort((a, b) => (a.id.startsWith('b:') ? 1 : 0) - (b.id.startsWith('b:') ? 1 : 0));
    },
  };
}
