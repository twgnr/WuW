// Wetter: Punktwetter (Open-Meteo), Zeitstempel der Weltwolkenkarte (EUMETSAT) und
// das Windfeld in 10 m Höhe aus dem Wettermodell GFS des US-Wetterdienstes (NOAA).
import { cached, fetchWithTimeout, mark } from './sources.js';
import { L } from '../i18n-core.js';

// ───────────────────────── Punktwetter (Open-Meteo) ─────────────────────────
// Kostenlos und ohne Schlüssel für nicht-kommerzielle Nutzung, Quellenangabe nötig (CC BY 4.0).

const CURRENT = 'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility,is_day';
const HOURLY = 'temperature_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m';

// Luftqualität aus dem Modell CAMS (Copernicus), ebenfalls über Open-Meteo. Pollen gibt es nur für Europa.
const AIR = 'european_aqi,us_aqi,pm10,pm2_5,ozone,nitrogen_dioxide,dust,uv_index,alder_pollen,birch_pollen,grass_pollen,mugwort_pollen,olive_pollen,ragweed_pollen';

async function airQuality(lat, lon) {
  try {
    const j = await fetchWithTimeout(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=${AIR}&timezone=auto`);
    const c = j.current ?? {};
    const pollen = Object.fromEntries(['alder', 'birch', 'grass', 'mugwort', 'olive', 'ragweed']
      .map((k) => [k, c[`${k}_pollen`]]).filter(([, v]) => v != null));
    return {
      eaqi: c.european_aqi ?? null, usaqi: c.us_aqi ?? null, pm25: c.pm2_5 ?? null, pm10: c.pm10 ?? null,
      o3: c.ozone ?? null, no2: c.nitrogen_dioxide ?? null, dust: c.dust ?? null, uv: c.uv_index ?? null,
      pollen: Object.keys(pollen).length ? pollen : null,
    };
  } catch {
    return null; // Luftqualität ist Beiwerk – ohne sie bleibt das Wetter vollständig
  }
}

// Seegang aus den Wellenmodellen von DWD, ECMWF, Météo-France und NOAA (Open-Meteo Marine).
// Über Land liefert die Schnittstelle nur null – dann gibt es keinen Seegang.
const MARINE_NOW = 'wave_height,wave_direction,wave_period,wind_wave_height,swell_wave_height,swell_wave_direction,swell_wave_period,sea_surface_temperature';
const MARINE_HOURLY = 'wave_height,wave_direction,wave_period';

async function marine(lat, lon) {
  try {
    // Zeiten als Unix-Sekunden: Die Zeitzone der See weicht von der des Landes ab (Etc/GMT statt Europe/Berlin)
    const j = await fetchWithTimeout(`https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}&current=${MARINE_NOW}&hourly=${MARINE_HOURLY}&forecast_hours=14&timeformat=unixtime`);
    mark('om-marine', true);
    const c = j.current ?? {};
    const h = j.hourly ?? {};
    const hours = new Map((h.time ?? []).map((t, i) => [t, { wave: h.wave_height?.[i] ?? null, dir: h.wave_direction?.[i] ?? null, period: h.wave_period?.[i] ?? null }]));
    if (c.wave_height == null && ![...hours.values()].some((x) => x.wave != null)) return null;
    return {
      now: {
        wave: c.wave_height ?? null, dir: c.wave_direction ?? null, period: c.wave_period ?? null, windWave: c.wind_wave_height ?? null,
        swell: c.swell_wave_height ?? null, swellDir: c.swell_wave_direction ?? null, swellPeriod: c.swell_wave_period ?? null,
        sst: c.sea_surface_temperature ?? null,
      },
      at: { lat: j.latitude ?? lat, lon: j.longitude ?? lon },
      hours,
    };
  } catch (err) {
    mark('om-marine', false, err.message);
    return null; // Seegang ist Beiwerk – ohne ihn bleibt das Wetter vollständig
  }
}

export function pointWeather(lat, lon) {
  // Auf etwa 5 km runden: benachbarte Klicks teilen sich den Speicher, das Modell ist ohnehin gröber.
  const qLat = Math.round(lat * 20) / 20, qLon = Math.round(lon * 20) / 20;
  return cached(`wx:${qLat}:${qLon}`, 10 * 60_000, async () => {
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${qLat}&longitude=${qLon}&current=${CURRENT}&hourly=${HOURLY}&forecast_hours=13&timezone=auto`;
      const [j, air, sea] = await Promise.all([fetchWithTimeout(url), airQuality(qLat, qLon), marine(qLat, qLon)]);
      const c = j.current ?? {};
      const h = j.hourly ?? {};
      mark('open-meteo', true);
      // Ortszeit der Stunden → Unix-Sekunden der vollen UTC-Stunde (bei halbstündigen Zonen die vorige)
      const offset = j.utc_offset_seconds ?? 0;
      const seaAt = (t) => {
        const s = Date.parse(`${t}Z`) / 1000 - offset;
        return sea?.hours.get(Math.floor(s / 3600) * 3600) ?? null;
      };
      return {
        air,
        sea: sea && {
          ...sea.now, at: sea.at,
          hours: (h.time ?? []).map((t) => { const x = seaAt(t); return { time: t, wave: x?.wave ?? null, dir: x?.dir ?? null, period: x?.period ?? null }; }),
        },
        lat: qLat, lon: qLon, elevation: j.elevation ?? null, timezone: j.timezone ?? 'UTC', utcOffset: j.utc_offset_seconds ?? 0,
        current: {
          time: c.time, temp: c.temperature_2m, feels: c.apparent_temperature, humidity: c.relative_humidity_2m,
          precip: c.precipitation, code: c.weather_code, cloud: c.cloud_cover, pressure: c.pressure_msl,
          wind: c.wind_speed_10m, windDir: c.wind_direction_10m, gusts: c.wind_gusts_10m, visibility: c.visibility, day: c.is_day === 1,
        },
        // Die nächsten zwölf Stunden ab der laufenden Stunde
        hours: (h.time ?? []).map((t, i) => ({
          time: t, temp: h.temperature_2m?.[i], pop: h.precipitation_probability?.[i], precip: h.precipitation?.[i],
          code: h.weather_code?.[i], wind: h.wind_speed_10m?.[i],
        })),
      };
    } catch (err) {
      mark('open-meteo', false, err.message);
      throw err;
    }
  });
}

// ───────────────────────── Weltwolkenkarte (EUMETSAT) ─────────────────────────
// Infrarotbild aller geostationären Wettersatelliten, alle drei Stunden zusammengesetzt.
// Die Kacheln lädt der Browser direkt; der Server liefert nur den Zeitpunkt des neuesten Bildes,
// damit die Kachel-Adressen eindeutig sind (EUMETSAT erlaubt sieben Tage Browser-Cache).

export const CLOUD_LAYER = 'mumi:worldcloudmap_ir108';

export function clouds() {
  return cached('clouds', 20 * 60_000, async () => {
    try {
      const xml = await fetchWithTimeout('https://view.eumetsat.int/geoserver/mumi/worldcloudmap_ir108/ows?service=WMS&version=1.3.0&request=GetCapabilities', { as: 'text', timeout: 30000 });
      const time = xml.match(/<Dimension[^>]*name="time"[^>]*default="([^"]+)"/)?.[1];
      if (!time || Number.isNaN(Date.parse(time))) throw new Error(L('kein Zeitstempel', 'no timestamp'));
      mark('eumetsat', true, L(`Stand ${time}`, `As of ${time}`));
      return { layer: CLOUD_LAYER, url: 'https://view.eumetsat.int/geoserver/wms', time };
    } catch (err) {
      mark('eumetsat', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── Wind (NOAA GFS, 1°-Gitter) ─────────────────────────
// Der NOMADS-Filter schneidet aus dem Modelllauf nur die beiden Windkomponenten in 10 m Höhe aus
// (etwa 160 kB GRIB2). Gewählt wird die Vorhersagestunde, die der aktuellen Zeit am nächsten liegt.

const H = 3600_000;

function gfsUrl(cycle, fh) {
  const d = new Date(cycle);
  const ymd = d.toISOString().slice(0, 10).replaceAll('-', '');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const fff = String(fh).padStart(3, '0');
  return `https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_1p00.pl?dir=%2Fgfs.${ymd}%2F${hh}%2Fatmos&file=gfs.t${hh}z.pgrb2.1p00.f${fff}&var_UGRD=on&var_VGRD=on&lev_10_m_above_ground=on`;
}

export function wind() {
  return cached('wind', 60 * 60_000, async () => {
    try {
      const now = Date.now();
      const latest = Math.floor(now / (6 * H)) * 6 * H;
      let lastErr = null;
      // Ein Lauf ist erst etwa vier Stunden nach seinem Startzeitpunkt verfügbar: rückwärts probieren.
      for (let k = 0; k < 4; k++) {
        const cycle = latest - k * 6 * H;
        const fh = Math.max(0, Math.round((now - cycle) / (3 * H)) * 3);
        let buf;
        try {
          buf = await fetchWithTimeout(gfsUrl(cycle, fh), { as: 'buffer', timeout: 30000 });
        } catch (err) { lastErr = err; continue; }
        if (buf.toString('latin1', 0, 4) !== 'GRIB') { lastErr = new Error(L('Lauf noch nicht verfügbar', 'model run not yet available')); continue; }
        const fields = decodeGrib2(buf);
        const u = fields.find((f) => f.discipline === 0 && f.category === 2 && f.number === 2);
        const v = fields.find((f) => f.discipline === 0 && f.category === 2 && f.number === 3);
        if (!u || !v) throw new Error(L('Windkomponenten fehlen', 'wind components missing'));
        const pack = (vals) => {
          const out = new Int16Array(vals.length);
          for (let i = 0; i < vals.length; i++) out[i] = Math.max(-32767, Math.min(32767, Math.round(vals[i] * 10)));
          return Buffer.from(out.buffer).toString('base64');
        };
        const run = `${new Date(cycle).toISOString().slice(0, 13)}Z +${fh} h`;
        mark('gfs', true, L(`Lauf ${run}`, `Run ${run}`));
        return {
          run: cycle, valid: cycle + fh * H, scale: 0.1,
          grid: u.grid, // nx, ny, la1, lo1, dx, dy (Grad; dy negativ = von Nord nach Süd)
          u: pack(u.values), v: pack(v.values),
        };
      }
      throw lastErr ?? new Error(L('kein Modelllauf erreichbar', 'no model run reachable'));
    } catch (err) {
      mark('gfs', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// Feld als Int16 in Base64: Wert / scale, fehlende Werte (Land) als -32768.
function packField(vals, scale) {
  const out = new Int16Array(vals.length);
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    out[i] = v == null || !Number.isFinite(v) ? -32768 : Math.max(-32767, Math.min(32767, Math.round(v / scale)));
  }
  return Buffer.from(out.buffer).toString('base64');
}

// ───────────────────────── Meeresströmung (NOAA CoastWatch) ─────────────────────────
// Oberflächenströmung aus Satelliten-Altimetrie und Wind (Blended NRT Currents, täglich, 0,25°).
// ERDDAP liefert jeden vierten Gitterpunkt, also ein 1°-Gitter wie beim Wind.

export function currents() {
  return cached('currents', 6 * 60 * 60_000, async () => {
    try {
      const sub = '%5B(last)%5D%5B(-79.875):4:(79.875)%5D%5B(-179.875):4:(179.875)%5D';
      const j = await fetchWithTimeout(`https://coastwatch.noaa.gov/erddap/griddap/noaacwBLENDEDNRTcurrentsDaily.json?u_current${sub},v_current${sub}`, { timeout: 60000 });
      const rows = j.table?.rows ?? [];
      if (!rows.length) throw new Error(L('leere Antwort', 'empty response'));
      const lats = [...new Set(rows.map((r) => r[1]))].sort((a, b) => a - b);
      const lons = [...new Set(rows.map((r) => r[2]))].sort((a, b) => a - b);
      const nx = lons.length, ny = lats.length;
      const u = new Array(nx * ny).fill(null), v = new Array(nx * ny).fill(null);
      const latIdx = new Map(lats.map((x, k) => [x, k])), lonIdx = new Map(lons.map((x, k) => [x, k]));
      for (const [, la, lo, uu, vv] of rows) {
        const k = latIdx.get(la) * nx + lonIdx.get(lo);
        u[k] = uu; v[k] = vv;
      }
      const valid = Date.parse(rows[0][0]);
      const day = rows[0][0].slice(0, 10);
      mark('currents', true, L(`Stand ${day}`, `As of ${day}`));
      return {
        run: valid, valid, scale: 0.001,
        grid: { nx, ny, la1: lats[0], lo1: lons[0], dx: lons[1] - lons[0], dy: lats[1] - lats[0] },
        u: packField(u, 0.001), v: packField(v, 0.001),
      };
    } catch (err) {
      mark('currents', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── Blitze (EUMETSAT MTG Lightning Imager) ─────────────────────────
// Der Blitzsensor des geostationären Satelliten MTG-I1 sieht Europa, Afrika, den Atlantik und Teile
// Südamerikas (±70°). Die Karte der Blitzflächen kommt alle fünf Minuten neu.

export function lightning() {
  return cached('lightning', 4 * 60_000, async () => {
    try {
      const xml = await fetchWithTimeout('https://view.eumetsat.int/geoserver/mtg_fd/li_afa/ows?service=WMS&version=1.3.0&request=GetCapabilities', { as: 'text', timeout: 20000 });
      const time = xml.match(/<Dimension[^>]*name="time"[^>]*default="([^"]+)"/)?.[1];
      if (!time || Number.isNaN(Date.parse(time))) throw new Error(L('kein Zeitstempel', 'no timestamp'));
      mark('lightning', true, L(`Stand ${time}`, `As of ${time}`));
      return { layer: 'mtg_fd:li_afa', url: 'https://view.eumetsat.int/geoserver/wms', time, bounds: [-70, -70, 70, 70] };
    } catch (err) {
      mark('lightning', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── Satellitenkarten der NASA (GIBS) ─────────────────────────
// Global Imagery Browse Services: fertige Kacheln vieler Messgrößen, ohne Schlüssel. Hier nur die
// Auswahl und das jeweils neueste Datum; die Kacheln lädt der Browser direkt.

export const GIBS = {
  truecolor: { id: 'VIIRS_NOAA20_CorrectedReflectance_TrueColor', name: L('Echtfarben (Vortag)', 'True color (previous day)'), back: 1 },
  night: { id: 'VIIRS_Black_Marble', name: L('Lichter bei Nacht', 'Lights at night'), brightness: 2.2 },
  sst: { id: 'GHRSST_L4_MUR_Sea_Surface_Temperature', name: L('Meerestemperatur', 'Sea surface temperature') },
  sstanom: { id: 'GHRSST_L4_MUR_Sea_Surface_Temperature_Anomalies', name: L('Abweichung Meerestemperatur', 'Sea surface temperature anomaly') },
  snow: { id: 'MODIS_Terra_L3_NDSI_Snow_Cover_Daily', name: L('Schneedecke', 'Snow cover') },
  aerosol: { id: 'MODIS_Combined_Value_Added_AOD', name: L('Rauch, Staub, Dunst', 'Smoke, dust, haze') },
  lst: { id: 'MODIS_Terra_Land_Surface_Temp_Day', name: L('Bodentemperatur (Tag)', 'Land surface temperature (day)') },
};
// Tiefste Kachelstufe je Auflösung (Web-Mercator-Kacheln mit 256 Bildpunkten)
const GIBS_LEVELS = { GoogleMapsCompatible_Level9: 9, GoogleMapsCompatible_Level8: 8, GoogleMapsCompatible_Level7: 7, GoogleMapsCompatible_Level6: 6 };

export function gibs() {
  return cached('gibs', 6 * 60 * 60_000, async () => {
    try {
      const xml = await fetchWithTimeout('https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml', { as: 'text', timeout: 60000 });
      const byId = new Map();
      for (const block of xml.split('<Layer>').slice(1)) {
        const id = block.match(/<ows:Identifier>([^<]+)</)?.[1];
        if (id) byId.set(id, block);
      }
      const out = {};
      for (const [key, conf] of Object.entries(GIBS)) {
        const block = byId.get(conf.id);
        if (!block) continue;
        const tms = block.match(/<TileMatrixSet>([^<]+)</)?.[1];
        const format = block.match(/<Format>([^<]+)</)?.[1] ?? 'image/png';
        let time = block.match(/<Default>([^<]+)</)?.[1] ?? 'default';
        if (conf.back && /^\d{4}-\d\d-\d\d$/.test(time)) time = new Date(Date.parse(time) - conf.back * 86400_000).toISOString().slice(0, 10);
        const ext = format.includes('jpeg') ? 'jpg' : 'png';
        out[key] = {
          name: conf.name, time, maxLevel: GIBS_LEVELS[tms] ?? 6, brightness: conf.brightness ?? 1,
          url: `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${conf.id}/default/${time}/${tms}/{z}/{y}/{x}.${ext}`,
        };
      }
      if (!Object.keys(out).length) throw new Error(L('keine Ebene gefunden', 'no layer found'));
      mark('gibs', true, L(`${Object.keys(out).length} Karten`, `${Object.keys(out).length} maps`));
      return out;
    } catch (err) {
      mark('gibs', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── GRIB2-Decoder ─────────────────────────
// Unterstützt, was der GFS-Filter liefert: reguläres Breiten-/Längengitter (Gittervorlage 3.0)
// und die Packungen einfach (5.0) sowie komplex mit und ohne räumliche Differenzen (5.2/5.3).
// Bitmaps und fehlende Werte werden nicht unterstützt.

const smInt = (raw, bits) => {
  // Vorzeichen-Betrag-Darstellung: oberstes Bit ist das Vorzeichen.
  const half = 2 ** (bits - 1);
  return raw >= half ? -(raw - half) : raw;
};

function bitReader(buf, byteOffset) {
  let pos = byteOffset * 8;
  return {
    read(n) {
      let v = 0;
      while (n > 0) {
        const off = pos & 7;
        const take = Math.min(n, 8 - off);
        const bits = (buf[pos >> 3] >> (8 - off - take)) & ((1 << take) - 1);
        v = v * (1 << take) + bits;
        n -= take;
        pos += take;
      }
      return v;
    },
    align() { pos = Math.ceil(pos / 8) * 8; },
  };
}

export function decodeGrib2(buf) {
  const fields = [];
  let o = 0;
  while (o + 16 <= buf.length && buf.toString('latin1', o, o + 4) === 'GRIB') {
    const discipline = buf[o + 6];
    const total = Number(buf.readBigUInt64BE(o + 8));
    const end = o + total;
    let p = o + 16;
    let grid = null, category = null, number = null, s5 = null, bitmap = 255;
    while (p < end - 4) {
      const len = buf.readUInt32BE(p);
      const sec = buf[p + 4];
      if (sec === 3) {
        if (buf.readUInt16BE(p + 12) !== 0) throw new Error(L('nur Breiten-/Längengitter unterstützt', 'only latitude/longitude grids supported'));
        const nx = buf.readUInt32BE(p + 30), ny = buf.readUInt32BE(p + 34);
        const la1 = smInt(buf.readUInt32BE(p + 46), 32) / 1e6, lo1 = smInt(buf.readUInt32BE(p + 50), 32) / 1e6;
        const di = buf.readUInt32BE(p + 63) / 1e6, dj = buf.readUInt32BE(p + 67) / 1e6;
        const scan = buf[p + 71];
        if (scan & 0x80 || scan & 0x20) throw new Error(L(`Abtastmodus ${scan} nicht unterstützt`, `scan mode ${scan} not supported`));
        grid = { nx, ny, la1, lo1, dx: di, dy: scan & 0x40 ? dj : -dj };
      } else if (sec === 4) {
        category = buf[p + 9];
        number = buf[p + 10];
      } else if (sec === 5) {
        s5 = p;
      } else if (sec === 6) {
        bitmap = buf[p + 5];
      } else if (sec === 7) {
        if (bitmap !== 255) throw new Error(L('Bitmaps nicht unterstützt', 'bitmaps not supported'));
        if (!grid || s5 == null) throw new Error(L('Abschnitt 3 oder 5 fehlt', 'section 3 or 5 missing'));
        fields.push({ discipline, category, number, grid, values: unpack(buf, s5, p + 5, grid.nx * grid.ny) });
      }
      p += len;
    }
    o = end;
  }
  return fields;
}

function unpack(buf, s5, data, npts) {
  const tmpl = buf.readUInt16BE(s5 + 9);
  const R = buf.readFloatBE(s5 + 11);
  const E = smInt(buf.readUInt16BE(s5 + 15), 16);
  const D = smInt(buf.readUInt16BE(s5 + 17), 16);
  const nbits = buf[s5 + 19];
  const bscale = 2 ** E, dscale = 10 ** -D;
  const out = new Float32Array(npts);

  if (tmpl === 0) {
    const br = bitReader(buf, data);
    for (let i = 0; i < npts; i++) out[i] = (R + (nbits ? br.read(nbits) : 0) * bscale) * dscale;
    return out;
  }
  if (tmpl !== 2 && tmpl !== 3) throw new Error(L(`Packung 5.${tmpl} nicht unterstützt`, `packing 5.${tmpl} not supported`));

  if (buf[s5 + 22] !== 0) throw new Error(L('fehlende Werte nicht unterstützt', 'missing values not supported'));
  const ng = buf.readUInt32BE(s5 + 31);
  const refWidth = buf[s5 + 35], widthBits = buf[s5 + 36];
  const refLen = buf.readUInt32BE(s5 + 37), lenInc = buf[s5 + 41], lastLen = buf.readUInt32BE(s5 + 42), lenBits = buf[s5 + 46];
  const order = tmpl === 3 ? buf[s5 + 47] : 0;
  const extra = tmpl === 3 ? buf[s5 + 48] : 0;

  const br = bitReader(buf, data);
  let first = [], minsd = 0;
  if (order > 0) {
    const nb = extra * 8;
    for (let k = 0; k < order; k++) first.push(smInt(br.read(nb), nb));
    minsd = smInt(br.read(nb), nb);
  }
  const refs = new Array(ng), widths = new Array(ng), lens = new Array(ng);
  for (let j = 0; j < ng; j++) refs[j] = nbits ? br.read(nbits) : 0;
  br.align();
  for (let j = 0; j < ng; j++) widths[j] = refWidth + (widthBits ? br.read(widthBits) : 0);
  br.align();
  for (let j = 0; j < ng; j++) lens[j] = refLen + (lenBits ? br.read(lenBits) : 0) * lenInc;
  lens[ng - 1] = lastLen;
  br.align();

  const ints = new Float64Array(npts);
  let n = 0;
  for (let j = 0; j < ng && n < npts; j++) {
    const w = widths[j], ref = refs[j];
    for (let k = 0; k < lens[j] && n < npts; k++) ints[n++] = ref + (w ? br.read(w) : 0);
  }
  if (n !== npts) throw new Error(L(`GRIB: ${n} statt ${npts} Werte`, `GRIB: ${n} instead of ${npts} values`));

  // Räumliche Differenzen erster oder zweiter Ordnung zurückrechnen.
  if (order === 1) {
    ints[0] = first[0];
    for (let i = 1; i < npts; i++) ints[i] += minsd + ints[i - 1];
  } else if (order === 2) {
    ints[0] = first[0];
    ints[1] = first[1];
    for (let i = 2; i < npts; i++) ints[i] += minsd + 2 * ints[i - 1] - ints[i - 2];
  }
  for (let i = 0; i < npts; i++) out[i] = (R + ints[i] * bscale) * dscale;
  return out;
}
