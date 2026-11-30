'use client';

import { memo, useEffect, useRef, type MutableRefObject } from 'react';
import type { CockpitFrame, HudSnapshot, SourceHealth } from './types';
import { useHud } from './useHud';
import { LOCALE, tr } from '@/lib/i18n';

const PX_PER_DEG = 3;
const COMPASS_NAMES: Record<number, string> = { 0: 'N', 45: tr('NO', 'NE'), 90: tr('O', 'E'), 135: tr('SO', 'SE'), 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
const SOURCE_NAMES: Record<string, string> = {
  'adsb.fi': 'ADSB.FI', 'adsb.fi/mil': 'MIL.FI', 'adsb.lol': 'ADSB.LOL', 'adsb.lol/mil': 'MIL.LOL',
  opensky: 'OSKY', celestrak: 'TLE', usgs: 'USGS', eonet: 'EONET', aisstream: 'AIS', nominatim: 'GEO',
  firms: 'FIRMS', rainviewer: 'RADAR', 'cam/tfl': 'CAM.UK', 'cam/caltrans': 'CAM.US', 'cam/digitraffic': 'CAM.FI', deepstate: 'FRONT', gdelt: 'GDELT', factbook: 'FACTBOOK', comtrade: 'COMTRADE', acled: 'ACLED', 'cam/vegagerdin': 'CAM.IS', 'cam/fotowebcam': 'CAM.ALP', 'cam/trafikverket': 'CAM.SE', 'cam/windy': 'CAM.WINDY',
  'opensky/welt': tr('OSKY.WELT', 'OSKY.WORLD'), launches: tr('STARTS', 'LAUNCH'), aurora: 'AURORA',
  'open-meteo': tr('WETTER', 'WEATHER'), eumetsat: tr('WOLKEN', 'CLOUDS'), gfs: 'WIND',
  adsbdb: tr('ROUTEN', 'ROUTES'), metar: 'METAR', gdacs: tr('STÜRME', 'STORMS'), gvp: tr('VULKANE', 'VOLCANO'), tsunami: 'TSUNAMI', lightning: tr('BLITZE', 'LIGHTNING'),
  currents: tr('STRÖMUNG', 'CURRENTS'), gibs: 'NASA', history: tr('AUFZ', 'REC'),
  airalerts: tr('LUFTALARM', 'AIRALERT'), 'firms/front': 'FIRMS.FRONT', worldbank: tr('WELTBANK', 'WORLDBANK'), wikidata: 'WIKIDATA', naturalearth: tr('GRENZEN', 'BORDERS'),
  dwd: 'DWD', nina: 'NINA', sbdb: 'JPL.SBDB', horizons: 'HORIZONS', swpc: 'SWPC', donki: 'CME', drap: 'D-RAP', sdo: 'SDO', portwatch: 'PORTWATCH', telegeography: tr('SEEKABEL', 'CABLES'), 'energy-charts': tr('STROM', 'POWER'), opensanctions: tr('SANKTIONEN', 'SANCTIONS'),
  emsc: 'EMSC', 'om-marine': tr('SEE', 'MARINE'), 'digitraffic-rail': tr('ZUG', 'TRAIN'), 'digitraffic-ais': 'AIS-FI',
  cneos: 'CNEOS', cad: 'JPL-CAD', autobahn: tr('AUTOBAHN', 'MOTORWAY'), eaws: tr('LAWINEN', 'AVALANCHE'), 'eaws-regions': 'EAWS-GEO',
  socrates: 'SOCRATES', spacetrack: 'SPACETRACK', 'celestrak-decay': tr('ZERFALL', 'DECAY'), sigmet: 'SIGMET', 'nga-msi': 'NAVWARN', 'nga-asam': 'ASAM',
  'bfs-odl': 'ODL', eurdep: 'EURDEP', pegelonline: tr('PEGEL', 'GAUGE'), 'energy-charts-price': tr('STROMPREIS', 'POWERPRICE'), agsi: tr('GASSPEICHER', 'GASSTORAGE'), ioda: 'IODA', cfradar: 'CF-RADAR',
  'news/tagesschau': 'TS', 'news/dw': 'DW', 'news/spiegel': 'SPIEGEL', 'news/bbc': 'BBC', 'news/aljazeera': 'AJ',
  'news/france24': 'F24', 'news/npr': 'NPR', 'news/guardian': 'GUARDIAN', geonames: tr('ORTE', 'PLACES'),
};
const pad3 = (n: number) => String(Math.round(((n % 360) + 360) % 360)).padStart(3, '0');
const num = (v: number | string) => (typeof v === 'number' ? v.toLocaleString(LOCALE) : v);

// Kompassband 0–720°, damit es nahtlos durchläuft. Ändert sich nie, deshalb memo.
const CompassTape = memo(function CompassTape() {
  const marks = [];
  for (let d = 0; d <= 720; d += 5) {
    const left = d * PX_PER_DEG;
    marks.push(<i key={`t${d}`} className={d % 15 === 0 ? 'major' : ''} style={{ left }} />);
    if (d % 45 === 0) marks.push(<span key={`n${d}`} style={{ left }}>{COMPASS_NAMES[d % 360] ?? ''}</span>);
    else if (d % 15 === 0) marks.push(<span key={`n${d}`} style={{ left, color: 'var(--dim)' }}>{pad3(d)}</span>);
  }
  return <>{marks}</>;
});

const whole = (s: HudSnapshot) => s;

export function Hud({ engine, modeName, target, sources }: {
  /** Engine, aus der das HUD seine Werte selbst liest (siehe useHud). */
  engine: any;
  modeName: string;
  /** Name des verfolgten Objekts, sonst null. */
  target: string | null;
  sources: SourceHealth;
}) {
  const snap = useHud(engine, whole);
  const hdg = snap ? ((snap.heading % 360) + 360) % 360 : 0;
  return (
    <div id="hud" aria-hidden="true">
      <div className="hud-tl">
        <div className="hud-title"><span className="rec" />WUW <span className="dim">// {tr('LAGEBILD', 'SITUATIONAL PICTURE')}</span></div>
        <div>
          <span className="dim">UTC</span> <b>{snap?.utc ?? '--:--:--'}</b> <span className="dim">{tr('LOK', 'LOC')}</span> <span>{snap?.local ?? '--:--'}</span>
          {snap?.replay && <b style={{ color: 'var(--danger)', marginLeft: 8 }}>{tr('ZEITREISE', 'TIME TRAVEL')}</b>}
        </div>
        <div><span className="dim">{tr('MODUS', 'MODE')}</span> <b>{modeName}</b></div>
        {target && <div><span className="dim">{tr('ZIEL', 'TARGET')}</span> <b>{target}</b></div>}
      </div>
      <div className="hud-tr">
        <div><span className="dim">{tr('BREITE', 'LAT')}</span> <b>{snap?.lat ?? '–'}</b></div>
        <div><span className="dim">{tr('LÄNGE', 'LON')}</span> <b>{snap?.lon ?? '–'}</b></div>
        <div><span className="dim">{tr('HÖHE', 'ALT')}</span> <b>{snap?.alt ?? '–'}</b></div>
        <div><span className="dim">{tr('KURS', 'HDG')}</span> <b>{snap ? `${pad3(hdg)}°` : '–'}</b> <span className="dim">{tr('NEIG', 'PITCH')}</span> <b>{snap ? `${snap.pitch}°` : '–'}</b></div>
      </div>
      <div className="hud-bl">
        {snap?.counts.map((c) => (
          <span key={c.key} title={c.error ?? ''}>
            <span className="dim">{c.key}</span> <b style={c.error ? { color: 'var(--danger)' } : undefined}>{num(c.value)}</b>
          </span>
        ))}
      </div>
      <div className="hud-br">
        {Object.entries(sources).filter(([, h]) => h.ok != null).map(([k, h]) => (
          <span key={k} className={`src ${h.ok ? 'ok' : 'bad'}`} title={h.error ?? h.info ?? ''}>{SOURCE_NAMES[k] ?? k}</span>
        ))}
      </div>
      <div className="crosshair"><i /><i /><i /><i /></div>
      <div id="compass">
        {/* Band so verschieben, dass der aktuelle Kurs mittig steht (360°-Versatz für den linken Rand). */}
        <div id="compass-tape" style={{ transform: `translateX(${180 - (hdg + 360) * PX_PER_DEG}px)` }}><CompassTape /></div>
        <div className="compass-mark" />
      </div>
    </div>
  );
}

const LADDER = Array.from({ length: 13 }, (_, i) => -30 + i * 5);

// Cockpit-Anzeige. Die Engine liefert pro Bild neue Werte – die gehen an React vorbei direkt ins DOM.
export function Cockpit({ active, title, frameRef }: {
  active: boolean;
  title: string;
  frameRef: MutableRefObject<(f: CockpitFrame) => void>;
}) {
  const ladder = useRef<HTMLDivElement>(null);
  const gs = useRef<HTMLElement>(null);
  const alt = useRef<HTMLElement>(null);
  const vs = useRef<HTMLDivElement>(null);

  useEffect(() => {
    frameRef.current = (f) => {
      if (ladder.current) ladder.current.style.transform = `translateY(${f.pitch * 8}px)`;
      if (gs.current) gs.current.textContent = String(Math.round(f.gs));
      if (alt.current) alt.current.textContent = Math.round(f.alt).toLocaleString(LOCALE);
      if (vs.current) vs.current.textContent = `${f.vr > 0 ? '▲' : f.vr < 0 ? '▼' : '·'} ${Math.abs(Math.round(f.vr))} ft/min`;
    };
    return () => { frameRef.current = () => {}; };
  }, [frameRef]);

  return (
    <div id="cockpit" className={active ? '' : 'hidden'} aria-hidden="true">
      <div className="ck-frame" />
      <div className="ck-horizon">
        <div className="ck-ladder" ref={ladder}>
          {LADDER.map((d) => (
            <div key={d} className={d === 0 ? 'zero' : d < 0 ? 'neg' : ''} style={{ top: -d * 8 }}>
              {d !== 0 && <><span>{Math.abs(d)}</span><span>{Math.abs(d)}</span></>}
            </div>
          ))}
        </div>
      </div>
      <div className="ck-box ck-left"><span className="dim">GS</span><b ref={gs}>–</b><span className="dim">KT</span></div>
      <div className="ck-box ck-right"><span className="dim">ALT</span><b ref={alt}>–</b><span className="dim">FT</span></div>
      <div className="ck-vs" ref={vs} />
      <div className="ck-title">{title}</div>
      <div className="ck-hint">ESC · {tr('Cockpit verlassen', 'Exit cockpit')}</div>
    </div>
  );
}
