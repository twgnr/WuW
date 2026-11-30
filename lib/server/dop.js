// Amtliche Luftbilder (Digitale Orthophotos) der Bundesländer, 10–40 cm pro Bildpunkt.
// Die Länder bieten sie als offene WMS-Dienste an; der Server holt je Kachel (Web-Mercator) ein
// durchsichtiges PNG und reicht es weiter. Über den Server, weil manche Dienste kein CORS senden.
// Hamburg fehlt: dessen Dienst ist nicht frei erreichbar.
import { UA } from './sources.js';
import { L } from '../i18n-core.js';

// [Name, WMS-Adresse, Ebene, Behörde, [West, Süd, Ost, Nord], höchste Zoomstufe]
export const DOP_STATES = {
  bw: ['Baden-Württemberg', 'https://owsproxy.lgl-bw.de/owsproxy/ows/WMS_LGL-BW_ATKIS_DOP_20_C', 'IMAGES_DOP_20_RGB', 'LGL Baden-Württemberg', [7.5, 47.5, 10.5, 49.8], 19],
  by: ['Bayern', 'https://geoservices.bayern.de/od/wms/dop/v1/dop40', 'by_dop40c', 'Bayerische Vermessungsverwaltung', [8.95, 47.27, 13.84, 50.57], 18],
  bb: ['Brandenburg', 'https://isk.geobasis-bb.de/mapproxy/dop20c/service/wms', 'bebb_dop20c', 'LGB Brandenburg', [11.26, 51.35, 14.77, 53.56], 19],
  be: ['Berlin', 'https://gdi.berlin.de/services/wms/truedop_2024', 'truedop_2024', 'Geoportal Berlin', [13.08, 52.33, 13.77, 52.68], 19],
  he: ['Hessen', 'https://www.gds-srv.hessen.de/cgi-bin/lika-services/ogc-free-images.ows', 'he_dop20_rgb', 'HVBG Hessen', [7.77, 49.39, 10.24, 51.66], 19],
  mv: ['Mecklenburg-Vorpommern', 'https://www.geodaten-mv.de/dienste/adv_dop', 'mv_dop', 'LAiV Mecklenburg-Vorpommern', [10.59, 53.11, 14.42, 54.69], 19],
  ni: ['Niedersachsen', 'https://opendata.lgln.niedersachsen.de/doorman/noauth/dop_wms', 'ni_dop20', 'LGLN Niedersachsen', [6.65, 51.29, 11.6, 53.9], 19],
  hb: ['Bremen', 'https://geodienste.bremen.de/wms_dop_lb', 'dop10_2025_HB', 'GeoInformation Bremen', [8.48, 53.01, 8.99, 53.61], 20],
  nw: ['Nordrhein-Westfalen', 'https://www.wms.nrw.de/geobasis/wms_nw_dop', 'nw_dop_rgb', 'Geobasis NRW', [5.86, 50.32, 9.46, 52.53], 20],
  rp: ['Rheinland-Pfalz', 'https://geo4.service24.rlp.de/wms/rp_dop20.fcgi', 'rp_dop20', 'LVermGeo Rheinland-Pfalz', [6.11, 48.97, 8.51, 50.94], 19],
  sl: ['Saarland', 'https://geoportal.saarland.de/freewms/dop2023', 'sl_dop20_rgb', 'LVGL Saarland', [6.36, 49.11, 7.41, 49.64], 19],
  sn: ['Sachsen', 'https://geodienste.sachsen.de/wms_geosn_dop-rgb/guest', 'sn_dop_020', 'GeoSN Sachsen', [11.87, 50.17, 15.04, 51.69], 19],
  st: ['Sachsen-Anhalt', 'https://www.geodatenportal.sachsen-anhalt.de/wss/service/ST_LVermGeo_DOP_WMS_OpenData/guest', 'lsa_lvermgeo_dop20_2', 'LVermGeo Sachsen-Anhalt', [10.56, 50.94, 13.19, 53.04], 19],
  sh: ['Schleswig-Holstein', 'https://service.gdi-sh.de/WMS_SH_DOP20col_OpenGBD', 'sh_dop20_rgb', 'LVermGeo Schleswig-Holstein', [7.86, 53.36, 11.31, 55.06], 19],
  th: ['Thüringen', 'https://www.geoproxy.geoportal-th.de/geoproxy/services/DOP', 'th_dop', 'TLBG Thüringen', [9.87, 50.2, 12.65, 51.65], 19],
};

/** Liste für die Oberfläche: { key, name, credit, rect, max } */
export const dopList = () => Object.entries(DOP_STATES).map(([key, [name, , , agency, rect, max]]) => ({ key, name, credit: L(`Luftbild ${name}: © GeoBasis-DE / ${agency}`, `Aerial imagery ${name}: © GeoBasis-DE / ${agency}`), rect, max }));

// 1×1 durchsichtiges PNG für leere oder fehlerhafte Kacheln
const EMPTY = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const R = 20037508.342789244;

/** Eine Kachel (z/x/y im Web-Mercator-Raster) als PNG: { body, type, ok } */
export async function dopTile(key, z, x, y) {
  const s = Object.hasOwn(DOP_STATES, key) ? DOP_STATES[key] : null;
  if (!s || !(z >= 10 && z <= 20) || !(x >= 0 && x < 2 ** z) || !(y >= 0 && y < 2 ** z)) {
    throw Object.assign(new Error(L('ungültige Kachel', 'invalid tile')), { status: 400 });
  }
  const size = (2 * R) / 2 ** z;
  const bbox = [-R + x * size, R - (y + 1) * size, -R + (x + 1) * size, R - y * size].map((v) => v.toFixed(2)).join(',');
  const url = `${s[1]}?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=${encodeURIComponent(s[2])}&STYLES=&CRS=EPSG:3857&BBOX=${bbox}&WIDTH=256&HEIGHT=256&FORMAT=image/png&TRANSPARENT=TRUE`;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    const type = res.headers.get('content-type') ?? '';
    // Fehler kommen als XML – dann eine leere Kachel, damit Cesium nicht ständig neu fragt
    if (!res.ok || !type.startsWith('image/')) return { body: EMPTY, type: 'image/png', ok: false };
    return { body: Buffer.from(await res.arrayBuffer()), type, ok: true };
  } catch {
    return { body: EMPTY, type: 'image/png', ok: false };
  }
}
