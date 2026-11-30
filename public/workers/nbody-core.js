// Mehrkörper-Rechnung für Asteroiden und Kometen: Sonne und alle acht Planeten ziehen an jedem Körper.
// Reines Modul ohne Browser-Abhängigkeiten – läuft im Web Worker (nbody.js) und lässt sich in Node prüfen.
//
// Einheiten: Astronomische Einheiten, Tage, Julianisches Datum. Koordinaten heliozentrisch im ICRF.
// Planeten aus den JPL-Ephemeriden (Hermite-Interpolation über Lage und Geschwindigkeit), zu jedem
// Zwischenzeitpunkt genau – linear zwischen zwei Schritten wiche die Erde um bis zu 20.000 km ab.
// Verfahren: symplektisch vierter Ordnung (Forest-Ruth/Yoshida, drei Kraftauswertungen je Schritt) mit
// einem Grundschritt von 4 Tagen, der nahe der Sonne und bei engen Planeten-Vorbeiflügen in kleinere
// Teilschritte zerfällt. Heliozentrisch mit indirektem Glied (die Planeten ziehen auch an der Sonne).
// Leapfrog (zweite Ordnung) läge bei Ceres nach 20 Jahren schon durch das Verfahren ~25.000 km daneben.

export const K2 = 2.959122082855911e-4; // GM der Sonne in AE³/Tag² (Gaußsche Konstante zum Quadrat)
const KM = 1 / 149597870.7;             // km → AE
const KMS = 86400 / 149597870.7;        // km/s → AE/Tag
const JD_UNIX = 2440587.5;
const DEG = Math.PI / 180;
const EPS = 23.43928 * DEG;
const CE = Math.cos(EPS), SE = Math.sin(EPS);
export const STEP = 4;                  // Grundschritt in Tagen
const C2 = 173.1446326846693 ** 2;      // Lichtgeschwindigkeit² in (AE/Tag)²

// Forest-Ruth: Drift-Anteile c und Kraft-Anteile d eines Schritts
const W1 = 1 / (2 - Math.cbrt(2)), W0 = -Math.cbrt(2) / (2 - Math.cbrt(2));
const FR_C = [W1 / 2, (W0 + W1) / 2, (W0 + W1) / 2, W1 / 2];
const FR_D = [W1, W0, W1];
// Zeitpunkte der drei Kraftauswertungen als Anteil des Schritts
const FR_T = [FR_C[0], FR_C[0] + FR_C[1], FR_C[0] + FR_C[1] + FR_C[2]];

// Massen der Planeten in Sonnenmassen (Erde: Erde-Mond-System)
const MASS = {
  mercury: 1 / 6023600, venus: 1 / 408523.71, earth: 1 / 328900.56, mars: 1 / 3098708,
  jupiter: 1 / 1047.3486, saturn: 1 / 3497.898, uranus: 1 / 22902.98, neptune: 1 / 19412.24,
};

/** Planetentabelle aus /api/space/planets → kompakte Form in AE und AE/Tag. */
export function makePlanets(table) {
  const out = [];
  for (const [key, p] of Object.entries(table.planets)) {
    const n = p.pos.length / 3;
    const pos = new Float64Array(n * 3), vel = new Float64Array(n * 3);
    for (let i = 0; i < n * 3; i++) { pos[i] = p.pos[i] * KM; vel[i] = p.vel[i] * KMS; }
    out.push({ key, gm: K2 * MASS[key], t0: p.t0 / 86400000 + JD_UNIX, step: p.step / 86400000, n, pos, vel });
  }
  return { list: out, from: table.range[0] / 86400000 + JD_UNIX, to: table.range[1] / 86400000 + JD_UNIX };
}

/** Lage eines Planeten (AE) zum JD per kubischer Hermite-Interpolation; out[o..o+2]. false außerhalb. */
export function planetAt(p, jd, out, o) {
  const f = (jd - p.t0) / p.step;
  if (f < 0 || f > p.n - 1) return false;
  const i = Math.min(p.n - 2, Math.floor(f));
  const t = f - i, h = p.step;
  const t2 = t * t, t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
  const a = i * 3, b = a + 3;
  for (let k = 0; k < 3; k++) out[o + k] = h00 * p.pos[a + k] + h10 * h * p.vel[a + k] + h01 * p.pos[b + k] + h11 * h * p.vel[b + k];
  return true;
}

function solveKepler(M, e) {
  M = ((M % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
  let E = e > 0.8 ? Math.PI * Math.sign(M || 1) : M;
  for (let k = 0; k < 40; k++) {
    const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= d;
    if (Math.abs(d) < 1e-12) break;
  }
  return E;
}

/**
 * Zweikörper-Zustand aus Bahnelementen (Ekliptik J2000, AE, Grad) zum JD → ICRF.
 * el: [a, e, i, Ω, ω, M0, epoch] mit M0 = mittlere Anomalie zur Epoche. Schreibt x,y,z,vx,vy,vz nach s[o..].
 */
export function keplerState(el, jd, s, o) {
  const [a, e, i, om, w, M0, epoch] = el;
  const n = Math.sqrt(K2 / (a * a * a));
  const E = solveKepler(M0 * DEG + n * (jd - epoch), e);
  const cE = Math.cos(E), sE = Math.sin(E), q = Math.sqrt(1 - e * e);
  const r = a * (1 - e * cE);
  const xp = a * (cE - e), yp = a * q * sE;
  const vf = Math.sqrt(K2 * a) / r;
  const vxp = -vf * sE, vyp = vf * q * cE;
  const ci = Math.cos(i * DEG), si = Math.sin(i * DEG), co = Math.cos(om * DEG), so = Math.sin(om * DEG), cw = Math.cos(w * DEG), sw = Math.sin(w * DEG);
  const P = [cw * co - sw * so * ci, cw * so + sw * co * ci, sw * si];
  const Q = [-sw * co - cw * so * ci, -sw * so + cw * co * ci, cw * si];
  const ex = P[0] * xp + Q[0] * yp, ey = P[1] * xp + Q[1] * yp, ez = P[2] * xp + Q[2] * yp;
  const evx = P[0] * vxp + Q[0] * vyp, evy = P[1] * vxp + Q[1] * vyp, evz = P[2] * vxp + Q[2] * vyp;
  s[o] = ex; s[o + 1] = CE * ey - SE * ez; s[o + 2] = SE * ey + CE * ez;
  s[o + 3] = evx; s[o + 4] = CE * evy - SE * evz; s[o + 5] = SE * evy + CE * evz;
}

/**
 * Das System: n Körper mit Zustand (AE, AE/Tag) und eigener Zeit. Zu Beginn steht jeder Körper auf
 * seiner Bahnepoche; sync() bringt alle auf eine gemeinsame Zeit, advance() rechnet weiter.
 */
export function createSystem(planets, elems) {
  const n = elems.length / 7;
  const s = new Float64Array(n * 6);
  const t = new Float64Array(n);
  const el = (i) => elems.subarray(i * 7, i * 7 + 7);
  const np = planets.list.length;
  const P0 = new Float64Array(np * 3), P1 = new Float64Array(np * 3), Pm = new Float64Array(np * 3);
  // Planeten zu den drei Auswertungszeiten eines ungeteilten Grundschritts (für alle Körper gleich)
  const PS = [new Float64Array(np * 3), new Float64Array(np * 3), new Float64Array(np * 3)];
  const gm = planets.list.map((p) => p.gm);
  let perturbed = true; // innerhalb 1950–2100

  for (let i = 0; i < n; i++) {
    // Epochen vor 1950 oder nach 2100: mit der Zweikörperrechnung an den Rand des Ephemeridenbereichs
    const ep = Math.min(planets.to, Math.max(planets.from, el(i)[6]));
    keplerState(el(i), ep, s, i * 6);
    t[i] = ep;
  }

  function planetsAt(jd, out) {
    for (let k = 0; k < np; k++) if (!planetAt(planets.list[k], jd, out, k * 3)) return false;
    return true;
  }

  // Beschleunigung am Ort (x,y,z) mit Planeten in P; acc[0..2]. Dazu die Korrektur der allgemeinen
  // Relativitätstheorie für die Sonne (Näherung erster Ordnung) – sie dreht die Bahnen sonnennaher Körper:
  // Icarus (Perihel 0,19 AE) läge ohne sie nach 20 Jahren rund 100.000 km daneben.
  const acc = new Float64Array(3);
  function accel(x, y, z, vx, vy, vz, withPlanets, Pm) {
    const r2 = x * x + y * y + z * z, r = Math.sqrt(r2), f = -K2 / (r2 * r);
    const v2 = vx * vx + vy * vy + vz * vz, rv = x * vx + y * vy + z * vz;
    const g = K2 / (C2 * r2 * r), a1 = g * (4 * K2 / r - v2), a2 = g * 4 * rv;
    let ax = f * x + a1 * x + a2 * vx, ay = f * y + a1 * y + a2 * vy, az = f * z + a1 * z + a2 * vz;
    if (withPlanets) {
      for (let k = 0; k < np; k++) {
        const px = Pm[k * 3], py = Pm[k * 3 + 1], pz = Pm[k * 3 + 2];
        const dx = px - x, dy = py - y, dz = pz - z;
        const d2 = dx * dx + dy * dy + dz * dz, d = Math.sqrt(d2);
        const p2 = px * px + py * py + pz * pz, pr = Math.sqrt(p2);
        const g = gm[k];
        const fd = g / (d2 * d), fp = g / (p2 * pr);
        ax += fd * dx - fp * px; ay += fd * dy - fp * py; az += fd * dz - fp * pz;
      }
    }
    acc[0] = ax; acc[1] = ay; acc[2] = az;
  }

  // Kleinster Abstand während des Schritts, geradlinig genähert: Abstand D und Relativgeschwindigkeit V
  // zu Beginn, gesucht das Minimum von |D + V·τ| für τ zwischen 0 und H. Nur der Abstand zu Beginn
  // reicht nicht: Apophis ist vier Tage vor seinem Vorbeiflug 2029 noch 0,01 AE von der Erde weg.
  function minDist2(dx, dy, dz, wx, wy, wz, H) {
    const w2 = wx * wx + wy * wy + wz * wz;
    let tau = w2 > 0 ? -(dx * wx + dy * wy + dz * wz) / w2 : 0;
    tau = H > 0 ? Math.min(H, Math.max(0, tau)) : Math.max(H, Math.min(0, tau));
    const ex = dx + wx * tau, ey = dy + wy * tau, ez = dz + wz * tau;
    return ex * ex + ey * ey + ez * ez;
  }

  // Teilschrittweite: 4 % der örtlichen Bahnzeit um Sonne bzw. Planeten am engsten Punkt des Schritts
  function maxDt(x, y, z, vx, vy, vz, H, withPlanets) {
    const r2 = minDist2(-x, -y, -z, -vx, -vy, -vz, H);
    let dt = 0.04 * Math.sqrt((r2 * Math.sqrt(r2)) / K2);
    if (withPlanets) {
      for (let k = 0; k < np; k++) {
        const o = k * 3;
        // Planetengeschwindigkeit aus Anfang und Ende des Grundschritts
        const d2 = minDist2(
          P0[o] - x, P0[o + 1] - y, P0[o + 2] - z,
          (P1[o] - P0[o]) / H - vx, (P1[o + 1] - P0[o + 1]) / H - vy, (P1[o + 2] - P0[o + 2]) / H - vz, H,
        );
        const dp = 0.04 * Math.sqrt((d2 * Math.sqrt(d2)) / gm[k]);
        if (dp < dt) dt = dp;
      }
    }
    return dt;
  }

  /** Körper in idx (gemeinsame Zeit t0) um H Tage (auch rückwärts) weiterrechnen. */
  function step(idx, t0, H) {
    const t1 = t0 + H;
    // Innerhalb 1950–2100 mit Planeten, sonst nur die Sonne
    const withPlanets = planetsAt(t0, P0) && planetsAt(t1, P1) && FR_T.every((f, k) => planetsAt(t0 + f * H, PS[k]));
    perturbed = withPlanets;
    const aH = Math.abs(H);
    for (const i of idx) {
      const o = i * 6;
      let x = s[o], y = s[o + 1], z = s[o + 2], vx = s[o + 3], vy = s[o + 4], vz = s[o + 5];
      const nsub = Math.min(4000, Math.max(1, Math.ceil(aH / maxDt(x, y, z, vx, vy, vz, H, withPlanets))));
      const h = H / nsub;
      for (let j = 0; j < nsub; j++) {
        const ts = t0 + j * h;
        for (let k = 0; k < 3; k++) {
          x += vx * h * FR_C[k]; y += vy * h * FR_C[k]; z += vz * h * FR_C[k];
          // ungeteilt: die vorab berechneten Planetenorte; geteilt: genau zum Zwischenzeitpunkt
          let P = PS[k];
          if (withPlanets && nsub > 1) { P = Pm; planetsAt(ts + FR_T[k] * h, P); }
          accel(x, y, z, vx, vy, vz, withPlanets, P);
          const d = h * FR_D[k];
          vx += acc[0] * d; vy += acc[1] * d; vz += acc[2] * d;
        }
        x += vx * h * FR_C[3]; y += vy * h * FR_C[3]; z += vz * h * FR_C[3];
      }
      s[o] = x; s[o + 1] = y; s[o + 2] = z; s[o + 3] = vx; s[o + 4] = vy; s[o + 5] = vz;
      t[i] = t1;
    }
  }

  /** Alle Körper einer gleichen Zeit bis jd rechnen, höchstens budgetMs lang. true = angekommen. */
  function advance(idx, jd, budgetMs = Infinity) {
    const start = Date.now();
    let now = t[idx[0]];
    while (Math.abs(jd - now) > 1e-9) {
      const H = Math.sign(jd - now) * Math.min(STEP, Math.abs(jd - now));
      step(idx, now, H);
      now += H;
      if (Date.now() - start > budgetMs) return false;
    }
    return true;
  }

  /** Alle Körper auf die gemeinsame Zeit jd bringen (Gruppen gleicher Epoche nacheinander). */
  function* sync(jd) {
    const groups = new Map();
    for (let i = 0; i < n; i++) {
      const k = t[i];
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(i);
    }
    let done = 0;
    for (const idx of groups.values()) {
      while (!advance(idx, jd, 40)) yield done / n;
      done += idx.length;
      yield done / n;
    }
  }

  return {
    n, state: s, time: t, sync, advance, keplerState: (i, jd, out, o) => keplerState(el(i), jd, out, o),
    all: () => Array.from({ length: n }, (_, i) => i),
    get perturbed() { return perturbed; },
  };
}
