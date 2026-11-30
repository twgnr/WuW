// Bahnrechnung für das Sonnensystem. Alle Positionen heliozentrisch in Metern, Achsen des ICRF
// (Äquator und Frühlingspunkt J2000) – dieselben Achsen, in denen Cesium Sonne und Mond rechnet.
//
// Planeten: Näherungs-Bahnelemente der NASA/JPL (E. M. Standish, „Keplerian Elements for Approximate
// Positions of the Major Planets“, Tabelle 1, gültig 1800–2050, Fehler höchstens einige Bogenminuten).
// Kleinkörper: oskulierende Bahnelemente aus der Small-Body Database, Zweikörperrechnung ab der Epoche.
import { tr } from '../i18n.js';

export const AU = 1.495978707e11;
const DEG = Math.PI / 180;
const EPS = 23.43928 * DEG; // Schiefe der Ekliptik J2000
const COS_EPS = Math.cos(EPS), SIN_EPS = Math.sin(EPS);
const JD_UNIX = 2440587.5;
const GAUSS_DEG_PER_DAY = 0.9856076686; // mittlere Bewegung bei a = 1 AE

export const jdOf = (ms) => ms / 86400_000 + JD_UNIX;

// a [AE], e, I, L, ϖ (Länge des Perihels), Ω – je Wert und Änderung pro Jahrhundert
const STANDISH = {
  mercury: [[0.38709927, 0.00000037], [0.20563593, 0.00001906], [7.00497902, -0.00594749], [252.25032350, 149472.67411175], [77.45779628, 0.16047689], [48.33076593, -0.12534081]],
  venus: [[0.72333566, 0.00000390], [0.00677672, -0.00004107], [3.39467605, -0.00078890], [181.97909950, 58517.81538729], [131.60246718, 0.00268329], [76.67984255, -0.27769418]],
  earth: [[1.00000261, 0.00000562], [0.01671123, -0.00004392], [-0.00001531, -0.01294668], [100.46457166, 35999.37244981], [102.93768193, 0.32327364], [0, 0]],
  mars: [[1.52371034, 0.00001847], [0.09339410, 0.00007882], [1.84969142, -0.00813131], [-4.55343205, 19140.30268499], [-23.94362959, 0.44441088], [49.55953891, -0.29257343]],
  jupiter: [[5.20288700, -0.00011607], [0.04838624, -0.00013253], [1.30439695, -0.00183714], [34.39644051, 3034.74612775], [14.72847983, 0.21252668], [100.47390909, 0.20469106]],
  saturn: [[9.53667594, -0.00125060], [0.05386179, -0.00050991], [2.48599187, 0.00193609], [49.95424423, 1222.49362201], [92.59887831, -0.41897216], [113.66242448, -0.28867794]],
  uranus: [[19.18916464, -0.00196176], [0.04725744, -0.00004397], [0.77263783, -0.00242939], [313.23810451, 428.48202785], [170.95427630, 0.40805281], [74.01692503, 0.04240589]],
  neptune: [[30.06992276, 0.00026291], [0.00859048, 0.00005105], [1.77004347, 0.00035372], [-55.12002969, 218.45945325], [44.96476227, -0.32241464], [131.78422574, -0.00508664]],
};

// Anzeige: Name, mittlerer Radius (m), Farbe, Umlaufzeit (Jahre), Kurzinfo
export const PLANETS = {
  mercury: { name: tr('Merkur', 'Mercury'), r: 2.4397e6, color: '#b9b2a8', period: 0.2408, note: tr('Kleinster Planet, ohne nennenswerte Atmosphäre.', 'Smallest planet, with no significant atmosphere.') },
  venus: { name: 'Venus', r: 6.0518e6, color: '#f1d9a0', period: 0.6152, note: tr('Dichte CO₂-Atmosphäre, an der Oberfläche über 460 °C.', 'Dense CO₂ atmosphere, over 460 °C at the surface.') },
  earth: { name: tr('Erde', 'Earth'), r: 6.371e6, color: '#5fa8ff', period: 1.0000, note: tr('Hier sind wir.', 'We are here.') },
  mars: { name: 'Mars', r: 3.3895e6, color: '#ff7a4a', period: 1.8809, note: tr('Der rote Planet; Rover Curiosity und Perseverance sind dort unterwegs.', 'The red planet; the Curiosity and Perseverance rovers are active there.') },
  jupiter: { name: 'Jupiter', r: 6.9911e7, color: '#e8c9a0', period: 11.862, note: tr('Größter Planet, über 90 bekannte Monde.', 'Largest planet, over 90 known moons.') },
  saturn: { name: 'Saturn', r: 5.8232e7, color: '#f3dd9a', period: 29.457, note: tr('Ringplanet, Dichte geringer als die von Wasser.', 'Ringed planet, less dense than water.') },
  uranus: { name: 'Uranus', r: 2.5362e7, color: '#a6f0f0', period: 84.011, note: tr('Rollt um 98° gekippt auf seiner Bahn.', 'Rolls along its orbit, tilted by 98°.') },
  neptune: { name: tr('Neptun', 'Neptune'), r: 2.4622e7, color: '#6f8cff', period: 164.79, note: tr('Äußerster Planet, die stärksten Winde im Sonnensystem.', 'Outermost planet, the strongest winds in the solar system.') },
};
export const SUN = { name: tr('Sonne', 'Sun'), r: 6.957e8, color: '#ffd45a' };
export const MOON = { name: tr('Mond', 'Moon'), r: 1.7374e6, color: '#d8d8d8' };

// Kepler-Gleichung M = E − e·sin E (Bogenmaß), auch für sehr exzentrische Bahnen (Halley: e = 0,97).
function eccentricAnomaly(M, e) {
  M = ((M % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
  let E = e > 0.8 ? Math.PI * Math.sign(M || 1) : M;
  for (let k = 0; k < 30; k++) {
    const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= d;
    if (Math.abs(d) < 1e-10) break;
  }
  return E;
}

// Bahnebene → Ekliptik → Äquator (ICRF). Winkel in Grad, a in AE. Schreibt [x, y, z] in Metern nach out.
function toIcrf(a, e, iDeg, omDeg, wDeg, E, out) {
  const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const i = iDeg * DEG, om = omDeg * DEG, w = wDeg * DEG;
  const cw = Math.cos(w), sw = Math.sin(w), co = Math.cos(om), so = Math.sin(om), ci = Math.cos(i), si = Math.sin(i);
  const x = (cw * co - sw * so * ci) * xp + (-sw * co - cw * so * ci) * yp;
  const y = (cw * so + sw * co * ci) * xp + (-sw * so + cw * co * ci) * yp;
  const z = (sw * si) * xp + (cw * si) * yp;
  out[0] = x * AU;
  out[1] = (COS_EPS * y - SIN_EPS * z) * AU;
  out[2] = (SIN_EPS * y + COS_EPS * z) * AU;
  return out;
}

/** Bahnelemente eines Planeten zum Zeitpunkt (JD) als { a, e, i, om, w, M } in AE und Grad. */
function planetElements(key, jd) {
  const T = (jd - 2451545) / 36525;
  const [a, e, I, L, peri, node] = STANDISH[key].map(([v, r]) => v + r * T);
  return { a, e, i: I, om: node, w: peri - node, M: L - peri };
}

// JPL-Ephemeriden 1950–2100 (/api/space/planets): Lage in km und Geschwindigkeit in km/s in festen
// Schritten. Dazwischen kubische Hermite-Interpolation – auf wenige hundert Kilometer genau statt der
// Bogenminuten der Näherungsformeln (bei Jupiter rund 450.000 km).
let EPHEM = null;
export function setPlanetEphemeris(table) { EPHEM = table?.planets ?? null; }
export const planetEphemerisLoaded = () => Boolean(EPHEM);

function ephemPosition(p, ms, out) {
  const f = (ms - p.t0) / p.step;
  const n = p.pos.length / 3;
  if (!(f >= 0 && f <= n - 1)) return null;
  const i = Math.min(n - 2, Math.floor(f));
  const t = f - i, h = p.step / 1000; // Sekunden
  const t2 = t * t, t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
  const a = i * 3, b = a + 3;
  for (let k = 0; k < 3; k++) out[k] = (h00 * p.pos[a + k] + h10 * h * p.vel[a + k] + h01 * p.pos[b + k] + h11 * h * p.vel[b + k]) * 1000;
  return out;
}

export function planetPosition(key, jd, out = [0, 0, 0]) {
  const p = EPHEM?.[key];
  if (p && ephemPosition(p, (jd - JD_UNIX) * 86400_000, out)) return out;
  const el = planetElements(key, jd);
  return toIcrf(el.a, el.e, el.i, el.om, el.w, eccentricAnomaly(el.M * DEG, el.e), out);
}

/** Punkte der Bahnellipse (für die Bahnlinie), heliozentrisch in Metern. */
export function orbitPoints({ a, e, i, om, w }, n = 256) {
  const pts = [];
  for (let k = 0; k <= n; k++) pts.push(toIcrf(a, e, i, om, w, (2 * Math.PI * k) / n, [0, 0, 0]));
  return pts;
}
export const planetOrbit = (key, jd, n) => orbitPoints(planetElements(key, jd), n);

// Kleinkörper aus /api/space/bodies (Feldreihenfolge siehe lib/server/space.js)
export function bodyFromRow(r) {
  const [name, kind, a, e, i, om, w, ma, epoch, tp, H, diameter, per, pha, neo, cls] = r;
  const n = GAUSS_DEG_PER_DAY / a ** 1.5; // Grad pro Tag
  // Mittlere Anomalie bei JD 0 – ohne Angabe aus der Perihelzeit
  const M0 = ma != null && epoch != null ? ma - n * epoch : tp != null ? -n * tp : null;
  return { name, kind, a, e, i, om, w, n, M0, H, diameter, per, pha: Boolean(pha), neo: Boolean(neo), cls };
}

export function bodyPosition(b, jd, out = [0, 0, 0]) {
  return toIcrf(b.a, b.e, b.i, b.om, b.w, eccentricAnomaly((b.M0 + b.n * jd) * DEG, b.e), out);
}

/** Raumsonde: zwischen den Tageswerten von Horizons mit Hermite-ähnlicher Glättung (Catmull-Rom). */
export function craftPosition(c, ms, out = [0, 0, 0]) {
  const f = (ms - c.t0) / c.step;
  const n = c.pos.length;
  if (f < 0 || f > n - 1) return null;
  const i = Math.min(n - 2, Math.floor(f));
  const t = f - i;
  const p0 = c.pos[Math.max(0, i - 1)], p1 = c.pos[i], p2 = c.pos[i + 1], p3 = c.pos[Math.min(n - 1, i + 2)];
  const t2 = t * t, t3 = t2 * t;
  for (let k = 0; k < 3; k++) {
    const v = 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
    out[k] = v * 1000; // km → m
  }
  return out;
}

// ── Monde: Bahnelemente relativ zum Planeten, schon im ICRF (Horizons REF_PLANE=FRAME) ──
// el: { a (km), e, i, om, w (Grad), ma (Grad zur Epoche), n (Grad/s), epoch (ms) }
function frameOrbit(a, e, iDeg, omDeg, wDeg, E, out) {
  const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const i = iDeg * DEG, om = omDeg * DEG, w = wDeg * DEG;
  const cw = Math.cos(w), sw = Math.sin(w), co = Math.cos(om), so = Math.sin(om), ci = Math.cos(i), si = Math.sin(i);
  out[0] = ((cw * co - sw * so * ci) * xp + (-sw * co - cw * so * ci) * yp) * 1000;
  out[1] = ((cw * so + sw * co * ci) * xp + (-sw * so + cw * co * ci) * yp) * 1000;
  out[2] = ((sw * si) * xp + (cw * si) * yp) * 1000;
  return out;
}
/** Lage eines Mondes relativ zu seinem Planeten (m, ICRF) aus den Bahnelementen. */
export function moonKepler(el, ms, out = [0, 0, 0]) {
  const M = (el.ma + (el.n * (ms - el.epoch)) / 1000) * DEG;
  return frameOrbit(el.a, el.e, el.i, el.om, el.w, eccentricAnomaly(M, el.e), out);
}
export function moonOrbitPoints(el, n = 180) {
  const pts = [];
  for (let k = 0; k <= n; k++) pts.push(frameOrbit(el.a, el.e, el.i, el.om, el.w, (2 * Math.PI * k) / n, [0, 0, 0]));
  return pts;
}

/** Ekliptik → ICRF als 3×3-Matrix (Spalten): Achsen der Ekliptik in ICRF-Koordinaten. */
export const ECLIPTIC_AXES = [[1, 0, 0], [0, COS_EPS, SIN_EPS], [0, -SIN_EPS, COS_EPS]];
