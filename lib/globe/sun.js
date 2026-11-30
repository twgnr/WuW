// Die Sonne im Sonnensystem: Kugel mit aktuellem SDO-Bild auf der Seite, die zur Erde zeigt, Richtungen in
// Sonnenkoordinaten (für aktive Regionen und koronale Massenauswürfe) und die Drehung der Sonne.
//
// Sonnenkoordinaten (Stonyhurst): Breite vom Sonnenäquator, Länge von der Mitte der Scheibe aus Sicht der
// Erde, nach Westen positiv (Westen = rechts im Bild, dorthin trägt die Drehung alles).
import { C } from './util.js';
import { AU, SUN } from './solar.js';

/**
 * Trifft ein koronaler Massenauswurf die Erde? Zuerst die Vorhersage des Modells WSA-Enlil (NASA),
 * sonst grob: Liegt die Erde im Öffnungskegel, Ankunft bei gleichbleibender Geschwindigkeit.
 * Liefert { at (ms), glancing, model } oder null.
 */
export function cmeEarthHit(c) {
  const hit = c.hits?.find((h) => h.where === 'Earth');
  if (hit) return { at: hit.at, glancing: hit.glancing, model: true };
  const ang = Math.acos(Math.cos(c.lat * Math.PI / 180) * Math.cos(c.lon * Math.PI / 180)) * 180 / Math.PI;
  if (ang >= c.half) return null;
  return { at: c.t21 + ((AU - 21.5 * SUN.r) / (c.speed * 1000)) * 1000, glancing: ang > c.half * 0.6, model: false };
}

const DEG = Math.PI / 180;
// Drehachse der Sonne (IAU): Rektaszension 286,13°, Deklination 63,87° – als Einheitsvektor im ICRF
const POLE_RA = 286.13 * DEG, POLE_DEC = 63.87 * DEG;
export const SUN_POLE = new C.Cartesian3(Math.cos(POLE_DEC) * Math.cos(POLE_RA), Math.cos(POLE_DEC) * Math.sin(POLE_RA), Math.sin(POLE_DEC));

/** Achsen für Sonnenkoordinaten: e (zur Erde, in die Äquatorebene der Sonne gelegt), w (Westen), P (Nordpol). */
export function sunAxes(earthDir, out = { e: new C.Cartesian3(), w: new C.Cartesian3(), p: SUN_POLE, n: new C.Cartesian3(), r: new C.Cartesian3() }) {
  const P = SUN_POLE;
  // e': Erde in der Äquatorebene der Sonne; w = P × e' zeigt nach Westen (rechts im Bild)
  C.Cartesian3.subtract(earthDir, C.Cartesian3.multiplyByScalar(P, C.Cartesian3.dot(earthDir, P), out.e), out.e);
  C.Cartesian3.normalize(out.e, out.e);
  C.Cartesian3.normalize(C.Cartesian3.cross(P, out.e, out.w), out.w);
  // Bildachsen für die Projektion: Norden = Pol in die Bildebene gelegt, rechts = Westen
  C.Cartesian3.subtract(P, C.Cartesian3.multiplyByScalar(earthDir, C.Cartesian3.dot(P, earthDir), out.n), out.n);
  C.Cartesian3.normalize(out.n, out.n);
  C.Cartesian3.cross(C.Cartesian3.negate(earthDir, out.r), out.n, out.r);
  C.Cartesian3.normalize(out.r, out.r);
  return out;
}

/** Richtung (ICRF, Einheitsvektor) zu Sonnenbreite/-länge in Grad, Länge nach Westen positiv. */
export function sunDir(axes, latDeg, lonWDeg, out = new C.Cartesian3()) {
  const la = latDeg * DEG, lo = lonWDeg * DEG;
  const c = Math.cos(la);
  out.x = c * (Math.cos(lo) * axes.e.x + Math.sin(lo) * axes.w.x) + Math.sin(la) * axes.p.x;
  out.y = c * (Math.cos(lo) * axes.e.y + Math.sin(lo) * axes.w.y) + Math.sin(la) * axes.p.y;
  out.z = c * (Math.cos(lo) * axes.e.z + Math.sin(lo) * axes.w.z) + Math.sin(la) * axes.p.z;
  return out;
}

/** Synodische Drehung (von der Erde aus gesehen) in Grad pro Tag – am Äquator schneller als an den Polen. */
export function sunRotation(latDeg) {
  const s2 = Math.sin(latDeg * DEG) ** 2;
  return 14.713 - 2.396 * s2 - 1.787 * s2 * s2 - 0.9856;
}

// Shader: Punkt auf der Kugel aus den Texturkoordinaten (EllipsoidGeometry: s = Länge, t = Breite im
// Modellsystem, hier ICRF). Achtung: Cesium bildet s aus der negierten Normale (atan2(−y, −x)), s = 0,5
// liegt also bei Länge 180°. Auf der Seite zur Erde das SDO-Bild senkrecht projiziert (so, wie die Sonde
// die Scheibe sieht), dahinter eine gleichmäßige Sonnenoberfläche; am Rand weich ineinander.
const SUN_SOURCE = `
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material m = czm_getDefaultMaterial(materialInput);
  vec2 st = materialInput.st;
  float lon = (st.s - 0.5) * czm_twoPi;
  float lat = (st.t - 0.5) * czm_pi;
  vec3 n = vec3(-cos(lat) * cos(lon), -cos(lat) * sin(lon), sin(lat));
  vec3 base = texture(farImage, st).rgb * 0.9;
  float mu = dot(n, earthDir);
  vec3 col = base;
  if (mu > 0.0) {
    vec2 uv = vec2(0.5 + 0.5 * rDisk * dot(n, rightDir), 0.5 + 0.5 * rDisk * dot(n, northDir));
    vec3 img = texture(image, uv).rgb * gain;
    col = mix(base, img, smoothstep(0.0, 0.1, mu) * hasImage);
  }
  m.diffuse = vec3(0.0);
  m.emission = col;
  return m;
}`;

export function createSunSphere(scene, radius, id) {
  const material = new C.Material({
    fabric: {
      type: 'WuwSun',
      uniforms: {
        image: '/textures/2k_sun.jpg', farImage: '/textures/2k_sun.jpg',
        earthDir: new C.Cartesian3(1, 0, 0), northDir: new C.Cartesian3(0, 0, 1), rightDir: new C.Cartesian3(0, 1, 0),
        rDisk: 0.94, hasImage: 0, gain: 1,
      },
      source: SUN_SOURCE,
    },
    translucent: false,
  });
  const primitive = scene.primitives.add(new C.Primitive({
    geometryInstances: new C.GeometryInstance({
      geometry: new C.EllipsoidGeometry({
        radii: new C.Cartesian3(radius, radius, radius), stackPartitions: 96, slicePartitions: 192,
        vertexFormat: C.MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat,
      }),
      id,
    }),
    appearance: new C.MaterialAppearance({ material, flat: true, materialSupport: C.MaterialAppearance.MaterialSupport.TEXTURED }),
    asynchronous: false, show: false,
  }));
  let channel = null;
  return {
    primitive,
    /** SDO-Kanal setzen (HMIIC, 0193, …); rDisk = Sonnenradius / halbe Bildbreite; stamp erzwingt ein neues Bild. */
    setImage(ch, rDisk, stamp) {
      const key = `${ch}:${stamp}`;
      if (key === channel) return;
      channel = key;
      material.uniforms.image = `/api/sun/image?ch=${encodeURIComponent(ch)}&t=${stamp}`;
      material.uniforms.rDisk = rDisk;
      material.uniforms.hasImage = 1;
      // Sichtbild ist schon hell, die UV-Bilder etwas anheben
      material.uniforms.gain = ch === 'HMIIC' ? 1 : 1.25;
    },
    /** Blickrichtung der Erde und Bildachsen (aus sunAxes). */
    orient(earthDir, axes) {
      C.Cartesian3.clone(earthDir, material.uniforms.earthDir);
      C.Cartesian3.clone(axes.n, material.uniforms.northDir);
      C.Cartesian3.clone(axes.r, material.uniforms.rightDir);
    },
  };
}
