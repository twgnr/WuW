// Planeten als Kugeln mit echter Oberfläche: Textur (Solar System Scope, CC BY 4.0, aus NASA-Aufnahmen),
// Achse und Drehung nach der IAU, Licht von der Sonne (Tag- und Nachtseite, Phasen) und Saturns Ringe mit
// dem Schatten des Planeten.
//
// Jede Kugel liegt in ihrem körperfesten System (z = Nordpol, x = Nullmeridian). Die Modellmatrix setzt
// sich in jedem Bild aus heliozentrischer Lage und Drehung zusammen; die Richtung zur Sonne bekommt der
// Shader in eben diesem System.
import { C } from './util.js';
import { tr } from '../i18n.js';

const DEG = Math.PI / 180;

// IAU WGCCRE 2015: Pol (Rektaszension, Deklination, Grad; Änderung je Jahrhundert) und Nullmeridian
// W = W0 + Wd·d (Grad, d = Tage seit J2000). Periodische Kleinglieder weggelassen.
const IAU = {
  mercury: { ra: [281.0103, -0.0328], dec: [61.4155, -0.0049], w: [329.5988, 6.1385108] },
  venus: { ra: [272.76, 0], dec: [67.16, 0], w: [160.20, -1.4813688] },
  mars: { ra: [317.269202, -0.10927547], dec: [54.432516, -0.05827105], w: [176.049863, 350.891982443297] },
  jupiter: { ra: [268.056595, -0.006499], dec: [64.495303, 0.002413], w: [284.95, 870.536] },
  saturn: { ra: [40.589, -0.036], dec: [83.537, -0.004], w: [38.90, 810.7939024] },
  uranus: { ra: [257.311, 0], dec: [-15.175, 0], w: [203.81, -501.1600928] },
  neptune: { ra: [299.36, 0], dec: [43.46, 0], w: [249.978, 541.1397757] },
};

// Radien (m): Äquator und Pol – Jupiter und Saturn sind deutlich abgeplattet
const RADII = {
  mercury: [2.4397e6, 2.4397e6], venus: [6.0518e6, 6.0518e6], mars: [3.3962e6, 3.3762e6], jupiter: [7.1492e7, 6.6854e7],
  saturn: [6.0268e7, 5.4364e7], uranus: [2.5559e7, 2.4973e7], neptune: [2.4764e7, 2.4341e7],
};
const TEXTURES = {
  mercury: '2k_mercury.jpg', venus: '2k_venus_atmosphere.jpg', mars: '2k_mars.jpg', jupiter: '2k_jupiter.jpg',
  saturn: '2k_saturn.jpg', uranus: '2k_uranus.jpg', neptune: '2k_neptune.jpg',
};
// Saturnringe: Bereich der Textur (aus ihrem Helligkeitsverlauf an Cassini-Teilung und A-Ring angepasst)
const RING_IN = 7.6e7, RING_OUT = 1.388e8;

/** Körperfestes System → ICRF als Matrix3 (Spalten: Nullmeridian, 90° Ost, Nordpol). */
export function bodyFrame(key, jd, out = new C.Matrix3()) {
  const p = IAU[key];
  if (!p) return C.Matrix3.clone(C.Matrix3.IDENTITY, out);
  const d = jd - 2451545, T = d / 36525;
  let ra = p.ra[0] + p.ra[1] * T, dec = p.dec[0] + p.dec[1] * T, w = p.w[0] + p.w[1] * d;
  if (key === 'neptune') {
    const N = (357.85 + 52.316 * T) * DEG;
    ra += 0.70 * Math.sin(N); dec -= 0.51 * Math.cos(N); w -= 0.48 * Math.sin(N);
  }
  ra *= DEG; dec *= DEG; w = (w % 360) * DEG;
  const z = [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
  const x0 = [-Math.sin(ra), Math.cos(ra), 0];                    // aufsteigender Knoten des Äquators
  const y0 = [z[1] * x0[2] - z[2] * x0[1], z[2] * x0[0] - z[0] * x0[2], z[0] * x0[1] - z[1] * x0[0]];
  const x = [0, 1, 2].map((k) => Math.cos(w) * x0[k] + Math.sin(w) * y0[k]);
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  // Matrix3 nimmt Zeilen: Zeile k = k-te Komponente der drei Spaltenvektoren
  return C.Matrix3.fromRowMajorArray([x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]], out);
}

// Oberfläche: Normale aus den Texturkoordinaten (Cesium bildet s aus der negierten Normale, s = 0 liegt
// beim Nullmeridian), Textur um eine halbe Drehung versetzt (Bild beginnt bei 180° W). Licht: Lambert mit
// weichem Terminator und etwas Restlicht, damit die Nachtseite nicht ganz verschwindet.
// Schatten auf der Tagseite: bis zu vier Monde (m0–m3: Lage im körperfesten System, Radius; Halbschatten
// aus der scheinbaren Größe der Sonne) und bei Saturn die Ringe (Strahl zur Sonne trifft die Ringebene,
// Dichte aus der Ringtextur – die Cassini-Teilung wirft eine helle Lücke in den Schatten).
const MAX_SHADOW_MOONS = 4;
function planetSource(ring) {
  return `
float moonShadow(vec3 p, vec4 mo) {
  if (mo.w <= 0.0) return 1.0;
  vec3 d = mo.xyz - p;
  float along = dot(d, sunDir);
  if (along <= 0.0) return 1.0;
  float perp = length(d - along * sunDir);
  float pw = along * sunAngR + 1000.0;
  return mix(0.06, 1.0, smoothstep(mo.w - pw, mo.w + pw, perp));
}
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material m = czm_getDefaultMaterial(materialInput);
  vec2 st = materialInput.st;
  float lon = (st.s - 0.5) * czm_twoPi;
  float lat = (st.t - 0.5) * czm_pi;
  vec3 n = vec3(-cos(lat) * cos(lon), -cos(lat) * sin(lon), sin(lat));
  vec2 uv = vec2(fract(st.s + 0.5), st.t);
  vec3 col = textureGrad(image, uv, dFdx(st), dFdy(st)).rgb;
  float l = dot(n, sunDir);
  float shade = 1.0;
  if (l > -0.05) {
    vec3 p = vec3(n.xy * radii.x, n.z * radii.y);
    shade = moonShadow(p, m0) * moonShadow(p, m1) * moonShadow(p, m2) * moonShadow(p, m3);
    ${ring ? `if (abs(sunDir.z) > 1e-4) {
      float t = -p.z / sunDir.z;
      if (t > 0.0) {
        float r = length(p.xy + t * sunDir.xy);
        if (r > rIn && r < rOut) shade *= 1.0 - 0.85 * texture(ringImage, vec2((r - rIn) / (rOut - rIn), 0.5)).a;
      }
    }` : ''}
  }
  float light = smoothstep(-0.08, 0.25, l) * (0.35 + 0.65 * clamp(l, 0.0, 1.0)) * shade + 0.025;
  m.diffuse = vec3(0.0);
  m.emission = col * light;
  return m;
}`;
}

// Monde: einfarbige Kugeln mit Sonnenlicht; shade < 1, solange der Planet sie verfinstert
const MOON_SOURCE = `
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material m = czm_getDefaultMaterial(materialInput);
  vec2 st = materialInput.st;
  float lon = (st.s - 0.5) * czm_twoPi;
  float lat = (st.t - 0.5) * czm_pi;
  vec3 n = vec3(-cos(lat) * cos(lon), -cos(lat) * sin(lon), sin(lat));
  float l = dot(n, sunDir);
  // leichte Fleckung, damit die Kugel nicht wie Plastik wirkt
  float grain = 0.88 + 0.12 * fract(sin(dot(floor(st * vec2(64.0, 32.0)), vec2(12.9898, 78.233))) * 43758.5453);
  float light = smoothstep(-0.08, 0.25, l) * (0.35 + 0.65 * clamp(l, 0.0, 1.0)) * shade + 0.02;
  m.diffuse = vec3(0.0);
  m.emission = color.rgb * grain * light;
  return m;
}`;

// Ringe: st.s = Anteil vom Innen- zum Außenrand, st.t = Winkel. Schatten des Planeten auf den Ringen:
// Punkt liegt auf der Nachtseite und näher an der Achse zur Sonne als der Planetenradius.
const RING_SOURCE = `
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material m = czm_getDefaultMaterial(materialInput);
  vec2 st = materialInput.st;
  vec4 tex = texture(image, vec2(st.s, 0.5));
  float r = mix(rIn, rOut, st.s);
  float a = st.t * czm_twoPi;
  vec3 p = vec3(r * cos(a), r * sin(a), 0.0);
  float along = dot(p, sunDir);
  vec3 perp = p - along * sunDir;
  float shadow = (along < 0.0 && length(perp) < planetR) ? 0.08 : 1.0;
  // flacher Lichteinfall: Ringe werden dunkler, je flacher die Sonne über der Ringebene steht
  float tilt = 0.35 + 0.65 * sqrt(abs(sunDir.z));
  m.diffuse = vec3(0.0);
  m.emission = tex.rgb * shadow * tilt;
  m.alpha = tex.a * 0.95;
  return m;
}`;

function sphere(scene, id, radii, material) {
  return scene.primitives.add(new C.Primitive({
    geometryInstances: new C.GeometryInstance({
      geometry: new C.EllipsoidGeometry({
        radii, stackPartitions: 64, slicePartitions: 128,
        vertexFormat: C.MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat,
      }),
      id,
    }),
    appearance: new C.MaterialAppearance({ material, flat: true, materialSupport: C.MaterialAppearance.MaterialSupport.TEXTURED }),
    asynchronous: false, show: false,
  }));
}

// Kreisring als eigene Geometrie mit Texturkoordinaten (s radial, t Winkel)
function ringGeometry(rIn, rOut, segments = 256) {
  const pos = [], nrm = [], st = [], idx = [];
  for (let k = 0; k <= segments; k++) {
    const t = k / segments, a = t * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
    pos.push(rIn * c, rIn * s, 0, rOut * c, rOut * s, 0);
    nrm.push(0, 0, 1, 0, 0, 1);
    st.push(0, t, 1, t);
    if (k < segments) { const i = 2 * k; idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); }
  }
  return new C.Geometry({
    attributes: {
      position: new C.GeometryAttribute({ componentDatatype: C.ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values: new Float64Array(pos) }),
      normal: new C.GeometryAttribute({ componentDatatype: C.ComponentDatatype.FLOAT, componentsPerAttribute: 3, values: new Float32Array(nrm) }),
      st: new C.GeometryAttribute({ componentDatatype: C.ComponentDatatype.FLOAT, componentsPerAttribute: 2, values: new Float32Array(st) }),
    },
    indices: new Uint32Array(idx), primitiveType: C.PrimitiveType.TRIANGLES,
    boundingSphere: new C.BoundingSphere(C.Cartesian3.ZERO, rOut),
  });
}

/** Kugel (und bei Saturn die Ringe) eines Planeten. update() je Bild mit Modellmatrix und Sonnenrichtung. */
export function createPlanet(scene, key, id) {
  const [re, rp] = RADII[key];
  const ringed = key === 'saturn';
  const uniforms = {
    image: `/textures/${TEXTURES[key]}`, sunDir: new C.Cartesian3(1, 0, 0), radii: new C.Cartesian2(re, rp), sunAngR: 0,
    m0: new C.Cartesian4(), m1: new C.Cartesian4(), m2: new C.Cartesian4(), m3: new C.Cartesian4(),
  };
  if (ringed) Object.assign(uniforms, { ringImage: '/textures/2k_saturn_ring_alpha.png', rIn: RING_IN, rOut: RING_OUT });
  const material = new C.Material({
    fabric: { type: `WuwPlanet_${key}`, uniforms, source: planetSource(ringed) },
    translucent: false,
  });
  const prims = [sphere(scene, id, new C.Cartesian3(re, re, rp), material)];
  let ringMat = null;
  if (key === 'saturn') {
    ringMat = new C.Material({
      fabric: {
        type: 'WuwRings',
        uniforms: { image: '/textures/2k_saturn_ring_alpha.png', sunDir: new C.Cartesian3(1, 0, 0), rIn: RING_IN, rOut: RING_OUT, planetR: re },
        source: RING_SOURCE,
      },
      translucent: true,
    });
    prims.push(scene.primitives.add(new C.Primitive({
      geometryInstances: new C.GeometryInstance({ geometry: ringGeometry(RING_IN, RING_OUT), id }),
      appearance: new C.MaterialAppearance({
        material: ringMat, flat: true, translucent: true, closed: false, faceForward: false,
        materialSupport: C.MaterialAppearance.MaterialSupport.TEXTURED,
        renderState: { cull: { enabled: false }, depthTest: { enabled: true }, depthMask: false, blending: C.BlendingState.ALPHA_BLEND },
      }),
      asynchronous: false, show: false,
    })));
  }
  const frame = new C.Matrix3();
  const frameT = new C.Matrix3();
  const rot = new C.Matrix4();
  const rel = new C.Cartesian3();
  const shadowSlots = ['m0', 'm1', 'm2', 'm3'];
  return {
    radius: re,
    /**
     * helioToWorld: Matrix4 (heliozentrisch ICRF → erdfest), helio: Lage, jd: Zeit,
     * moons: [{ helio, r }] – die größten werfen ihre Schatten auf den Planeten.
     */
    update(show, helioToWorld, helio, jd, moons = []) {
      for (const p of prims) p.show = show;
      if (!show) return;
      bodyFrame(key, jd, frame);
      C.Matrix3.transpose(frame, frameT);
      C.Matrix4.fromRotationTranslation(frame, helio, rot);
      for (const p of prims) C.Matrix4.multiply(helioToWorld, rot, p.modelMatrix);
      // Sonne vom Planeten aus, im körperfesten System
      const u = material.uniforms;
      const s = C.Cartesian3.normalize(C.Cartesian3.negate(helio, u.sunDir), u.sunDir);
      C.Matrix3.multiplyByVector(frameT, s, u.sunDir);
      if (ringMat) C.Cartesian3.clone(u.sunDir, ringMat.uniforms.sunDir);
      u.sunAngR = SUN_R / C.Cartesian3.magnitude(helio);
      // Monde ins körperfeste System; nur die, deren Schatten den Planeten treffen kann (auf der Sonnenseite)
      const cand = moons.map((mo) => {
        C.Matrix3.multiplyByVector(frameT, C.Cartesian3.subtract(mo.helio, helio, rel), rel);
        return { x: rel.x, y: rel.y, z: rel.z, r: mo.r, along: C.Cartesian3.dot(rel, u.sunDir) };
      }).filter((c) => c.along > 0).sort((a, b) => b.r - a.r).slice(0, MAX_SHADOW_MOONS);
      shadowSlots.forEach((k, i) => {
        const c = cand[i];
        if (c) { u[k].x = c.x; u[k].y = c.y; u[k].z = c.z; u[k].w = c.r; } else u[k].w = 0;
      });
    },
    hide() { for (const p of prims) p.show = false; },
  };
}

const SUN_R = 6.957e8;

/** Mond als Kugel mit Sonnenlicht. update() je Bild; shade < 1 während einer Verfinsterung durch den Planeten. */
export function createMoonSphere(scene, id, r, color) {
  const material = new C.Material({
    fabric: { type: 'WuwMoon', uniforms: { color: C.Color.fromCssColorString(color), sunDir: new C.Cartesian3(1, 0, 0), shade: 1 }, source: MOON_SOURCE },
    translucent: false,
  });
  const prim = sphere(scene, id, new C.Cartesian3(r, r, r), material);
  const d = new C.Cartesian3(), s = new C.Cartesian3(), perp = new C.Cartesian3();
  return {
    /** helio: Lage des Mondes, planetHelio/planetR: der Planet, der ihn verfinstern kann. */
    update(show, helioToWorld, helio, planetHelio, planetR) {
      prim.show = show;
      if (!show) return;
      C.Matrix4.multiplyByTranslation(helioToWorld, helio, prim.modelMatrix);
      // Modellsystem = ICRF-Achsen, die Sonnenrichtung also direkt
      C.Cartesian3.normalize(C.Cartesian3.negate(helio, s), s);
      C.Cartesian3.clone(s, material.uniforms.sunDir);
      // Kernschatten des Planeten: Planet zwischen Mond und Sonne, Abstand zur Schattenachse < Radius
      C.Cartesian3.subtract(planetHelio, helio, d);
      const along = C.Cartesian3.dot(d, s);
      let shade = 1;
      if (along > 0) {
        const dist = C.Cartesian3.magnitude(C.Cartesian3.subtract(d, C.Cartesian3.multiplyByScalar(s, along, perp), perp));
        const pw = (along * SUN_R) / C.Cartesian3.magnitude(helio);
        const t = Math.min(1, Math.max(0, (dist - (planetR - pw)) / (2 * pw)));
        shade = 0.05 + 0.95 * t * t * (3 - 2 * t);
      }
      material.uniforms.shade = shade;
    },
    hide() { prim.show = false; },
  };
}

export const TEXTURE_CREDIT = tr('Planetentexturen: Solar System Scope (CC BY 4.0), nach NASA-Aufnahmen', 'Planet textures: Solar System Scope (CC BY 4.0), based on NASA imagery');
