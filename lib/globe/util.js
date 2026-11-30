// Kleine Helfer, die überall gebraucht werden.
import { tr, LOCALE, num } from '../i18n.js';
export const C = window.Cesium;
export const RAD = Math.PI / 180;
export const FT = 0.3048;
export const KT = 0.514444;

// Gemeinsame Uhr: in der Zeitreise der gezeigte Zeitpunkt, sonst die echte Zeit.
// Ebenen, die selbst rechnen (Satelliten, Erdbeben, Brände), fragen hier statt Date.now().
export const clock = {
  replay: null, // ms seit 1970 oder null = live
  now() { return this.replay ?? Date.now(); },
  get live() { return this.replay == null; },
};

// Punkte auf dem Großkreis zwischen zwei Orten (Grad), als Cartesian3 in fester Höhe.
export function greatCircle(lat1, lon1, lat2, lon2, height = 0, stepDeg = 1) {
  const a = C.Cartographic.fromDegrees(lon1, lat1), b = C.Cartographic.fromDegrees(lon2, lat2);
  const geod = new C.EllipsoidGeodesic(a, b);
  const n = Math.max(2, Math.ceil(geod.surfaceDistance / (stepDeg * 111_320)));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const c = geod.interpolateUsingFraction(i / n);
    out.push(C.Cartesian3.fromRadians(c.longitude, c.latitude, height));
  }
  return out;
}

// Zielpunkt nach Strecke (m) und Peilung (Grad) auf der Kugel.
export function destination(lat, lon, brgDeg, distM) {
  const d = distM / 6_371_000, b = brgDeg * RAD, p1 = lat * RAD, l1 = lon * RAD;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [p2 / RAD, ((l2 / RAD + 540) % 360) - 180];
}

export async function api(path) {
  const res = await fetch(path, { cache: 'no-store' });
  let body = null;
  try { body = await res.json(); } catch { /* leer */ }
  if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
  return body;
}

export function throttle(fn, ms) {
  let last = 0;
  return (...a) => {
    const now = performance.now();
    if (now - last >= ms) { last = now; fn(...a); }
  };
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// Koppelnavigation: Position aus letzter Meldung, Kurs und Geschwindigkeit fortschreiben.
export function deadReckon(lat, lon, trackDeg, speedMs, seconds) {
  const d = speedMs * seconds;
  const tr = trackDeg * RAD;
  const nLat = lat + (d * Math.cos(tr)) / 111320;
  const nLon = lon + (d * Math.sin(tr)) / (111320 * Math.max(0.05, Math.cos(nLat * RAD)));
  return [nLat, ((nLon + 540) % 360) - 180];
}

export function fmtLat(v) { return `${Math.abs(v).toFixed(4)}°${v >= 0 ? 'N' : 'S'}`; }
export function fmtLon(v) { return `${Math.abs(v).toFixed(4)}°${v >= 0 ? 'E' : 'W'}`; }

export function fmtDms(v, pos, neg) {
  const a = Math.abs(v);
  const d = Math.floor(a);
  const m = Math.floor((a - d) * 60);
  const s = ((a - d - m / 60) * 3600).toFixed(1);
  return `${String(d).padStart(pos === 'E' ? 3 : 2, '0')}°${String(m).padStart(2, '0')}′${s.padStart(4, '0')}″${v >= 0 ? pos : neg}`;
}

export function fmtDist(m) {
  // Im Sonnensystem: Astronomische Einheiten bzw. Millionen Kilometer
  if (m >= 1.5e10) return `${(m / 1.495978707e11).toLocaleString(LOCALE, { maximumFractionDigits: m >= 1.5e12 ? 1 : 3 })} ${tr('AE', 'AU')}`;
  if (m >= 1e9) return `${(m / 1e9).toLocaleString(LOCALE, { maximumFractionDigits: 2 })} ${tr('Mio. km', 'million km')}`;
  if (m >= 100_000) return `${Math.round(m / 1000).toLocaleString(LOCALE)} km`;
  if (m >= 1000) return `${num(m / 1000, 1)} km`;
  return `${Math.round(m)} m`;
}

export function fmtAge(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return tr(`vor ${s} s`, `${s} s ago`);
  if (s < 3600) return tr(`vor ${Math.round(s / 60)} min`, `${Math.round(s / 60)} min ago`);
  if (s < 86400) return tr(`vor ${Math.round(s / 3600)} h`, `${Math.round(s / 3600)} h ago`);
  return tr(`vor ${Math.round(s / 86400)} d`, `${Math.round(s / 86400)} d ago`);
}

export const pad3 = (n) => String(Math.round(((n % 360) + 360) % 360)).padStart(3, '0');

// Großkreisabstand und Peilung zwischen zwei Punkten (Grad).
export function distBearing(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * RAD, p2 = lat2 * RAD, dl = (lon2 - lon1) * RAD;
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const dist = 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a)));
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return { dist, brg: ((Math.atan2(y, x) / RAD) + 360) % 360 };
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Einträge aus der Zeit vor der Umbenennung („weltblick:…“) werden beim ersten Lesen übernommen.
function readStored(key) {
  const v = localStorage.getItem(`wuw:${key}`);
  if (v != null) return v;
  const old = localStorage.getItem(`weltblick:${key}`);
  if (old != null) { localStorage.setItem(`wuw:${key}`, old); localStorage.removeItem(`weltblick:${key}`); }
  return old;
}

export const store = {
  get(key, fallback) {
    try { const v = readStored(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`wuw:${key}`, JSON.stringify(value)); } catch { /* privater Modus */ }
  },
};

// Bodenpunkt unter der Bildmitte (oder unter der Kamera, falls die Mitte in den Himmel zeigt).
export function viewCenter(viewer) {
  const scene = viewer.scene;
  const canvas = scene.canvas;
  const p = viewer.camera.pickEllipsoid(new C.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2), scene.globe.ellipsoid);
  const carto = p ? C.Cartographic.fromCartesian(p) : viewer.camera.positionCartographic;
  return { lat: carto.latitude / RAD, lon: carto.longitude / RAD };
}

// Prüfer, ob ein Punkt von der Kamera aus vor dem Erdhorizont liegt.
// Symbole auf der Erdrückseite werden damit ausdrücklich ausgeblendet: Auf manchen
// Grafikkarten verdeckt der Globus Billboards nicht zuverlässig, dann scheinen sie
// als verkleinerter Pulk durch die Erde und wandern beim Schwenken mit.
// Gleiche Rechnung wie C.EllipsoidalOccluder, aber ohne Zwischenvektoren: Die Prüfung läuft
// für Zehntausende Symbole, während sich die Kamera bewegt.
const INV_A = 1 / 6378137, INV_B = 1 / 6356752.3142451793; // WGS84
export function horizonOccluder(viewer) {
  const c = viewer.camera.positionWC;
  const cx = c.x * INV_A, cy = c.y * INV_A, cz = c.z * INV_B; // Kamera im skalierten Raum (Erde = Einheitskugel)
  const limb2 = cx * cx + cy * cy + cz * cz - 1; // Abstand² zum Horizont
  return {
    isPointVisible(p) {
      const vx = p.x * INV_A - cx, vy = p.y * INV_A - cy, vz = p.z * INV_B - cz;
      const dot = -(vx * cx + vy * cy + vz * cz);
      if (limb2 < 0) return dot <= 0; // Kamera unter der Oberfläche
      return !(dot > limb2 && (dot * dot) / (vx * vx + vy * vy + vz * vz) > limb2);
    },
  };
}

// Horizontprüfung für eine ganze Sammlung (Billboards, Punkte, Beschriftungen).
// Die Ebene legt am Element nur fest, ob es gewollt ist (el.want, ohne Angabe: ja);
// gezeichnet wird es, wenn es außerdem vor dem Horizont liegt. Siehe engine.js.
//
// Sammlungen mit festen Orten (Brände) kann die Ebene mit `coll.wbStatic = true` anmelden:
// Die werden bei ruhender Kamera nur geprüft, wenn die Ebene `coll.wbDirty = true` setzt
// (neue Elemente, geändertes want).
export function cullCollection(coll, horizon) {
  coll.wbDirty = false;
  for (let i = 0, n = coll.length; i < n; i++) {
    const el = coll.get(i);
    const show = el.want !== false && horizon.isPointVisible(el.position);
    if (el.show !== show) el.show = show;
  }
}
