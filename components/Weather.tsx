'use client';

// Wetter am Ort der Auswahl (Open-Meteo über /api/weather). Bewegt sich das Objekt, wird erst
// nach 25 km oder zehn Minuten neu abgefragt – sonst liefe bei Flugzeugen jede Sekunde eine Anfrage.
import { useEffect, useRef, useState } from 'react';
import { LOCALE, tr } from '@/lib/i18n';

type Hour = { time: string; temp: number; pop: number | null; precip: number; code: number; wind: number };
type Air = {
  eaqi: number | null; usaqi: number | null; pm25: number | null; pm10: number | null; o3: number | null; no2: number | null;
  dust: number | null; uv: number | null; pollen: Record<string, number> | null;
};
type SeaHour = { time: string; wave: number | null; dir: number | null; period: number | null };
type Sea = {
  wave: number | null; dir: number | null; period: number | null; windWave: number | null;
  swell: number | null; swellDir: number | null; swellPeriod: number | null; sst: number | null;
  at: { lat: number; lon: number };
  hours: SeaHour[];
};
type Wx = {
  air: Air | null;
  /** Seegang (Open-Meteo Marine); fehlt über Land. */
  sea?: Sea | null;
  elevation: number | null;
  utcOffset: number;
  current: {
    time: string; temp: number; feels: number; humidity: number; precip: number; code: number; cloud: number;
    pressure: number; wind: number; windDir: number; gusts: number; visibility: number | null; day: boolean;
  };
  hours: Hour[];
};

// WMO-Wetterschlüssel: Beschreibung und Zeichen (Tag, Nacht)
const WMO: Record<number, [string, string, string?]> = {
  0: [tr('Klar', 'Clear'), '☀', '☾'], 1: [tr('Überwiegend klar', 'Mainly clear'), '☀', '☾'], 2: [tr('Teils bewölkt', 'Partly cloudy'), '⛅', '☁'], 3: [tr('Bedeckt', 'Overcast'), '☁'],
  45: [tr('Nebel', 'Fog'), '≡'], 48: [tr('Nebel mit Reif', 'Freezing fog'), '≡'],
  51: [tr('Leichter Nieselregen', 'Light drizzle'), '☂'], 53: [tr('Nieselregen', 'Drizzle'), '☂'], 55: [tr('Starker Nieselregen', 'Heavy drizzle'), '☂'],
  56: [tr('Gefrierender Niesel', 'Freezing drizzle'), '☂'], 57: [tr('Gefrierender Niesel', 'Freezing drizzle'), '☂'],
  61: [tr('Leichter Regen', 'Light rain'), '☂'], 63: [tr('Regen', 'Rain'), '☂'], 65: [tr('Starker Regen', 'Heavy rain'), '☂'],
  66: [tr('Gefrierender Regen', 'Freezing rain'), '☂'], 67: [tr('Gefrierender Regen', 'Freezing rain'), '☂'],
  71: [tr('Leichter Schneefall', 'Light snow'), '❄'], 73: [tr('Schneefall', 'Snow'), '❄'], 75: [tr('Starker Schneefall', 'Heavy snow'), '❄'], 77: [tr('Schneegriesel', 'Snow grains'), '❄'],
  80: [tr('Leichte Schauer', 'Light showers'), '☂'], 81: [tr('Schauer', 'Showers'), '☂'], 82: [tr('Heftige Schauer', 'Violent showers'), '☂'],
  85: [tr('Schneeschauer', 'Snow showers'), '❄'], 86: [tr('Starke Schneeschauer', 'Heavy snow showers'), '❄'],
  95: [tr('Gewitter', 'Thunderstorm'), 'ϟ'], 96: [tr('Gewitter mit Hagel', 'Thunderstorm with hail'), 'ϟ'], 99: [tr('Schweres Gewitter mit Hagel', 'Severe thunderstorm with hail'), 'ϟ'],
};
const describe = (code: number) => WMO[code]?.[0] ?? '–';
const symbol = (code: number, day = true) => (day ? WMO[code]?.[1] : WMO[code]?.[2] ?? WMO[code]?.[1]) ?? '·';

const DIRS = tr(
  ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'],
  ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'],
);
const compass = (deg: number) => DIRS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
const num = (v: number | null | undefined, digits = 0) => {
  if (v == null || !Number.isFinite(v)) return '–';
  const r = Number(v.toFixed(digits)) || 0; // „-0“ vermeiden
  return r.toLocaleString(LOCALE, { maximumFractionDigits: digits, minimumFractionDigits: digits });
};

// Europäischer Luftqualitätsindex (EAQI) in sechs Stufen
const EAQI: [number, string, string][] = [
  [20, tr('gut', 'good'), '#50f0e6'], [40, tr('ordentlich', 'fair'), '#50ccaa'], [60, tr('mäßig', 'moderate'), '#f0e641'],
  [80, tr('schlecht', 'poor'), '#ff5050'], [100, tr('sehr schlecht', 'very poor'), '#960032'], [Infinity, tr('extrem schlecht', 'extremely poor'), '#7d2181'],
];
// US-Index, falls der europäische fehlt (außerhalb Europas meist vorhanden, aber beide gehen weltweit)
const USAQI: [number, string, string][] = [
  [50, tr('gut', 'good'), '#00e400'], [100, tr('mäßig', 'moderate'), '#ffff00'], [150, tr('ungesund für Empfindliche', 'unhealthy for sensitive groups'), '#ff7e00'],
  [200, tr('ungesund', 'unhealthy'), '#ff0000'], [300, tr('sehr ungesund', 'very unhealthy'), '#8f3f97'], [Infinity, tr('gefährlich', 'hazardous'), '#7e0023'],
];
const POLLEN: Record<string, string> = {
  alder: tr('Erle', 'Alder'), birch: tr('Birke', 'Birch'), grass: tr('Gräser', 'Grass'),
  mugwort: tr('Beifuß', 'Mugwort'), olive: tr('Olive', 'Olive'), ragweed: tr('Ambrosia', 'Ragweed'),
};
const uvText = (uv: number) => (uv < 3 ? tr('niedrig', 'low') : uv < 6 ? tr('mäßig', 'moderate') : uv < 8 ? tr('hoch', 'high') : uv < 11 ? tr('sehr hoch', 'very high') : tr('extrem', 'extreme'));

function AirRows({ air }: { air: Air }) {
  const scale = air.eaqi != null ? EAQI : USAQI;
  const value = air.eaqi ?? air.usaqi;
  const level = value == null ? null : scale.find(([max]) => value <= max)!;
  const pollen = air.pollen ? Object.entries(air.pollen).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]) : [];
  return (
    <>
      <h4>{tr('Luft', 'Air')} <small>{air.eaqi != null ? tr('Europäischer Index', 'European index') : tr('US-Index', 'US index')} · {tr('Modell CAMS', 'CAMS model')}</small></h4>
      <dl className="wx-rows">
        <dt>{tr('Luftqualität', 'Air quality')}</dt>
        <dd>{level ? <><span className="aqi" style={{ background: level[2] }} />{num(value)} · {level[1]}</> : '–'}</dd>
        <dt>{tr('Feinstaub', 'Particulates')}</dt><dd>{tr('PM2,5', 'PM2.5')} {num(air.pm25)} · PM10 {num(air.pm10)} µg/m³</dd>
        <dt>{tr('Ozon · NO₂', 'Ozone · NO₂')}</dt><dd>{num(air.o3)} · {num(air.no2)} µg/m³</dd>
        {air.dust != null && air.dust >= 1 && <><dt>{tr('Saharastaub', 'Saharan dust')}</dt><dd>{num(air.dust)} µg/m³</dd></>}
        {air.uv != null && <><dt>{tr('UV-Index', 'UV index')}</dt><dd>{num(air.uv, 1)} · {uvText(air.uv)}</dd></>}
        {air.pollen && <><dt>Pollen</dt><dd>{pollen.length ? pollen.slice(0, 3).map(([k, v]) => `${POLLEN[k] ?? k} ${num(v)}`).join(' · ') + ' /m³' : tr('keine', 'none')}</dd></>}
      </dl>
    </>
  );
}

// Richtung, aus der der Seegang kommt (wie beim Wind), und ein Pfeil in Laufrichtung der Wellen
const from = (deg: number | null) => (deg == null ? '' : tr(` aus ${compass(deg)}`, ` from ${compass(deg)}`));
const Arrow = ({ deg }: { deg: number | null }) => (deg == null ? <span className="wx-sym">·</span> : (
  <span className="wx-sym" aria-hidden="true" style={{ display: 'inline-block', transform: `rotate(${deg}deg)` }}>↓</span>
));
const wave = (h: number | null, dir: number | null, period: number | null) =>
  h == null ? '–' : `${num(h, 1)} m${from(dir)}${period == null ? '' : ` · ${num(period)} s`}`;

function SeaRows({ sea }: { sea: Sea }) {
  // Dasselbe Raster wie die Wettervorschau: ab der nächsten vollen Stunde alle zwei Stunden
  const hours = sea.hours.filter((_, i) => i % 2 === 1).slice(0, 6);
  return (
    <>
      <h4>{tr('See', 'Sea')} <small>{tr('Wellenmodell', 'Wave model')} · Open-Meteo Marine</small></h4>
      <dl className="wx-rows">
        <dt>{tr('Seegang', 'Sea state')}</dt><dd>{wave(sea.wave, sea.dir, sea.period)}</dd>
        {sea.swell != null && <><dt>{tr('Dünung', 'Swell')}</dt><dd>{wave(sea.swell, sea.swellDir, sea.swellPeriod)}</dd></>}
        {sea.windWave != null && <><dt>{tr('Windsee', 'Wind waves')}</dt><dd>{num(sea.windWave, 1)} m</dd></>}
        {sea.sst != null && <><dt>{tr('Wassertemperatur', 'Water temperature')}</dt><dd>{num(sea.sst, 1)} °C</dd></>}
      </dl>
      {hours.some((h) => h.wave != null) && (
        <ol className="wx-hours">
          {hours.map((h) => (
            <li key={h.time} title={`${tr('Seegang', 'Sea state')} ${wave(h.wave, h.dir, h.period)}`}>
              <small>{h.time.slice(11, 13)} h</small>
              <Arrow deg={h.dir} />
              <b>{num(h.wave, 1)}</b>
              <small className="dim">m</small>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function distance(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const r = Math.PI / 180;
  const x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  const y = (b.lat - a.lat) * r;
  return Math.hypot(x, y) * 6_371_000;
}

export function WeatherBox({ at }: { at: { lat: number; lon: number } }) {
  const [wx, setWx] = useState<Wx | null>(null);
  const [error, setError] = useState<string | null>(null);
  const last = useRef<{ lat: number; lon: number; t: number } | null>(null);
  const seq = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // Auf ein Zehntelgrad gerundet: Der Effekt läuft nicht bei jeder kleinen Bewegung.
  const lat = Math.round(at.lat * 10) / 10, lon = Math.round(at.lon * 10) / 10;
  useEffect(() => {
    const here = { lat: at.lat, lon: at.lon };
    const prev = last.current;
    if (prev && distance(prev, here) < 25_000 && Date.now() - prev.t < 10 * 60_000) return;
    last.current = { ...here, t: Date.now() };
    const id = ++seq.current;
    fetch(`/api/weather?lat=${here.lat.toFixed(3)}&lon=${here.lon.toFixed(3)}`, { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!r.ok) throw new Error(j?.error ?? `HTTP ${r.status}`);
        return j as Wx;
      })
      .then((j) => { if (alive.current && id === seq.current) { setWx(j); setError(null); } })
      .catch((err) => {
        if (!alive.current || id !== seq.current) return;
        setError(err.message);
        last.current = null; // beim nächsten Mal erneut versuchen
      });
    // at.lat/at.lon absichtlich nur über die gerundeten Werte: siehe oben
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lat, lon]);

  if (!wx) {
    return <section className="wx"><h4>{tr('Wetter', 'Weather')}</h4><div className="dim">{error ? tr(`Nicht verfügbar: ${error}`, `Unavailable: ${error}`) : tr('wird geladen …', 'loading …')}</div></section>;
  }
  const c = wx.current;
  const offset = wx.utcOffset / 3600;
  const zone = `UTC${offset >= 0 ? '+' : '−'}${Math.abs(offset)}`;
  // Ab der nächsten vollen Stunde alle zwei Stunden
  const hours = wx.hours.filter((_, i) => i % 2 === 1).slice(0, 6);
  return (
    <section className="wx">
      <h4>{tr('Wetter', 'Weather')} <small>{tr('Ortszeit', 'Local time')} {c.time?.slice(11, 16)} ({zone})</small></h4>
      <div className="wx-now">
        <span className="wx-sym" aria-hidden="true">{symbol(c.code, c.day)}</span>
        <b>{num(c.temp)}°</b>
        <span>{describe(c.code)}<br /><small className="dim">{tr('gefühlt', 'feels like')} {num(c.feels)}°</small></span>
      </div>
      <dl className="wx-rows">
        <dt>Wind</dt><dd>{num(c.wind)} km/h {tr('aus', 'from')} {compass(c.windDir)}, {tr('Böen', 'gusts')} {num(c.gusts)}</dd>
        <dt>{tr('Wolken', 'Clouds')}</dt><dd>{num(c.cloud)} %</dd>
        <dt>{tr('Sicht', 'Visibility')}</dt><dd>{c.visibility == null ? '–' : c.visibility >= 10_000 ? `${num(c.visibility / 1000)} km` : `${num(c.visibility / 1000, 1)} km`}</dd>
        <dt>{tr('Niederschlag', 'Precipitation')}</dt><dd>{num(c.precip, 1)} mm/h</dd>
        <dt>{tr('Feuchte · Druck', 'Humidity · Pressure')}</dt><dd>{num(c.humidity)} % · {num(c.pressure)} hPa</dd>
        {wx.elevation != null && <><dt>{tr('Geländehöhe', 'Elevation')}</dt><dd>{num(wx.elevation)} m</dd></>}
      </dl>
      <ol className="wx-hours">
        {hours.map((h) => (
          <li key={h.time} title={`${describe(h.code)}, ${tr('Wind', 'wind')} ${num(h.wind)} km/h`}>
            <small>{h.time.slice(11, 13)} h</small>
            <span className="wx-sym" aria-hidden="true">{symbol(h.code, Number(h.time.slice(11, 13)) >= 7 && Number(h.time.slice(11, 13)) < 19)}</span>
            <b>{num(h.temp)}°</b>
            <small className="dim">{h.pop == null ? '' : `${h.pop} %`}</small>
          </li>
        ))}
      </ol>
      {wx.sea && <SeaRows sea={wx.sea} />}
      {wx.air && <AirRows air={wx.air} />}
      <div className="wx-src">{tr('Wetter', 'Weather')}: <a href="https://open-meteo.com" target="_blank" rel="noopener noreferrer">Open-Meteo</a> (CC BY 4.0){wx.sea && <>, {tr('See', 'Sea')}: Open-Meteo Marine</>}{wx.air && <>, {tr('Luft', 'Air')}: Copernicus CAMS</>}</div>
    </section>
  );
}
