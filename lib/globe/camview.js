// 3D-Bildtafel der gewählten Webcam: Das aktuelle Bild schwebt als Tafel in der Szene, Linien
// verbinden ihre Ecken mit dem Kamerastandort.
// - Blickrichtung bekannt (foto-webcam.eu): Die Tafel steht in Blickrichtung vor der Kamera, die
//   Linien bilden den Blickkegel – man sieht, wohin die Kamera schaut.
// - sonst: Die Tafel schwebt über der Kamera und dreht sich zum Betrachter.
// Das Bild kommt über den eigenen Server (/api/webcams/image): WebGL darf Bilder fremder Seiten
// ohne CORS-Freigabe nicht als Textur verwenden.
import { C, RAD, debounce } from './util.js';

const HFOV = 62 * RAD;        // angenommener waagrechter Bildwinkel (die Quellen nennen keinen)
const MAX_VIEW = 400_000;     // weiter weg ist die Tafel nur ein Fleck – dann aus
const COLOR = '#ff5fd2';

export function createCamView(viewer) {
  const scene = viewer.scene;
  const camera = viewer.camera;
  const lines = scene.primitives.add(new C.PolylineCollection());
  let quad = null;
  let cam = null;
  let img = null;
  let timer = null;
  let token = 0;          // verwirft verspätete Bilder einer vorher gewählten Kamera
  let builtDist = 0;      // Kameraabstand beim letzten Aufbau
  let builtBack = false;  // Betrachter stand beim Aufbau hinter der Tafel (Bild gespiegelt gezeigt)
  let panel = null;       // { center, normal } der Tafel
  let anchorPos = null;

  function clear() {
    if (quad) { scene.primitives.remove(quad); quad = null; }
    lines.removeAll();
  }

  // Liegt Relief unter der Kamera (Gelände oder 3D-Städte)? Ohne Relief liegt alles auf Meereshöhe.
  function relief() {
    if (!(scene.terrainProvider instanceof C.EllipsoidTerrainProvider)) return true;
    for (let i = 0; i < scene.primitives.length; i++) {
      const p = scene.primitives.get(i);
      if (p instanceof C.Cesium3DTileset && p.show) return true;
    }
    return false;
  }

  function anchor() {
    const carto = C.Cartographic.fromDegrees(cam.lon, cam.lat);
    let h = 0;
    if (relief()) h = Number.isFinite(cam.elev) ? cam.elev : (scene.globe.getHeight(carto) ?? 0);
    return C.Cartesian3.fromRadians(carto.longitude, carto.latitude, h + 5);
  }

  function behind() {
    if (!panel) return false;
    return C.Cartesian3.dot(panel.normal, C.Cartesian3.subtract(camera.positionWC, panel.center, new C.Cartesian3())) < 0;
  }

  const add = (a, b, s) => C.Cartesian3.add(a, C.Cartesian3.multiplyByScalar(b, s, new C.Cartesian3()), new C.Cartesian3());

  function build() {
    clear();
    if (!cam || !img?.naturalWidth) return;
    const P = anchor();
    anchorPos = P;
    const up = C.Ellipsoid.WGS84.geodeticSurfaceNormal(P, new C.Cartesian3());
    const east = C.Cartesian3.normalize(C.Cartesian3.cross(C.Cartesian3.UNIT_Z, up, new C.Cartesian3()), new C.Cartesian3());
    const north = C.Cartesian3.cross(up, east, new C.Cartesian3());
    const dist = C.Cartesian3.distance(camera.positionWC, P);
    builtDist = dist;
    const d = Math.min(6000, Math.max(60, dist * 0.22));
    const w = 2 * d * Math.tan(HFOV / 2);
    const h = w * (img.naturalHeight / img.naturalWidth);
    const directed = Number.isFinite(cam.dir);

    // look: Blickrichtung dessen, der das Bild richtig herum sieht
    let look, center;
    if (directed) {
      look = C.Cartesian3.normalize(add(C.Cartesian3.multiplyByScalar(north, Math.cos(cam.dir * RAD), new C.Cartesian3()), east, Math.sin(cam.dir * RAD)), new C.Cartesian3());
      center = add(add(P, look, d), up, h / 2 + d * 0.12);
    } else {
      // zum Betrachter gedreht: waagrechter Anteil der Richtung Kamera → Betrachter
      const toViewer = C.Cartesian3.subtract(camera.positionWC, P, new C.Cartesian3());
      const flat = add(toViewer, up, -C.Cartesian3.dot(toViewer, up));
      const fwd = C.Cartesian3.magnitude(flat) > 1 ? C.Cartesian3.normalize(flat, flat) : north;
      look = C.Cartesian3.negate(fwd, new C.Cartesian3());
      center = add(P, up, d * 0.55 + h / 2);
    }
    const right = C.Cartesian3.normalize(C.Cartesian3.cross(look, up, new C.Cartesian3()), new C.Cartesian3());
    const normal = C.Cartesian3.negate(look, new C.Cartesian3());
    const corner = (sx, sy) => add(add(center, right, (sx * w) / 2), up, (sy * h) / 2);
    const BL = corner(-1, -1), BR = corner(1, -1), TR = corner(1, 1), TL = corner(-1, 1);
    // Von hinten gesehen (Blickrichtung bekannt, Betrachter steht vor der Kamera): Bild spiegeln,
    // damit Schrift und Landschaft lesbar bleiben.
    panel = { center, normal };
    builtBack = behind();
    const st = builtBack ? [1, 0, 0, 0, 0, 1, 1, 1] : [0, 0, 1, 0, 1, 1, 0, 1];

    const pos = new Float64Array(12);
    [BL, BR, TR, TL].forEach((p, i) => { pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z; });
    const nrm = new Float32Array(12);
    for (let i = 0; i < 4; i++) { nrm[i * 3] = normal.x; nrm[i * 3 + 1] = normal.y; nrm[i * 3 + 2] = normal.z; }
    const geometry = new C.Geometry({
      attributes: {
        position: new C.GeometryAttribute({ componentDatatype: C.ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values: pos }),
        normal: new C.GeometryAttribute({ componentDatatype: C.ComponentDatatype.FLOAT, componentsPerAttribute: 3, values: nrm }),
        st: new C.GeometryAttribute({ componentDatatype: C.ComponentDatatype.FLOAT, componentsPerAttribute: 2, values: new Float32Array(st) }),
      },
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      primitiveType: C.PrimitiveType.TRIANGLES,
      boundingSphere: C.BoundingSphere.fromPoints([BL, BR, TR, TL]),
    });
    quad = scene.primitives.add(new C.Primitive({
      geometryInstances: new C.GeometryInstance({ geometry, id: { layer: 'cams', id: cam.id } }),
      appearance: new C.MaterialAppearance({
        material: C.Material.fromType('Image', { image: img }),
        materialSupport: C.MaterialAppearance.MaterialSupport.TEXTURED,
        flat: true, faceForward: true, closed: false, translucent: false,
      }),
      asynchronous: false,
    }));

    const col = C.Color.fromCssColorString(COLOR);
    lines.add({ positions: [TL, TR, BR, BL, TL], width: 2, material: C.Material.fromType('Color', { color: col }) });
    const ray = C.Material.fromType('Color', { color: col.withAlpha(0.65) });
    for (const c of [TL, TR, BR, BL]) lines.add({ positions: [P, c], width: 1.2, material: ray });
  }

  function load(first) {
    const my = token;
    const next = new Image();
    next.onload = () => {
      if (my !== token) return;
      const aspectChanged = !img || Math.abs(next.naturalWidth / next.naturalHeight - img.naturalWidth / img.naturalHeight) > 0.01;
      img = next;
      if (first || aspectChanged || !quad) build();
      else quad.appearance.material.uniforms.image = next;
    };
    next.onerror = () => { if (my === token && first) clear(); }; // Bild nicht abrufbar: keine Tafel
    next.src = `/api/webcams/image?id=${encodeURIComponent(cam.id)}&t=${Date.now()}`;
  }

  // Nach Kamerabewegungen neu ausrichten (zum Betrachter) bzw. bei stark geändertem Abstand neu bemessen
  const onMove = debounce(() => {
    if (!cam || !img) return;
    const dist = anchorPos ? C.Cartesian3.distance(camera.positionWC, anchorPos) : 0;
    const ratio = builtDist ? dist / builtDist : 2;
    if (!Number.isFinite(cam.dir) || ratio > 1.6 || ratio < 0.6 || behind() !== builtBack) build();
  }, 250);
  camera.moveEnd.addEventListener(onMove);

  return {
    show(c) {
      this.hide();
      cam = c;
      token++;
      load(true);
      // neues Bild im Takt der Kamera, frühestens jede Minute
      const every = Math.max(60, Number(c.refresh) || 300) * 1000;
      timer = setInterval(() => load(false), every);
    },
    hide() {
      token++;
      clearInterval(timer);
      timer = null;
      cam = null;
      img = null;
      anchorPos = null;
      panel = null;
      clear();
    },
    /** Je Bild: weit weg ausblenden */
    tick() {
      if (!anchorPos) return;
      const near = C.Cartesian3.distance(camera.positionWC, anchorPos) < MAX_VIEW;
      if (quad) quad.show = near;
      lines.show = near;
    },
    get active() { return cam?.id ?? null; },
  };
}
