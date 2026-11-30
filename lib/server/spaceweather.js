// Weltraumwetter, ohne Schlüssel:
// - NOAA SWPC: Röntgenfluss und Flares (GOES), Kp-Index und Vorhersage, NOAA-Skalen (R, S, G),
//   aktive Regionen auf der Sonne, Kurzwellen-Dämpfung (D-RAP) als Gitter über der Erde.
// - NASA DONKI: koronale Massenauswürfe (CMEs) mit Richtung, Öffnungswinkel und Geschwindigkeit, dazu die
//   WSA-Enlil-Vorhersagen, wann ein Auswurf die Erde oder eine Raumsonde trifft. DONKI läuft über
//   api.nasa.gov; ohne eigenen Schlüssel (NASA_API_KEY) mit dem öffentlichen DEMO_KEY, der im
//   Stundentakt reicht.
// - NASA SDO: aktuelle Sonnenbilder. Der Server reicht sie durch, weil SDO keine CORS-Kopfzeilen setzt
//   und WebGL fremde Bilder sonst nicht als Textur annimmt.
import { cached, fetchWithTimeout, mark } from './sources.js';
import { L } from '../i18n-core.js';

const SWPC = 'https://services.swpc.noaa.gov';
const DAY = 86400_000;
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const utc = (s) => (s ? Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`) : null);

// Röntgenfluss (W/m², 0,1–0,8 nm) → Flare-Klasse wie „M2.4“
export function xrayClass(flux) {
  if (!(flux > 0)) return null;
  const classes = [['X', 1e-4], ['M', 1e-5], ['C', 1e-6], ['B', 1e-7], ['A', 1e-8]];
  for (const [c, f] of classes) if (flux >= f) return `${c}${(flux / f).toFixed(1)}`;
  return `A${(flux / 1e-8).toFixed(1)}`;
}

function swpcSummary() {
  return cached('swx:swpc', 5 * 60_000, async () => {
    const [xr, flares, kp1, kpf, scales, regions] = await Promise.allSettled([
      fetchWithTimeout(`${SWPC}/json/goes/primary/xrays-6-hour.json`, { timeout: 20000 }),
      fetchWithTimeout(`${SWPC}/json/goes/primary/xray-flares-7-day.json`, { timeout: 20000 }),
      fetchWithTimeout(`${SWPC}/json/planetary_k_index_1m.json`, { timeout: 20000 }),
      fetchWithTimeout(`${SWPC}/products/noaa-planetary-k-index-forecast.json`, { timeout: 20000 }),
      fetchWithTimeout(`${SWPC}/products/noaa-scales.json`, { timeout: 20000 }),
      fetchWithTimeout(`${SWPC}/json/solar_regions.json`, { timeout: 30000 }),
    ]);
    const ok = (r) => (r.status === 'fulfilled' ? r.value : null);
    if (![xr, kp1, scales].some((r) => r.status === 'fulfilled')) throw xr.reason ?? new Error(L('SWPC nicht erreichbar', 'SWPC unreachable'));

    // Röntgen: nur das lange Band (0,1–0,8 nm) bestimmt die Flare-Klasse
    const long = (ok(xr) ?? []).filter((r) => r.energy === '0.1-0.8nm' && r.flux > 0);
    const lastX = long.at(-1);
    const xray = lastX ? {
      t: utc(lastX.time_tag), flux: lastX.flux, cls: xrayClass(lastX.flux),
      max6h: xrayClass(Math.max(...long.map((r) => r.flux))),
      series: long.filter((_, i) => i % 5 === 0).map((r) => [utc(r.time_tag), r.flux]),
    } : null;

    const flareList = (ok(flares) ?? []).filter((f) => f.max_class).map((f) => ({
      begin: utc(f.begin_time), max: utc(f.max_time), end: utc(f.end_time), cls: f.max_class, flux: f.max_xrlong ?? null,
    })).sort((a, b) => (b.max ?? 0) - (a.max ?? 0));

    const kpNow = ok(kp1)?.at(-1);
    const kpSeries = (ok(kpf) ?? []).map((r) => ({ t: utc(r.time_tag), kp: r.kp, observed: r.observed, g: r.noaa_scale }));
    const now = Date.now();
    const kpFuture = kpSeries.filter((r) => r.t > now - 3 * 3600_000 && r.observed !== 'observed');
    const kp = {
      now: kpNow?.estimated_kp ?? null, t: utc(kpNow?.time_tag),
      maxForecast: kpFuture.length ? Math.max(...kpFuture.map((r) => r.kp)) : null,
      maxForecastAt: kpFuture.length ? kpFuture.reduce((a, b) => (b.kp > a.kp ? b : a)).t : null,
      series: kpSeries.filter((r) => r.t > now - 2 * DAY),
    };

    const sc = ok(scales) ?? {};
    const scale = (k) => ({
      R: Number(sc[k]?.R?.Scale) || 0, S: Number(sc[k]?.S?.Scale) || 0, G: Number(sc[k]?.G?.Scale) || 0,
      Rtext: sc[k]?.R?.Text ?? null, Stext: sc[k]?.S?.Text ?? null, Gtext: sc[k]?.G?.Text ?? null,
      // Vorhersage: Wahrscheinlichkeiten in %
      Rminor: Number(sc[k]?.R?.MinorProb) || null, Rmajor: Number(sc[k]?.R?.MajorProb) || null, Sprob: Number(sc[k]?.S?.Prob) || null,
    });
    // "0" = jetzt, "-1" = letzte 24 h (höchster Wert), "1"–"3" = die nächsten Tage
    const noaa = { now: scale('0'), last24: scale('-1'), days: ['1', '2', '3'].map((k) => ({ date: sc[k]?.DateStamp ?? null, ...scale(k) })) };

    // Aktive Regionen: nur die jüngste Beobachtung je Region
    const regs = ok(regions) ?? [];
    const latestDay = regs.reduce((m, r) => (r.observed_date > m ? r.observed_date : m), '');
    // SWPC zählt die Länge nach Osten positiv („S06W62“ hat longitude −62); einheitlich wie DONKI und
    // die Stonyhurst-Koordinaten: Westen positiv, 0 = Mitte der Sonnenscheibe von der Erde aus.
    const regionList = regs.filter((r) => r.observed_date === latestDay && r.region && r.latitude != null && r.longitude != null).map((r) => ({
      id: r.region, lat: r.latitude, lon: -r.longitude, loc: r.location, area: r.area, spots: r.number_spots,
      cls: r.spot_class, mag: r.mag_class, c: r.c_xray_events ?? 0, m: r.m_xray_events ?? 0, x: r.x_xray_events ?? 0,
      protons: r.proton_events ?? 0,
    }));

    mark('swpc', true, L(`Kp ${kp.now ?? '–'}, Röntgen ${xray?.cls ?? '–'}, ${regionList.length} aktive Regionen`, `Kp ${kp.now ?? '–'}, X-ray ${xray?.cls ?? '–'}, ${regionList.length} active regions`));
    return { xray, flares: flareList.slice(0, 30), kp, noaa, regions: { date: latestDay, list: regionList } };
  }, { swr: true });
}

// ───────────────────────── CMEs (NASA DONKI) ─────────────────────────

function donki(path) {
  const key = process.env.NASA_API_KEY || 'DEMO_KEY';
  return fetchWithTimeout(`https://api.nasa.gov/DONKI/${path}&api_key=${encodeURIComponent(key)}`, { timeout: 40000 });
}

function cmes() {
  // DEMO_KEY erlaubt 30 Abrufe pro Stunde und Rechner – stündlich zwei genügen.
  return cached('swx:cme', 60 * 60_000, async () => {
    try {
      const from = isoDay(Date.now() - 10 * DAY);
      const [an, en] = await Promise.all([
        donki(`CMEAnalysis?startDate=${from}&mostAccurateOnly=true&speed=300&halfAngle=0`),
        donki(`WSAEnlilSimulations?startDate=${from}`).catch(() => []),
      ]);
      // Vorhersagen je CME: Treffer auf Erde und Sonden aus der jüngsten Enlil-Rechnung
      const impacts = new Map();
      for (const sim of [...(Array.isArray(en) ? en : [])].sort((a, b) => String(a.modelCompletionTime).localeCompare(String(b.modelCompletionTime)))) {
        const ids = (sim.cmeInputs ?? []).map((c) => c.cmeid ?? c.associatedCMEID).filter(Boolean);
        const hits = (sim.impactList ?? []).map((h) => ({ where: h.location, at: utc(h.arrivalTime), glancing: Boolean(h.isGlancingBlow) }));
        if (sim.estimatedShockArrivalTime && !hits.some((h) => h.where === 'Earth')) {
          hits.push({ where: 'Earth', at: utc(sim.estimatedShockArrivalTime), glancing: Boolean(sim.isEarthGB) });
        }
        const kp = Math.max(...[sim.kp_18, sim.kp_90, sim.kp_135, sim.kp_180].map(Number).filter(Number.isFinite), -1);
        for (const id of ids) impacts.set(id, { hits, kp: kp >= 0 ? kp : null, model: sim.simulationID });
      }
      const list = (Array.isArray(an) ? an : []).filter((c) => c.time21_5 && c.speed > 0 && c.latitude != null && c.longitude != null).map((c) => {
        const id = c.associatedCMEID ?? c.time21_5;
        const imp = impacts.get(id);
        return {
          id, start: utc(c.associatedCMEstartTime), t21: utc(c.time21_5), lat: c.latitude, lon: c.longitude,
          half: c.halfAngle ?? 30, speed: c.speed, type: c.type ?? null, link: c.associatedCMELink ?? null,
          note: String(c.note ?? '').slice(0, 400), hits: imp?.hits ?? [], kp: imp?.kp ?? null,
        };
      });
      // Doppelte (mehrere Analysen derselben CME) – die jüngste Analyse behalten
      const byId = new Map(list.map((c) => [c.id, c]));
      const out = [...byId.values()].sort((a, b) => b.t21 - a.t21);
      mark('donki', true, `${out.length} CMEs`);
      return out;
    } catch (err) {
      mark('donki', false, err.message);
      throw err;
    }
  }, { swr: true });
}

export async function spaceWeather() {
  const [s, c] = await Promise.allSettled([swpcSummary(), cmes()]);
  if (s.status === 'rejected') throw s.reason;
  const age = s.value.age;
  return {
    data: { ...s.value.data, cmes: c.status === 'fulfilled' ? c.value.data : [], cmeError: c.status === 'rejected' ? c.reason.message : null },
    age, stale: s.value.stale,
  };
}

// ───────────────────────── D-RAP (Kurzwellen-Dämpfung) ─────────────────────────
// Gitter 2° (Breite 89 … −89) × 4° (Länge −178 … 178): höchste betroffene Frequenz in MHz.
// 0 = ungestört. Nach starken Flares auf der Tagseite, bei Protonenereignissen an den Polen.
export function drap() {
  return cached('swx:drap', 5 * 60_000, async () => {
    try {
      const txt = await fetchWithTimeout(`${SWPC}/text/drap_global_frequencies.txt`, { as: 'text', timeout: 20000 });
      const lines = txt.split('\n');
      const valid = txt.match(/Product Valid At\s*:\s*([0-9-]+ [0-9:]+) UTC/)?.[1];
      const msg = (k) => txt.match(new RegExp(`${k}\\s*:\\s*(.*)`))?.[1]?.trim() || null;
      const head = lines.find((l) => /^\s+-178\s/.test(l));
      const lons = head ? head.trim().split(/\s+/).map(Number) : [];
      const lats = [];
      const rows = [];
      for (const l of lines) {
        const m = l.match(/^\s*(-?\d+)\s*\|(.*)$/);
        if (!m) continue;
        lats.push(Number(m[1]));
        rows.push(m[2].trim().split(/\s+/).map(Number));
      }
      let max = 0;
      for (const r of rows) for (const v of r) if (v > max) max = v;
      mark('drap', true, max ? L(`bis ${max} MHz gedämpft`, `absorbed up to ${max} MHz`) : L('ungestört', 'undisturbed'));
      return {
        t: valid ? Date.parse(`${valid.replace(' ', 'T')}:00Z`) : null, lats, lons, rows, max,
        xray: msg('X-RAY Message'), proton: msg('Proton Message'), recovery: msg('Estimated Recovery Time'),
      };
    } catch (err) {
      mark('drap', false, err.message);
      throw err;
    }
  });
}

// ───────────────────────── Sonnenbilder (SDO) ─────────────────────────
// Kanal → Datei und Anteil des Sonnenradius an der halben Bildbreite (aus den Bildern gemessen).
export const SDO_CHANNELS = {
  HMIIC: { file: 'latest_1024_HMIIC.jpg', r: 0.94, name: L('Sichtbares Licht (Sonnenflecken)', 'Visible light (sunspots)') },
  '0193': { file: 'latest_1024_0193.jpg', r: 0.794, name: L('UV 19,3 nm (Korona, aktive Regionen)', 'UV 19.3 nm (corona, active regions)') },
  '0304': { file: 'latest_1024_0304.jpg', r: 0.794, name: L('UV 30,4 nm (Chromosphäre, Protuberanzen)', 'UV 30.4 nm (chromosphere, prominences)') },
  '0171': { file: 'latest_1024_0171.jpg', r: 0.794, name: L('UV 17,1 nm (Magnetfeldbögen)', 'UV 17.1 nm (coronal loops)') },
};

export function sdoImage(ch) {
  const c = SDO_CHANNELS[ch];
  if (!c) throw Object.assign(new Error(L('unbekannter Kanal', 'unknown channel')), { status: 400 });
  // SDO erneuert die „latest“-Bilder etwa alle 15 Minuten
  return cached(`sdo:${ch}`, 15 * 60_000, async () => {
    try {
      const buf = await fetchWithTimeout(`https://sdo.gsfc.nasa.gov/assets/img/latest/${c.file}`, { as: 'buffer', timeout: 30000 });
      mark('sdo', true);
      return buf;
    } catch (err) {
      mark('sdo', false, err.message);
      throw err;
    }
  }, { swr: true });
}
