// Animierte Strömung: Wind in 10 m Höhe (Wettermodell GFS der NOAA, 1°-Gitter) oder
// Meeresströmung an der Oberfläche (NOAA CoastWatch, 1°-Gitter). Beide teilen diese Darstellung.
//
// Die Partikel leben in Breite/Länge und werden in eine Leinwand gezeichnet, die den sichtbaren
// Ausschnitt in Plattkarten-Abbildung abdeckt. Die Leinwand liegt als Textur auf einer Fläche
// knapp über dem Globus; nach jeder Kamerabewegung wird die Fläche auf den neuen Ausschnitt gelegt.
// So bleiben die Linien beim Heranzoomen scharf, und die Bewegung wirkt in jeder Höhe gleich schnell.
import { C, RAD, api } from './util.js';
import { LOCALE, tr } from '../i18n.js';

const TRAIL = 8;          // gespeicherte Positionen je Partikel (Länge des Schweifs)
const FRAME_MS = 33;      // höchstens etwa 30 Zeichnungen pro Sekunde
const MAX_LAT = 85;

// Einstellungen je Feld. step: Weg je Bild in Anteilen der Ausschnitthöhe bei 1 m/s.
export const FLOWS = {
  wind: {
    endpoint: '/api/wind', count: 5000, step: 3e-4, minSpeed: 0,
    // Farbe nach Windstärke (m/s): schwach blau, mäßig weiß, frisch gelb, stürmisch rot
    bands: [[4, '150,205,255'], [9, '235,245,255'], [15, '255,214,110'], [Infinity, '255,120,90']],
    info: (t) => tr(`Modell GFS · gilt für ${t}`, `GFS model · valid for ${t}`), error: tr('Wind', 'Wind'),
  },
  currents: {
    endpoint: '/api/currents', count: 4500, step: 6e-3, minSpeed: 0.01,
    // Strömung (m/s): schwach blaugrün bis stark weiß
    bands: [[0.15, '60,150,200'], [0.4, '90,200,235'], [0.8, '170,240,255'], [Infinity, '255,255,255']],
    info: (t) => tr(`NOAA CoastWatch · Tagesmittel ${t}`, `NOAA CoastWatch · daily mean ${t}`), error: tr('Meeresströmung', 'Ocean currents'), dateOnly: true,
  },
};

// Fläche mit eigener Textur: Rückseite des Globus verwerfen, damit nichts durch die Erde scheint.
const SHADER = `
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);
  if (dot(materialInput.normalEC, materialInput.positionToEyeEC) < 0.0) discard;
  vec4 c = texture(image, materialInput.st);
  material.diffuse = c.rgb;
  material.alpha = c.a * opacity;
  return material;
}`;

function decode(b64, scale) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const ints = new Int16Array(bytes.buffer);
  const out = new Float32Array(ints.length);
  for (let i = 0; i < ints.length; i++) out[i] = ints[i] === -32768 ? NaN : ints[i] * scale; // -32768: kein Wert (Land)
  return out;
}

export function createWind(viewer, ui, key = 'wind') {
  const F = FLOWS[key];
  const COUNT = F.count, STEP = F.step, BANDS = F.bands;
  const scene = viewer.scene;
  const camera = viewer.camera;
  let on = false;
  let field = null;       // { grid, u, v, valid, run }
  let refreshTimer = null;
  let seq = 0; // Nummer des letzten set(): ein überholter Aufruf hängt keinen moveEnd-Listener mehr an
  let removeMoveEnd = null;

  // Zeichenfläche und Darstellung
  let canvas = null, g = null, texture = null, primitive = null;
  let view = null;        // { w, s, width, height, W, H, step }
  let lastDraw = 0;

  // Partikel: Ringpuffer mit gemeinsamem Kopf, damit nicht jedes Bild alle Positionen verschoben werden
  const lon = new Float32Array(COUNT * TRAIL);
  const lat = new Float32Array(COUNT * TRAIL);
  const age = new Int16Array(COUNT);
  const life = new Int16Array(COUNT);
  const band = new Uint8Array(COUNT);
  let head = 0;

  // ── Windfeld ──
  function sample(la, lo) {
    const { nx, ny, la1, lo1, dx, dy } = field.grid;
    const x = ((((lo - lo1) % 360) + 360) % 360) / dx;
    const y = Math.max(0, Math.min(ny - 1.001, (la - la1) / dy));
    const i0 = Math.floor(x) % nx, j0 = Math.floor(y);
    const i1 = (i0 + 1) % nx, j1 = j0 + 1;
    const fx = x - Math.floor(x), fy = y - j0;
    const a = j0 * nx + i0, b = j0 * nx + i1, c = j1 * nx + i0, d = j1 * nx + i1;
    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
    return [
      field.u[a] * w00 + field.u[b] * w10 + field.u[c] * w01 + field.u[d] * w11,
      field.v[a] * w00 + field.v[b] * w10 + field.v[c] * w01 + field.v[d] * w11,
    ];
  }

  async function load() {
    const r = await api(F.endpoint);
    if (!on) return;
    field = { grid: r.grid, u: decode(r.u, r.scale), v: decode(r.v, r.scale), valid: r.valid, run: r.run };
    const t = new Date(r.valid).toLocaleString(LOCALE, F.dateOnly ? { dateStyle: 'medium' } : { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    ui.onOverlayInfo(key, F.info(t));
  }

  // ── Ausschnitt ──
  function computeView() {
    const camH = camera.positionCartographic.height;
    const r = camH < 6_000_000 ? camera.computeViewRectangle(scene.globe.ellipsoid) : null;
    let w = -180, e = 180, s = -MAX_LAT, n = MAX_LAT;
    if (r) {
      w = r.west / RAD; e = r.east / RAD; s = r.south / RAD; n = r.north / RAD;
      if (e <= w) e += 360;
      // Etwas Rand, damit beim Schwenken nicht sofort die Kante sichtbar wird
      const pw = (e - w) * 0.15, ph = (n - s) * 0.15;
      w -= pw; e += pw; s = Math.max(-MAX_LAT, s - ph); n = Math.min(MAX_LAT, n + ph);
      if (e - w >= 300) { w = -180; e = 180; }
    }
    const width = e - w, height = n - s;
    // Quadratische Bildpunkte in der Mitte des Ausschnitts
    const aspect = height / (width * Math.max(0.2, Math.cos(((s + n) / 2) * RAD)));
    const max = Math.max(1024, Math.min(2048, Math.round(scene.canvas.width * 1.3)));
    let W = max, H = Math.round(max * aspect);
    if (H > max) { H = max; W = Math.round(max / aspect); }
    W = Math.max(256, W); H = Math.max(256, H);
    return { w, s, width, height, W, H, step: height * 111_320 * STEP, h: Math.min(5000, Math.max(30, camH * 0.004)) };
  }

  function rebuild() {
    if (!on) return;
    const next = computeView();
    const prevArea = area(view);
    const sizeChanged = !view || next.W !== view.W || next.H !== view.H;
    view = next;
    if (sizeChanged) {
      canvas = document.createElement('canvas');
      canvas.width = view.W;
      canvas.height = view.H;
      g = canvas.getContext('2d');
    }
    if (primitive) scene.primitives.remove(primitive);
    dropTexture();
    // Jede Fläche bekommt eine eigene Textur; das Material kann sie beim Aufräumen selbst freigeben.
    texture = new C.Texture({ context: scene.context, source: canvas });
    const material = new C.Material({ fabric: { uniforms: { image: canvas, opacity: 0.9 }, source: SHADER }, translucent: true });
    material.uniforms.image = texture; // eigene Textur, die in jedem Bild nur neu befüllt wird
    const e = view.w + view.width;
    primitive = scene.primitives.add(new C.Primitive({
      geometryInstances: new C.GeometryInstance({
        geometry: new C.RectangleGeometry({
          rectangle: C.Rectangle.fromDegrees(view.w, view.s, e > 180 ? e - 360 : e, view.s + view.height),
          height: view.h,
          vertexFormat: C.EllipsoidSurfaceAppearance.VERTEX_FORMAT,
          granularity: Math.min(1, view.width / 60) * RAD,
        }),
      }),
      appearance: new C.EllipsoidSurfaceAppearance({ material, flat: true, aboveGround: false }),
      asynchronous: false,
      allowPicking: false,
    }));
    // Partikel außerhalb des neuen Ausschnitts neu verteilen. Ist der Ausschnitt gewachsen
    // (herausgezoomt), entsprechend viele auch von innen, damit die neue Fläche gleich gefüllt ist.
    const keep = prevArea ? Math.min(1, prevArea / area(view)) : 0;
    for (let p = 0; p < COUNT; p++) {
      const k = p * TRAIL + head;
      if (!inside(lat[k], lon[k]) || Math.random() > keep) spawn(p);
    }
  }

  function area(v) {
    return v ? v.width * (Math.sin((v.s + v.height) * RAD) - Math.sin(v.s * RAD)) : 0;
  }

  function dropTexture() {
    if (texture && !texture.isDestroyed()) texture.destroy();
    texture = null;
  }

  function inside(la, lo) {
    const dl = ((((lo - view.w) % 360) + 360) % 360);
    return dl <= view.width && la >= view.s && la <= view.s + view.height;
  }

  function spawn(p) {
    // Flächentreu verteilen (sonst häufen sich die Partikel zu den Polen hin). Felder mit Lücken
    // (Meeresströmung über Land): ein paar Versuche, einen Ort mit Strömung zu treffen.
    const s0 = Math.sin(view.s * RAD), s1 = Math.sin((view.s + view.height) * RAD);
    let la, lo;
    for (let k = 0; k < 8; k++) {
      la = Math.asin(s0 + Math.random() * (s1 - s0)) / RAD;
      lo = view.w + Math.random() * view.width;
      if (!F.minSpeed || !field) break;
      const [u, v] = sample(la, lo);
      if (Math.hypot(u, v) >= F.minSpeed) break;
    }
    for (let t = 0; t < TRAIL; t++) { lon[p * TRAIL + t] = lo; lat[p * TRAIL + t] = la; }
    age[p] = 0;
    life[p] = 50 + Math.floor(Math.random() * 90);
  }

  // ── Bild ──
  function step() {
    const prev = head;
    head = (head + 1) % TRAIL;
    const m = view.step;
    for (let p = 0; p < COUNT; p++) {
      const k0 = p * TRAIL + prev, k1 = p * TRAIL + head;
      const la = lat[k0], lo = lon[k0];
      if (++age[p] > life[p] || !inside(la, lo)) { spawn(p); continue; }
      const [u, v] = sample(la, lo);
      const speed = Math.hypot(u, v);
      if (!(speed >= F.minSpeed)) { spawn(p); continue; } // kein Wert (Land) oder Stillstand
      let b = 0;
      while (speed > BANDS[b][0]) b++;
      band[p] = b;
      lat[k1] = la + (v * m) / 111_320;
      lon[k1] = lo + (u * m) / (111_320 * Math.max(0.1, Math.cos(la * RAD)));
    }
  }

  function draw() {
    const { W, H, w, s, width, height } = view;
    const sx = W / width, sy = H / height, top = s + height;
    g.clearRect(0, 0, W, H);
    g.lineWidth = Math.max(1.3, W / 1100);
    g.lineCap = 'round';
    for (let b = 0; b < BANDS.length; b++) {
      for (let seg = 0; seg < TRAIL - 1; seg++) {
        g.strokeStyle = `rgba(${BANDS[b][1]},${(0.85 * (1 - seg / (TRAIL - 1))).toFixed(2)})`;
        g.beginPath();
        const ka = (head - seg + TRAIL) % TRAIL, kb = (head - seg - 1 + TRAIL) % TRAIL;
        for (let p = 0; p < COUNT; p++) {
          if (band[p] !== b || age[p] <= seg) continue;
          const a = p * TRAIL + ka, c = p * TRAIL + kb;
          const x0 = ((((lon[a] - w) % 360) + 360) % 360) * sx, x1 = ((((lon[c] - w) % 360) + 360) % 360) * sx;
          if (Math.abs(x1 - x0) > W / 2) continue; // über die Datumsgrenze gesprungen
          g.moveTo(x0, (top - lat[a]) * sy);
          g.lineTo(x1, (top - lat[c]) * sy);
        }
        g.stroke();
      }
    }
    if (!texture.isDestroyed()) texture.copyFrom({ source: canvas });
  }

  function clear() {
    clearInterval(refreshTimer);
    refreshTimer = null;
    removeMoveEnd?.();
    removeMoveEnd = null;
    if (primitive) scene.primitives.remove(primitive);
    primitive = null;
    dropTexture();
    canvas = g = view = field = null;
    ui.onOverlayInfo(key, null);
  }

  return {
    async set(value) {
      const my = ++seq;
      clear();
      on = value;
      if (!on) return false;
      refreshTimer = setInterval(() => load().catch(() => {}), 30 * 60_000);
      try {
        await load();
      } catch (err) {
        if (my !== seq) return on; // überholt: der neuere Aufruf entscheidet
        ui.toast(`${F.error}: ${err.message}`);
        on = false;
        return false;
      }
      if (my !== seq) return on;
      if (!on) return false;
      removeMoveEnd = camera.moveEnd.addEventListener(rebuild);
      rebuild();
      return true;
    },
    tick(now) {
      if (!on || !field || !view || now - lastDraw < FRAME_MS) return;
      lastDraw = now;
      step();
      draw();
    },
    destroy() { seq++; on = false; clear(); },
    /** Für die Fehlersuche: aktueller Ausschnitt und Zahl der Partikel darin. */
    get state() {
      if (!view) return { on, view: null };
      let visible = 0;
      for (let p = 0; p < COUNT; p++) if (inside(lat[p * TRAIL + head], lon[p * TRAIL + head])) visible++;
      return { on, field: Boolean(field), view: { w: view.w, s: view.s, width: view.width, height: view.height, W: view.W, H: view.H }, visible };
    },
  };
}
