// Ländergrenzen für die Länderfarben (Natural Earth 1:50 Mio., gemeinfrei), vereinfacht auf etwa 2 km.
import { cached, fetchWithTimeout, mark } from './sources.js';
import { diskJson } from './military.js';
import { L } from '../i18n-core.js';

const SOURCE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson';

// Englische Ländernamen (zweite Fassung für L()): aus Intl, für ein paar Sonderfälle kürzer und lesbarer.
const EN_SHORT = { hk: 'Hong Kong', mo: 'Macau', ps: 'Palestinian Territories', cd: 'DR Congo', cg: 'Republic of the Congo', mm: 'Myanmar' };
let namesEn = null;
export function regionEn(iso, fallback) {
  if (!iso) return fallback;
  if (EN_SHORT[iso]) return EN_SHORT[iso];
  try {
    namesEn ??= new Intl.DisplayNames(['en'], { type: 'region' });
    const n = namesEn.of(iso.toUpperCase());
    return n && n !== iso.toUpperCase() ? n.replace(/ & /g, ' and ') : fallback;
  } catch {
    return fallback;
  }
}

// Punkte, die weniger als `tol` Grad vom vorigen entfernt liegen, weglassen.
function thin(ring, tol = 0.02) {
  const out = [];
  for (const [x, y] of ring) {
    const p = [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
    const q = out.at(-1);
    if (!q || Math.abs(q[0] - p[0]) >= tol || Math.abs(q[1] - p[1]) >= tol) out.push(p);
  }
  if (out.length && (out[0][0] !== out.at(-1)[0] || out[0][1] !== out.at(-1)[1])) out.push(out[0]);
  return out;
}

/** [{ iso, iso3, name, polys: [[Ring außen, Löcher …]] }] */
export function countryShapes(cacheDir) {
  // Gespeichert wird nur der deutsche Name; die englische Fassung kommt beim Ausliefern dazu.
  const bilingual = (list) => list.map((s) => ({ ...s, name: L(s.name, regionEn(s.iso, s.name)) }));
  return cached('countries', 7 * 86400_000, () => diskJson(cacheDir, 'countries-50m.json', 365 * 86400_000, async () => {
    try {
      const geo = await fetchWithTimeout(SOURCE, { timeout: 90000 });
      const out = [];
      for (const f of geo.features ?? []) {
        const p = f.properties;
        const iso = [p.ISO_A2_EH, p.ISO_A2].find((v) => v && v !== '-99')?.toLowerCase() ?? null;
        if (!iso || iso === 'aq') continue; // ohne Code (umstrittene Gebiete) und Antarktis
        const g = f.geometry;
        const polys = (g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [])
          .map((poly) => poly.map((r) => thin(r)).filter((r) => r.length >= 4))
          .filter((poly) => poly.length);
        if (!polys.length) continue;
        out.push({ iso, iso3: [p.ISO_A3_EH, p.ISO_A3].find((v) => v && v !== '-99') ?? null, name: p.NAME_DE || p.NAME, polys });
      }
      if (out.length < 150) throw new Error(L('zu wenige Länder', 'too few countries'));
      mark('naturalearth', true, L(`${out.length} Ländergrenzen`, `${out.length} country borders`));
      return out;
    } catch (err) {
      mark('naturalearth', false, err.message);
      throw err;
    }
  }).then(bilingual));
}
