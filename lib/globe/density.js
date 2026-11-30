// Dichtekarte der Flüge: Aus großer Höhe zeigt sie, wo der Luftraum voll ist, statt tausender
// einzelner Symbole. Unterhalb von DENSITY_BELOW erscheinen wieder die Flugzeuge.
//
// Die Flugzeuge werden in ein Gitter von einem halben Grad gezählt, die Zählung weichgezeichnet
// und über eine Farbskala auf eine Leinwand gemalt, die als Textur über dem ganzen Globus liegt.
import { C, clock } from './util.js';

const W = 1440, H = 720; // halbes Grad je Bildpunkt
const LAT_MAX = 90;
export const DENSITY_BELOW = 2_500_000; // darunter wieder einzelne Flugzeuge
const EVERY_MS = 4000;

// Rückseite des Globus verwerfen (wie bei der Windströmung)
const SHADER = `
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);
  if (dot(materialInput.normalEC, materialInput.positionToEyeEC) < 0.0) discard;
  vec4 c = texture(image, materialInput.st);
  material.diffuse = c.rgb;
  material.alpha = c.a;
  return material;
}`;

// Farbskala: dunkelblau – türkis – gelb – weiß
const STOPS = [[0, [20, 60, 160, 0]], [0.08, [30, 110, 220, 120]], [0.3, [40, 210, 230, 185]], [0.6, [255, 215, 70, 215]], [1, [255, 255, 255, 240]]];
const RAMP = (() => {
  const out = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 1;
    while (k < STOPS.length - 1 && STOPS[k][0] < t) k++;
    const [t0, c0] = STOPS[k - 1], [t1, c1] = STOPS[k];
    const f = (t - t0) / (t1 - t0 || 1);
    for (let j = 0; j < 4; j++) out[i * 4 + j] = c0[j] + (c1[j] - c0[j]) * f;
  }
  return out;
})();

export function createDensity(viewer, flights) {
  const scene = viewer.scene;
  const camera = viewer.camera;
  let on = false, shown = false;
  let canvas = null, g = null, small = null, sg = null, texture = null, primitive = null;
  let last = 0;

  function build() {
    canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    g = canvas.getContext('2d', { willReadFrequently: true });
    small = document.createElement('canvas');
    small.width = W; small.height = H;
    sg = small.getContext('2d', { willReadFrequently: true });
    texture = new C.Texture({ context: scene.context, source: canvas });
    const material = new C.Material({ fabric: { uniforms: { image: canvas }, source: SHADER }, translucent: true });
    material.uniforms.image = texture;
    primitive = scene.primitives.add(new C.Primitive({
      geometryInstances: new C.GeometryInstance({
        geometry: new C.RectangleGeometry({
          rectangle: C.Rectangle.fromDegrees(-180, -LAT_MAX, 180, LAT_MAX), height: 12_000,
          vertexFormat: C.EllipsoidSurfaceAppearance.VERTEX_FORMAT, granularity: C.Math.toRadians(2),
        }),
      }),
      appearance: new C.EllipsoidSurfaceAppearance({ material, flat: true, aboveGround: false }),
      asynchronous: false, allowPicking: false, show: false,
    }));
  }

  function paint() {
    // Zählen
    const counts = new Float32Array(W * H);
    let max = 0;
    for (const [lat, lon] of flights.positions()) {
      const x = Math.floor(((lon + 180) / 360) * W) % W;
      const y = Math.min(H - 1, Math.max(0, Math.floor(((LAT_MAX - lat) / (2 * LAT_MAX)) * H)));
      const k = y * W + x;
      counts[k]++;
      if (counts[k] > max) max = counts[k];
    }
    // Zählung als Graustufe, dann weichzeichnen und einfärben
    const img = sg.createImageData(W, H);
    for (let i = 0; i < counts.length; i++) {
      if (!counts[i]) continue;
      const v = Math.min(255, 70 + 185 * (Math.log1p(counts[i]) / Math.log1p(Math.max(4, max))));
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255;
      img.data[i * 4 + 3] = v;
    }
    sg.putImageData(img, 0, 0);
    g.clearRect(0, 0, W, H);
    g.filter = 'blur(3px)';
    g.drawImage(small, 0, 0);
    g.drawImage(small, 0, 0);
    g.filter = 'none';
    const out = g.getImageData(0, 0, W, H);
    const px = out.data;
    // Auf den dichtesten Fleck beziehen; die Wurzel hebt mittlere Dichten in den gelben Bereich.
    let maxA = 1;
    for (let i = 3; i < px.length; i += 4) if (px[i] > maxA) maxA = px[i];
    for (let i = 0; i < px.length; i += 4) {
      const a = Math.round(255 * (px[i + 3] / maxA) ** 0.55);
      px[i] = RAMP[a * 4]; px[i + 1] = RAMP[a * 4 + 1]; px[i + 2] = RAMP[a * 4 + 2]; px[i + 3] = RAMP[a * 4 + 3];
    }
    g.putImageData(out, 0, 0);
    if (!texture.isDestroyed()) texture.copyFrom({ source: canvas });
  }

  function destroyAll() {
    if (primitive) scene.primitives.remove(primitive); // gibt Material und Textur mit frei
    primitive = null;
    if (texture && !texture.isDestroyed()) texture.destroy();
    texture = canvas = g = small = sg = null;
  }

  return {
    set(value) {
      on = value;
      if (on && !primitive) build();
      if (!on) { flights.suspend(false, 'density'); shown = false; destroyAll(); }
      last = 0;
      return on;
    },
    get active() { return on && shown; },
    tick(now) {
      if (!on || !primitive) return;
      // In der Zeitreise passt die Dichte der Live-Flüge nicht zum Bild – dann aus.
      const high = clock.live && camera.positionCartographic.height > DENSITY_BELOW;
      if (high !== shown) {
        shown = high;
        primitive.show = high;
        flights.suspend(high, 'density');
        last = 0;
      }
      if (shown && now - last > EVERY_MS) { last = now; paint(); }
    },
    destroy() { on = false; destroyAll(); },
  };
}
