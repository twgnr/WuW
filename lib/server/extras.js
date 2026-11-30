// Zusatzebenen: Webcams, aktive Brände, Regenradar. Alle Quellen sind ohne Schlüssel nutzbar.
import { cached, fetchWithTimeout, mark, shared, UA } from './sources.js';
import { L } from '../i18n-core.js';

// ───────────────────────── Webcams ─────────────────────────
// Offene Verzeichnisse von Verkehrsbehörden und foto-webcam.eu. Die Bilder lädt der Browser direkt bei der Quelle.

async function tflCams() {
  const j = await fetchWithTimeout('https://api.tfl.gov.uk/Place/Type/JamCam', { timeout: 30000 });
  const out = [];
  for (const p of j) {
    const prop = Object.fromEntries((p.additionalProperties ?? []).map((a) => [a.key, a.value]));
    if (prop.available !== 'true' || !prop.imageUrl) continue;
    out.push({
      id: `tfl:${p.id}`, name: p.commonName, place: 'London', src: 'Transport for London',
      lat: p.lat, lon: p.lon, img: prop.imageUrl, video: prop.videoUrl || null, refresh: 120,
    });
  }
  return out;
}

async function caltransCams() {
  const districts = Array.from({ length: 12 }, (_, i) => i + 1);
  const results = await Promise.allSettled(districts.map((d) =>
    fetchWithTimeout(`https://cwwp2.dot.ca.gov/data/d${d}/cctv/cctvStatusD${String(d).padStart(2, '0')}.json`, { timeout: 30000 })));
  const out = [];
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const { cctv: c } of r.value.data ?? []) {
      const img = c?.imageData?.static?.currentImageURL;
      if (!c || c.inService !== 'true' || !img) continue;
      const l = c.location;
      out.push({
        id: `ca:${l.district}-${c.index}`, name: l.locationName, place: [l.nearbyPlace, L('Kalifornien', 'California')].filter(Boolean).join(', '),
        src: 'Caltrans', lat: Number(l.latitude), lon: Number(l.longitude), img, video: null,
        refresh: Math.max(30, Number(c.imageData.static.currentImageUpdateFrequency) * 60 || 120),
      });
    }
  }
  if (!out.length) throw new Error(L('kein Bezirk erreichbar', 'no district reachable'));
  return out;
}

async function finlandCams() {
  const j = await fetchWithTimeout('https://tie.digitraffic.fi/api/weathercam/v1/stations', {
    // Digitraffic verlangt gzip; andere Kodierungen brechen die Verbindung ab.
    timeout: 30000, headers: { 'Digitraffic-User': 'WhatsUpWorld', 'Accept-Encoding': 'gzip' },
  });
  const out = [];
  for (const f of j.features ?? []) {
    const preset = f.properties?.presets?.find((p) => p.inCollection);
    if (!preset || f.properties.collectionStatus !== 'GATHERING') continue;
    out.push({
      id: `fi:${f.id}`, name: String(f.properties.name).replaceAll('_', ' '), place: L('Finnland', 'Finland'), src: 'Fintraffic / Digitraffic',
      lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0],
      img: `https://weathercam.digitraffic.fi/${preset.id}.jpg`, video: null, refresh: 300,
    });
  }
  return out;
}

// Island: Straßen- und Wetterkameras der Straßenbehörde Vegagerðin (offene Daten).
async function icelandCams() {
  const j = await fetchWithTimeout('https://gagnaveita.vegagerdin.is/api/vefmyndavelar2014_1', { timeout: 30000 });
  const out = [];
  for (const c of j) {
    if (!c.Slod) continue;
    const stem = c.Slod.split('/').pop().replace(/\.\w+$/, '');
    out.push({
      id: `is:${stem}`, name: c.Skyring || c.Myndavel, place: [c.Myndavel !== c.Skyring ? c.Myndavel : null, c.Vegheiti, L('Island', 'Iceland')].filter(Boolean).join(', '),
      src: 'Vegagerðin', lat: Number(c.Breidd), lon: Number(c.Lengd), img: c.Slod, video: null, refresh: 300,
    });
  }
  return out;
}

// foto-webcam.eu: hochauflösende Panoramakameras vor allem in Bayern, Österreich und Südtirol.
// Die Bilder gehören den Betreibern; die Infoleiste nennt sie und verlinkt jede Kameraseite.
const COUNTRIES = {
  de: L('Deutschland', 'Germany'), at: L('Österreich', 'Austria'), it: L('Italien', 'Italy'), ch: L('Schweiz', 'Switzerland'),
  li: 'Liechtenstein', cz: L('Tschechien', 'Czechia'), us: 'USA',
};
const DIRS = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
const DIRS_EN = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

async function fotoWebcams() {
  const j = await fetchWithTimeout('https://www.foto-webcam.eu/webcam/include/metadata.php', { timeout: 30000 });
  const out = [];
  for (const c of j.cams ?? []) {
    if (c.offline || c.hidden || !c.imgurl) continue;
    const [name, ...rest] = String(c.title || c.name).split(' - ');
    // Eigene Kameras gibt es auch in 720 px Breite; Partnerseiten nur sicher in 400 px.
    const img = /^https:\/\/www\.foto-webcam\.eu\//.test(c.imgurl) ? c.imgurl.replace('/current/400.jpg', '/current/720.jpg') : c.imgurl;
    const rows = [];
    if (Number.isFinite(c.elevation)) rows.push([L('Höhe', 'Elevation'), L(`${c.elevation.toLocaleString('de-DE')} m`, `${c.elevation.toLocaleString('en-GB')} m`)]);
    if (Number.isFinite(c.direction)) {
      const d = Math.round(c.direction / 45) % 8;
      rows.push([L('Blickrichtung', 'View direction'), L(`${DIRS[d]} (${c.direction}°)`, `${DIRS_EN[d]} (${c.direction}°)`)]);
    }
    out.push({
      id: `fw:${c.id}`, name: name.trim(), place: [...rest.map((s) => s.trim()), COUNTRIES[c.country]].filter(Boolean).join(', '),
      src: c.partner ? L('foto-webcam.eu (Partnerkamera)', 'foto-webcam.eu (partner camera)') : 'foto-webcam.eu', lat: c.latitude, lon: c.longitude,
      img, video: null, refresh: c.captureInterval || 600, rows,
      // für die 3D-Bildtafel: Standorthöhe und Blickrichtung
      elev: Number.isFinite(c.elevation) ? c.elevation : null, dir: Number.isFinite(c.direction) ? c.direction : null,
      link: /^https:\/\//.test(c.link ?? '') ? c.link : 'https://www.foto-webcam.eu/',
      credit: L(`Bild: ${c.partner ? 'Partnerkamera über ' : ''}foto-webcam.eu – Klick öffnet die Kameraseite`,
        `Image: ${c.partner ? 'partner camera via ' : ''}foto-webcam.eu – click opens the camera page`),
    });
  }
  return out;
}

// Schweden (optional, TRAFIKVERKET_API_KEY, kostenlos bei data.trafikverket.se): Straßenkameras.
async function swedenCams() {
  const key = process.env.TRAFIKVERKET_API_KEY.replace(/[^\w-]/g, '');
  const body = `<REQUEST><LOGIN authenticationkey="${key}"/><QUERY objecttype="Camera" schemaversion="1"></QUERY></REQUEST>`;
  const res = await fetch('https://api.trafikinfo.trafikverket.se/v2/data.json', {
    method: 'POST', body, headers: { 'Content-Type': 'text/xml', 'User-Agent': 'WhatsUpWorld/0.1 (lokale Lagebild-App)' },
    signal: AbortSignal.timeout(30000),
  });
  const j = await res.json();
  const result = j?.RESPONSE?.RESULT?.[0] ?? {};
  if (result.ERROR) throw new Error(result.ERROR.MESSAGE ?? L('Fehler bei Trafikverket', 'Trafikverket error'));
  const out = [];
  for (const c of result.Camera ?? []) {
    if (c.Active === false || c.Deleted || !c.PhotoUrl) continue;
    const m = /POINT\s*\(\s*([-\d.]+)\s+([-\d.]+)/.exec(c.Geometry?.WGS84 ?? '');
    if (!m) continue;
    const photo = String(c.PhotoUrl).replace(/^http:/, 'https:');
    out.push({
      id: `se:${c.Id}`, name: c.Name ?? c.Location ?? L('Kamera', 'Camera'), place: [c.Location !== c.Name ? c.Location : null, L('Schweden', 'Sweden')].filter(Boolean).join(', '),
      src: 'Trafikverket', lat: Number(m[2]), lon: Number(m[1]),
      img: c.HasFullSizePhoto ? `${photo}${photo.includes('?') ? '&' : '?'}type=fullsize` : photo, video: null, refresh: 300,
    });
  }
  return out;
}

export function webcams() {
  return cached('webcams', 60 * 60_000, async () => {
    const sources = [['tfl', tflCams], ['caltrans', caltransCams], ['digitraffic', finlandCams], ['vegagerdin', icelandCams], ['fotowebcam', fotoWebcams]];
    if (process.env.TRAFIKVERKET_API_KEY) sources.push(['trafikverket', swedenCams]);
    const results = await Promise.allSettled(sources.map(([, load]) => load()));
    const out = [];
    results.forEach((r, i) => {
      const name = `cam/${sources[i][0]}`;
      if (r.status === 'fulfilled') {
        const ok = r.value.filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lon) && /^https:\/\//.test(c.img));
        mark(name, true, L(`${ok.length} Kameras`, `${ok.length} cameras`));
        out.push(...ok);
      } else mark(name, false, r.reason?.message);
    });
    if (!out.length) throw new Error(L('Keine Webcam-Quelle erreichbar', 'No webcam source reachable'));
    return out;
  }, { swr: true });
}

// Aktuelles Bild einer bekannten Kamera über den eigenen Server – für die 3D-Bildtafel: WebGL darf
// Bilder fremder Seiten ohne CORS-Freigabe nicht als Textur verwenden. Nur Kameras aus den eigenen
// Listen (kein offener Weiterleitungsdienst), nur Bilder, höchstens 8 MB, je Kamera 30 s gespeichert.
const MAX_IMAGE = 8 * 1024 * 1024;
export async function webcamImage(id) {
  if (!/^[\w:.-]{1,120}$/.test(id)) throw Object.assign(new Error(L('Kennung ungültig', 'Invalid identifier')), { status: 400 });
  let cam = (await webcams()).data.find((c) => c.id === id);
  if (!cam && id.startsWith('windy:')) {
    for (const [k, v] of shared.cache) {
      if (k.startsWith('windy:') && Array.isArray(v.data)) cam = v.data.find((c) => c.id === id);
      if (cam) break;
    }
  }
  if (!cam) throw Object.assign(new Error(L('Kamera unbekannt', 'Unknown camera')), { status: 404 });
  return cached(`camimg:${id}`, 30_000, async () => {
    const res = await fetch(cam.img, { headers: { 'User-Agent': UA, Accept: 'image/*' }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw Object.assign(new Error(L(`Kamerabild: HTTP ${res.status}`, `Camera image: HTTP ${res.status}`)), { status: 502 });
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim();
    if (!/^image\/(jpeg|png|webp|gif)$/.test(type)) throw Object.assign(new Error(L('Kamera liefert kein Bild', 'Camera returned no image')), { status: 502 });
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > MAX_IMAGE) throw Object.assign(new Error(L('Kamerabild zu groß', 'Camera image too large')), { status: 502 });
    return { type, body };
  }, { keep: 60_000 });
}

// Windy (optional, WINDY_API_KEY): Kameras weltweit, abgefragt im Umkreis eines Punktes.
// Die Bildadressen laufen im kostenlosen Tarif nach etwa zehn Minuten ab – deshalb kurzer Speicher.
export const windyEnabled = () => Boolean(process.env.WINDY_API_KEY);

export function webcamsNear(lat, lon) {
  if (!windyEnabled()) throw Object.assign(new Error(L('WINDY_API_KEY fehlt', 'WINDY_API_KEY missing')), { status: 400 });
  const qLat = Math.round(lat * 2) / 2, qLon = Math.round(lon * 2) / 2;
  return cached(`windy:${qLat}:${qLon}`, 8 * 60_000, async () => {
    try {
      const url = `https://api.windy.com/webcams/api/v3/webcams?nearby=${qLat},${qLon},120&limit=50&include=location,images,urls`;
      const j = await fetchWithTimeout(url, { headers: { 'x-windy-api-key': process.env.WINDY_API_KEY } });
      const out = [];
      for (const c of j.webcams ?? []) {
        const img = c.images?.current?.preview ?? c.images?.current?.thumbnail ?? c.images?.daylight?.preview;
        const loc = c.location ?? {};
        if ((c.status && c.status !== 'active') || !img || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) continue;
        out.push({
          id: `windy:${c.webcamId ?? c.id}`, name: c.title, place: [loc.city, loc.country].filter(Boolean).join(', '),
          src: 'windy.com', lat: loc.latitude, lon: loc.longitude, img, video: null, refresh: 0,
          link: /^https:\/\//.test(c.urls?.detail ?? '') ? c.urls.detail : 'https://www.windy.com/webcams',
        });
      }
      mark('cam/windy', true, L(`${out.length} Kameras im Umkreis`, `${out.length} cameras nearby`));
      return out;
    } catch (err) {
      mark('cam/windy', false, err.message);
      throw err;
    }
  });
}

// ───────────────────────── Aktive Brände (NASA FIRMS, MODIS, 24 h) ─────────────────────────

export function fires() {
  return cached('fires', 30 * 60_000, async () => {
    try {
      const text = await fetchWithTimeout('https://firms.modaps.eosdis.nasa.gov/data/active_fire/modis-c6.1/csv/MODIS_C6_1_Global_24h.csv', { as: 'text', timeout: 45000 });
      const lines = text.trim().split(/\r?\n/);
      const head = lines.shift().split(',');
      const col = (n) => head.indexOf(n);
      const [iLat, iLon, iDate, iTime, iSat, iConf, iFrp, iDn] = ['latitude', 'longitude', 'acq_date', 'acq_time', 'satellite', 'confidence', 'frp', 'daynight'].map(col);
      if (iLat < 0 || iLon < 0) throw new Error(L('unerwartetes Format', 'unexpected format'));
      const list = [];
      for (const line of lines) {
        const c = line.split(',');
        const conf = Number(c[iConf]);
        if (conf < 40) continue; // unsichere Treffer weglassen
        const lat = Number(c[iLat]), lon = Number(c[iLon]);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        // Kompakt als Feld: Breite, Länge, Strahlungsleistung MW, Sicherheit %, Zeit (UTC), Satellit, Tag/Nacht
        list.push([lat, lon, Number(c[iFrp]) || 0, conf, `${c[iDate]}T${c[iTime].slice(0, 2)}:${c[iTime].slice(2)}Z`, c[iSat], c[iDn]]);
      }
      mark('firms', true, L(`${list.length} Brandherde (24 h)`, `${list.length} fire hotspots (24 h)`));
      return list;
    } catch (err) {
      mark('firms', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── Regenradar (RainViewer) ─────────────────────────

export function radar() {
  return cached('radar', 5 * 60_000, async () => {
    try {
      const j = await fetchWithTimeout('https://api.rainviewer.com/public/weather-maps.json');
      const frame = j.radar?.past?.at(-1);
      if (!frame || !/^https:\/\//.test(j.host)) throw new Error(L('kein Radarbild', 'no radar image'));
      mark('rainviewer', true);
      // Alle Bilder der letzten zwei Stunden – das letzte ist das aktuelle.
      const frames = j.radar.past.map((f) => ({ url: `${j.host}${f.path}/512/{z}/{x}/{y}/2/1_1.png`, time: f.time * 1000 }));
      return { frames };
    } catch (err) {
      mark('rainviewer', false, err.message);
      throw err;
    }
  });
}

// ───────────────────────── Raketenstarts (Launch Library 2) ─────────────────────────
// Ohne Schlüssel sind 15 Abrufe pro Stunde erlaubt – ein Abruf alle 30 Minuten reicht.

export function launches() {
  return cached('launches', 30 * 60_000, async () => {
    try {
      const j = await fetchWithTimeout('https://ll.thespacedevs.com/2.2.0/launch/upcoming/?limit=40&hide_recent_previous=true', { timeout: 30000 });
      const list = [];
      for (const l of j.results ?? []) {
        const lat = Number(l.pad?.latitude), lon = Number(l.pad?.longitude);
        if (!l.net || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        list.push({
          id: l.id, name: l.name, net: l.net,
          status: l.status?.name ?? L('unbekannt', 'unknown'), go: l.status?.abbrev === 'Go',
          rocket: l.rocket?.configuration?.name ?? L('Rakete', 'Rocket'), provider: l.launch_service_provider?.name ?? null,
          mission: l.mission?.type && l.mission.type !== 'Unknown' ? l.mission.type : null,
          orbit: l.mission?.orbit?.name && l.mission.orbit.name !== 'Unknown' ? l.mission.orbit.name : null,
          pad: l.pad.name, location: l.pad.location?.name ?? '', lat, lon,
          image: typeof l.image === 'string' && /^https:\/\//.test(l.image) ? l.image : null,
          live: Boolean(l.webcast_live),
        });
      }
      list.sort((a, b) => Date.parse(a.net) - Date.parse(b.net));
      mark('launches', true, L(`${list.length} Starts`, `${list.length} launches`));
      return list;
    } catch (err) {
      mark('launches', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── Polarlicht (NOAA SWPC, OVATION) ─────────────────────────

export function aurora() {
  return cached('aurora', 10 * 60_000, async () => {
    try {
      const j = await fetchWithTimeout('https://services.swpc.noaa.gov/json/ovation_aurora_latest.json', { timeout: 30000 });
      // Nur Felder mit nennenswerter Wahrscheinlichkeit, flach als Länge, Breite, Prozent.
      const cells = [];
      for (const [lon, lat, v] of j.coordinates ?? []) if (v >= 4) cells.push(lon > 180 ? lon - 360 : lon, lat, v);
      mark('aurora', true, L(`${cells.length / 3} Felder`, `${cells.length / 3} cells`));
      return { observed: j['Observation Time'], forecast: j['Forecast Time'], cells };
    } catch (err) {
      mark('aurora', false, err.message);
      throw err;
    }
  });
}
