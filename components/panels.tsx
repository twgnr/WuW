'use client';

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { CLASS_COLORS, GIBS_LAYERS, SAT_GROUP_COLORS } from '@/lib/globe/constants';
import { ChoroSelect } from './Choro';
import type { Config, Contact, HudSnapshot, OverlayInfo, Pass, RadarState, Settings, TrackState } from './types';
import { WeatherBox } from './Weather';
import { useHud } from './useHud';
import { Passes } from './Tools';
import { streetViewUrl } from '@/lib/streetview';
import { LOCALE, num, tr } from '@/lib/i18n';

const swatch = (c: string) => ({ '--c': c }) as CSSProperties;
const pad3 = (n: number) => String(Math.round(((n % 360) + 360) % 360)).padStart(3, '0');
function fmtDist(m: number) {
  if (m >= 100_000) return `${Math.round(m / 1000).toLocaleString(LOCALE)} km`;
  if (m >= 1000) return `${num(m / 1000, 1)} km`;
  return `${Math.round(m)} m`;
}

type Update = <K extends keyof Settings>(key: K, value: Settings[K]) => void;

function Toggle({ k, settings, update, disabled, title, children }: {
  k: keyof Settings; settings: Settings; update: Update; disabled?: boolean; title?: string; children: ReactNode;
}) {
  return (
    <label className={`row${disabled ? ' disabled' : ''}`} title={title}>
      <input type="checkbox" checked={Boolean(settings[k]) && !disabled} disabled={disabled} onChange={(e) => update(k, e.target.checked as never)} />
      {' '}{children}
    </label>
  );
}

const BASEMAPS: [Settings['base'], string, string][] = [
  ['google', 'Google', tr('Google-Satellitenbilder über Cesium ion – meist schärfer und neuer', 'Google satellite imagery via Cesium ion – usually sharper and newer')],
  ['sat', 'Esri', tr('Satellitenbilder von Esri', 'Satellite imagery from Esri')],
  ['dark', tr('Dunkel', 'Dark'), tr('Dunkle Straßenkarte (CARTO)', 'Dark street map (CARTO)')],
  ['osm', 'OSM', 'OpenStreetMap'],
];
type LayerRow = [keyof HudSnapshot['layer'], string, string];
// Ebenen nach Themen; die Reihenfolge ist die im Panel.
const LAYER_GROUPS: [string, LayerRow[]][] = [
  [tr('Luftfahrt & Raumfahrt', 'Aviation & space'), [
    ['civil', tr('Zivilflüge', 'Civil flights'), '#5fe3ff'],
    ['mil', tr('Militärflüge', 'Military flights'), '#ff8a3d'],
    ['airports', tr('Flughäfen mit Flugwetter', 'Airports with aviation weather'), '#3ddc84'],
    ['sigmet', tr('SIGMETs (Flugwetterwarnungen)', 'SIGMETs (aviation weather warnings)'), '#ffd43b'],
    ['sats', tr('Satelliten', 'Satellites'), '#ffe066'],
    ['launches', tr('Raketenstarts', 'Rocket launches'), '#9dff6a'],
    ['conjunctions', tr('Satelliten-Annäherungen', 'Satellite conjunctions'), '#ff922b'],
    ['reentries', tr('Wiedereintritte', 'Reentries'), '#ff3355'],
    ['fireballs', tr('Feuerkugeln (Meteore)', 'Fireballs (meteors)'), '#ffb347'],
    ['space', tr('Sonnensystem (beim Herauszoomen)', 'Solar system (when zooming out)'), '#ffd45a'],
  ]],
  [tr('Naturgefahren', 'Natural hazards'), [
    ['quakes', tr('Erdbeben 24 h', 'Earthquakes 24 h'), '#ff4d4d'],
    ['events', tr('Naturereignisse', 'Natural events'), '#ff7b2e'],
    ['fires', tr('Brandherde 24 h', 'Fires 24 h'), '#ffb020'],
    ['storms', tr('Tropenstürme', 'Tropical storms'), '#c58cff'],
    ['volcanoes', tr('Vulkane (aktiv)', 'Volcanoes (active)'), '#ff5a36'],
    ['tsunami', tr('Tsunami-Meldungen', 'Tsunami messages'), '#74c0fc'],
    ['avalanche', tr('Lawinenwarnungen (EAWS)', 'Avalanche warnings (EAWS)'), '#ff9900'],
  ]],
  [tr('Deutschland', 'Germany'), [
    ['dwd', tr('Wetterwarnungen (DWD)', 'Weather warnings (DWD)'), '#fb8c00'],
    ['nina', tr('Bevölkerungsschutz (NINA)', 'Civil protection (NINA)'), '#e53935'],
    ['autobahn', tr('Autobahn: Staus, Sperrungen, Baustellen', 'Motorway: traffic jams, closures, roadworks'), '#ff8c1a'],
    ['gauges', tr('Pegelstände (Bundeswasserstraßen)', 'Water levels (federal waterways)'), '#4dabf7'],
    ['radiation', tr('Radioaktivität (ODL, mit Europa)', 'Radioactivity (ODL, incl. Europe)'), '#69db7c'],
  ]],
  [tr('Verkehr & See', 'Traffic & sea'), [
    ['ships', tr('Schiffe', 'Ships'), '#6dff9a'],
    ['navwarn', tr('Seewarnungen (NGA)', 'Navigational warnings (NGA)'), '#ff922b'],
    ['asam', tr('Piraterie (ASAM, 12 Monate)', 'Piracy (ASAM, 12 months)'), '#ff1f5a'],
    ['trains', tr('Züge Finnland (live)', 'Trains in Finland (live)'), '#ff6ec7'],
    ['cams', 'Webcams', '#ff5fd2'],
  ]],
  [tr('Lage & Konflikte', 'Situation & conflicts'), [
    ['news', tr('Nachrichten (verortet)', 'News (geolocated)'), '#f1f3f5'],
    ['front', tr('Frontverlauf Ukraine', 'Front line Ukraine'), '#ff3b3b'],
    ['conflict', tr('Kampfmeldungen 24 h', 'Combat reports 24 h'), '#ff6b6b'],
    ['airalert', tr('Luftalarm Ukraine', 'Air raid alerts Ukraine'), '#ff3fd5'],
    ['frontfire', tr('Brände an der Front (7 Tage)', 'Fires along the front (7 days)'), '#ff9f1c'],
    ['gpsjam', tr('GPS-Störungen', 'GPS jamming'), '#ffd43b'],
    ['orbits', tr('Kreisflüge (Militär)', 'Orbiting flights (military)'), '#e599f7'],
    ['bases', tr('Militärstützpunkte', 'Military bases'), '#c0eb75'],
    ['internet', tr('Internet-Ausfälle (48 h)', 'Internet outages (48 h)'), '#ff4d4f'],
  ]],
  [tr('Wirtschaft & Infrastruktur', 'Economy & infrastructure'), [
    ['trade', tr('Handelsverflechtung', 'Trade links'), '#f2c14e'],
    ['chokepoints', tr('Meerengen (Schiffsverkehr)', 'Chokepoints (shipping)'), '#ffd43b'],
    ['cables', tr('Unterseekabel und Pipelines', 'Submarine cables and pipelines'), '#8ce99a'],
    ['power', tr('Stromflüsse Europa', 'Power flows Europe'), '#ffe066'],
  ]],
];

const layerCounts = (s: HudSnapshot) => s.layer;

export function LayersPanel({ cfg, settings, update, engine, radar, overlayInfo, onRadarPlay, satActive, onSatGroup, onIss }: {
  cfg: Config;
  settings: Settings;
  update: Update;
  /** Engine, aus der das Panel die Zahlen je Ebene selbst liest (siehe useHud). */
  engine: any;
  radar: RadarState | null;
  overlayInfo: OverlayInfo;
  onRadarPlay: (on: boolean) => void;
  satActive: string[];
  onSatGroup: (group: string, on: boolean) => void;
  onIss: () => void;
}) {
  const counts = useHud(engine, layerCounts);
  const noTerrain = !cfg.ionToken;
  const no3d = !cfg.ionToken && !cfg.googleKey;
  return (
    <aside id="panel-layers" className="panel">
      <h2>{tr('Karte', 'Map')}</h2>
      <div className="seg" id="basemaps">
        {BASEMAPS.map(([key, name, title]) => (
          <button key={key} className={settings.base === key ? 'on' : ''} title={key === 'google' && !cfg.ionToken ? tr('CESIUM_ION_TOKEN eintragen (Werkzeuge → Einrichtung)', 'Enter CESIUM_ION_TOKEN (Tools → Setup)') : title}
            disabled={key === 'google' && !cfg.ionToken} onClick={() => update('base', key)}>{name}</button>
        ))}
      </div>
      <Toggle k="dop" settings={settings} update={update} disabled={settings.base === 'dark' || settings.base === 'osm'}
        title={tr('Beim Heranzoomen über Deutschland die Luftbilder der Landesvermessung (10–40 cm) zeigen – außer Hamburg', 'When zooming in over Germany, show the official state survey aerial imagery (10–40 cm) – except Hamburg')}>
        {tr('Amtliche Luftbilder (DE)', 'Official aerial imagery (DE)')}
      </Toggle>
      <Toggle k="labels" settings={settings} update={update}>{tr('Grenzen & Orte', 'Borders & places')}</Toggle>
      <Toggle k="light" settings={settings} update={update}>{tr('Tag/Nacht-Grenze', 'Day/night terminator')} <kbd>T</kbd></Toggle>
      <Toggle k="terrain" settings={settings} update={update} disabled={noTerrain} title={noTerrain ? tr('CESIUM_ION_TOKEN in .env eintragen', 'Enter CESIUM_ION_TOKEN in .env') : undefined}>
        {tr('Gelände', 'Terrain')} {noTerrain && <a className="dim" href="/setup?step=cesium" title={tr('Cesium-ion-Token im Einrichtungsassistenten eintragen', 'Enter the Cesium ion token in the setup wizard')}>{tr('(einrichten)', '(set up)')}</a>}
      </Toggle>
      <Toggle k="tiles3d" settings={settings} update={update} disabled={no3d} title={no3d ? tr('CESIUM_ION_TOKEN oder GOOGLE_MAPS_API_KEY in .env eintragen', 'Enter CESIUM_ION_TOKEN or GOOGLE_MAPS_API_KEY in .env') : undefined}>
        {tr('3D-Städte', '3D cities')} {no3d && <a className="dim" href="/setup?step=cesium" title={tr('Schlüssel im Einrichtungsassistenten eintragen', 'Enter the key in the setup wizard')}>{tr('(einrichten)', '(set up)')}</a>}
      </Toggle>
      <label className="row select-row" title={tr('Satellitenkarten der NASA (GIBS)', 'NASA satellite maps (GIBS)')}>
        {tr('NASA-Karte', 'NASA map')}
        <select value={settings.gibs} onChange={(e) => update('gibs', e.target.value)}>
          {GIBS_LAYERS.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
        </select>
      </label>
      {settings.gibs !== 'off' && overlayInfo.gibs && <div className="radar-ctl">{overlayInfo.gibs}</div>}
      <label className="row select-row" title={tr('Länder nach einer Kennzahl einfärben', 'Color countries by an indicator')}>
        {tr('Länderfarben', 'Country colors')}
        <ChoroSelect value={settings.choro} onChange={(v) => update('choro', v)} />
      </label>

      <h2>{tr('Wetter', 'Weather')}</h2>

      <Toggle k="radar" settings={settings} update={update}>{tr('Regenradar', 'Rain radar')}</Toggle>
      {settings.radar && radar && (
        <div className="radar-ctl">
          <button className={radar.playing ? 'on' : ''} onClick={() => onRadarPlay(!radar.playing)} title={tr('Die letzten zwei Stunden abspielen', 'Play back the last two hours')}>
            {radar.playing ? tr('■ Stopp', '■ Stop') : tr('▶ Zeitraffer', '▶ Time-lapse')}
          </button>
          <span>{new Date(radar.time).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}{radar.live ? tr(' · aktuell', ' · current') : ''}</span>
        </div>
      )}
      <Toggle k="dwdradar" settings={settings} update={update} title={tr('Niederschlagsradar des Deutschen Wetterdienstes: 1 km, alle 5 Minuten, Deutschland und Nachbarländer', 'Precipitation radar of the German Weather Service: 1 km, every 5 minutes, Germany and neighboring countries')}>
        {tr('DWD-Radar (Deutschland)', 'DWD radar (Germany)')}
      </Toggle>
      {settings.dwdradar && overlayInfo.dwdradar && <div className="radar-ctl">{overlayInfo.dwdradar}</div>}
      <Toggle k="clouds" settings={settings} update={update}>{tr('Wolken (Satellit)', 'Clouds (satellite)')}</Toggle>
      {settings.clouds && overlayInfo.clouds && <div className="radar-ctl">{overlayInfo.clouds}</div>}
      <Toggle k="lightning" settings={settings} update={update}>{tr('Blitze (Europa, Afrika)', 'Lightning (Europe, Africa)')}</Toggle>
      {settings.lightning && overlayInfo.lightning && <div className="radar-ctl">{overlayInfo.lightning}</div>}
      <Toggle k="wind" settings={settings} update={update}>{tr('Windströmung', 'Wind flow')}</Toggle>
      {settings.wind && overlayInfo.wind && <div className="radar-ctl">{overlayInfo.wind}</div>}
      <Toggle k="currents" settings={settings} update={update}>{tr('Meeresströmung', 'Ocean currents')}</Toggle>
      {settings.currents && overlayInfo.currents && <div className="radar-ctl">{overlayInfo.currents}</div>}
      <Toggle k="aurora" settings={settings} update={update}>{tr('Polarlicht-Vorhersage', 'Aurora forecast')}</Toggle>
      <Toggle k="spacewx" settings={settings} update={update}
        title={tr('Sonnenstürme auf der Erde: Grenze der Polarlichtzone nach Kp (Stromnetze gefährdet), Kurzwellen-Funkausfall nach Flares, Strahlung an den Polen', 'Solar storms on Earth: aurora zone boundary by Kp (power grids at risk), shortwave radio blackouts after flares, radiation at the poles')}>
        {tr('Weltraumwetter', 'Space weather')}
      </Toggle>
      {settings.spacewx && overlayInfo.spacewx && <div className="radar-ctl">{overlayInfo.spacewx}</div>}
      <p className="note">{tr('Wetter und Luftqualität an einem Punkt: Rechtsklick auf den Globus oder', 'Weather and air quality at a point: right-click the globe or press')} <kbd>W</kbd> {tr('für die Bildmitte.', 'for the screen center.')}</p>

      <h2>{tr('Ebenen', 'Layers')}</h2>
      {LAYER_GROUPS.map(([group, rows]) => [
        <h3 key={`g:${group}`} className="layer-group">{group}</h3>,
        ...rows.map(([key, name, color]) => (
        <div key={key}>
          <Toggle k={key} settings={settings} update={update}>
            <span className="sw" style={swatch(color)} />{name} <span className="cnt">{counts?.[key] ? counts[key].toLocaleString(LOCALE) : ''}</span>
          </Toggle>
          {key === 'mil' && (
            <div className="sub one">
              <Toggle k="density" settings={settings} update={update} title={tr('Ab 2.500 km Höhe Dichtekarte statt einzelner Flugzeuge', 'Above 2,500 km altitude, a density map instead of individual aircraft')}>{tr('Flugdichte aus großer Höhe', 'Flight density from high altitude')}</Toggle>
            </div>
          )}
          {key === 'sats' && settings.sats && (
            <div id="sat-groups" className="sub">
              <button className="link" onClick={onIss}>{tr('ISS finden und Überflüge berechnen', 'Find the ISS and compute passes')}</button>
              {Object.entries(cfg.satGroups).map(([g, label]) => (
                <label className="row" key={g}>
                  <input type="checkbox" checked={satActive.includes(g)} onChange={(e) => onSatGroup(g, e.target.checked)} />
                  <span className="sw" style={swatch((SAT_GROUP_COLORS as Record<string, string>)[g] ?? '#fff')} />{label}
                </label>
              ))}
            </div>
          )}
        </div>
        )),
      ])}
      <p className="note">
        {!cfg.aisstream && <>{tr('Schiffe ohne Schlüssel nur in der Ostsee um Finnland (Digitraffic); weltweit mit AISSTREAM_API_KEY', 'Without a key, ships only in the Baltic Sea around Finland (Digitraffic); worldwide with AISSTREAM_API_KEY')} (<a href="/setup?step=aisstream">{tr('einrichten', 'set up')}</a>). </>}
        {cfg.windy
          ? <>{tr('Weltweite Webcams (violett) beim Heranzoomen:', 'Worldwide webcams (violet) when zooming in:')} <a href="https://www.windy.com/webcams" target="_blank" rel="noopener noreferrer">Webcams provided by windy.com</a>. </>
          : <>{tr('Mehr Webcams weltweit mit WINDY_API_KEY.', 'More webcams worldwide with WINDY_API_KEY.')} </>}
        {!cfg.openskyAccount && <>{tr('Flüge weltweit alle 20 min neu, mit OpenSky-Konto alle 2 min.', 'Flights worldwide refresh every 20 min, every 2 min with an OpenSky account.')}</>}
      </p>

      <h2>{tr('Darstellung', 'Display')}</h2>
      <Toggle k="hud" settings={settings} update={update}>HUD <kbd>H</kbd></Toggle>
      <Toggle k="detect" settings={settings} update={update}>{tr('Zielerfassung', 'Target detection')} <kbd>D</kbd></Toggle>
      <p className="note">{tr('Daten: adsb.fi, adsb.lol, OpenSky, adsbdb, airport-data.com, CelesTrak (auch SOCRATES), Space-Track, USGS, EMSC, NASA/JPL CNEOS und CAD, NASA EONET, FIRMS und GIBS, NOAA SWPC, GFS, CoastWatch und Tsunami-Warnzentren, Deutscher Wetterdienst, NINA (BBK), aviationweather.gov, GDACS, Smithsonian GVP, DeepStateMap, GDELT, ACLED, ubilling.net.ua, geoBoundaries, CIA World Factbook, UN Comtrade, Weltbank/SIPRI, Wikidata, Natural Earth, IMF PortWatch, TeleGeography, energy-charts.info (Fraunhofer ISE), OpenSanctions, EUMETSAT, Open-Meteo (mit Marine) und CAMS, NGA MSI,', 'Data: adsb.fi, adsb.lol, OpenSky, adsbdb, airport-data.com, CelesTrak (incl. SOCRATES), Space-Track, USGS, EMSC, NASA/JPL CNEOS and CAD, NASA EONET, FIRMS and GIBS, NOAA SWPC, GFS, CoastWatch and tsunami warning centers, Deutscher Wetterdienst, NINA (BBK), aviationweather.gov, GDACS, Smithsonian GVP, DeepStateMap, GDELT, ACLED, ubilling.net.ua, geoBoundaries, CIA World Factbook, UN Comtrade, World Bank/SIPRI, Wikidata, Natural Earth, IMF PortWatch, TeleGeography, energy-charts.info (Fraunhofer ISE), OpenSanctions, EUMETSAT, Open-Meteo (incl. Marine) and CAMS, NGA MSI,')} Die Autobahn GmbH des Bundes, © Bundesamt für Strahlenschutz, EURDEP (JRC), PEGELONLINE (WSV), IODA (Georgia Tech), Cloudflare Radar (CC BY-NC 4.0), tagesschau, DW, DER SPIEGEL, BBC, Al Jazeera, France 24, NPR, The Guardian, GeoNames (CC BY 4.0), EAWS / avalanche.report, Launch Library 2, RainViewer, TfL, Caltrans, Fintraffic / digitraffic.fi (CC BY 4.0), Vegagerðin, Trafikverket, <a href="https://www.foto-webcam.eu/" target="_blank" rel="noopener noreferrer">foto-webcam.eu</a>, AISStream, Esri, CARTO, OpenStreetMap.</p>
    </aside>
  );
}

export function InfoPanel({ track, onFollow, onCockpit, onClose, onSelect, passes }: {
  track: TrackState; onFollow: () => void; onCockpit: () => void; onClose: () => void;
  /** Verweis auf ein Objekt einer anderen Ebene (z. B. „In der Nähe“ beim Nachrichtentisch) */
  onSelect?: (layer: string, id: string) => void;
  /** Überflugberechnung für Satelliten und Rückfallort (Bildmitte) */
  passes: { compute: (id: string, lat: number, lon: number) => Pass[]; center: () => { lat: number; lon: number } } | null;
}) {
  const info = track.info;
  const alert = track.lost ? tr('SIGNAL VERLOREN', 'SIGNAL LOST') : info?.alert;
  return (
    <aside id="panel-info" className={`panel${info ? '' : ' hidden'}`} aria-live="polite">
      {info && (
        <>
          <div className="info-kind">{info.kind}</div>
          <h3>{info.title}</h3>
          <div className="info-sub">{info.subtitle}</div>
          {alert && <div className="info-alert">{alert}</div>}
          {info.image && <CamView key={info.image} image={info.image} video={info.video ?? null} refresh={info.refresh ?? 0} live={Boolean(info.live)} link={info.imageLink ?? null} />}
          {info.image && info.imageCredit && <div className="img-credit">{info.imageCredit}</div>}
          <dl id="info-rows">
            {/* Index im Schlüssel: Beschriftungen wiederholen sich (mehrmals „Danach hier“ bei Starts) */}
            {info.rows.flatMap(([k, v], i) => [<dt key={`k${i}${k}`}>{k}</dt>, <dd key={`v${i}${k}`}>{v}</dd>])}
          </dl>
          {info.links && info.links.length > 0 && (
            <ol className="info-links">
              {info.links.map((l, i) => (
                <li key={`${i}${l.url ?? l.title}`}>
                  {l.url
                    ? <a href={l.url} target="_blank" rel="noopener noreferrer">{l.title}</a>
                    : l.select && onSelect
                      ? <button className="link" title={tr('Auswählen und hinfliegen', 'Select and fly there')} onClick={() => onSelect(l.select!.layer, l.select!.id)}>{l.title}</button>
                      : <b>{l.title}</b>}
                  {l.sub && <small>{l.sub}</small>}
                  {l.text && <span className="txt">{l.text}</span>}
                </li>
              ))}
            </ol>
          )}
          {info.note && <p className="info-note">{info.note}</p>}
          <div className="info-actions">
            <button className={track.mode === 'follow' ? 'on' : ''} onClick={onFollow}>{tr('VERFOLGEN', 'FOLLOW')} <kbd>F</kbd></button>
            {info.canCockpit && <button onClick={onCockpit}>COCKPIT <kbd>C</kbd></button>}
            {info.link && <a href={info.link} target="_blank" rel="noopener noreferrer">{tr('QUELLE', 'SOURCE')} ↗</a>}
            {info.at && (
              <a href={streetViewUrl(info.at.lat, info.at.lon)} target="_blank" rel="noopener noreferrer"
                title={tr('Straßenansicht am Ort der Auswahl bei Google Maps öffnen', 'Open Street View at the selected location in Google Maps')}>STREET VIEW ↗</a>
            )}
            <button id="btn-close" onClick={onClose} aria-label={tr('Auswahl aufheben', 'Clear selection')}>✕</button>
          </div>
          {info.passes && info.id && passes && <Passes id={info.id} name={info.title} compute={passes.compute} fallback={passes.center} />}
          {info.at && <WeatherBox key={`${info.kind}:${info.title}`} at={info.at} />}
        </>
      )}
    </aside>
  );
}

// Bild in der Infoleiste. Kamerabilder laden sich im Takt der Quelle neu (refresh in Sekunden,
// 0 = nie – etwa bei Adressen mit Ablaufmarke). Hat die Kamera einen Videoclip, läuft der stattdessen.
function CamView({ image, video, refresh, live, link }: { image: string; video: string | null; refresh: number; live: boolean; link: string | null }) {
  const [tick, setTick] = useState(0);
  const [failed, setFailed] = useState(false);
  const [useVideo, setUseVideo] = useState(Boolean(video));
  useEffect(() => {
    if (!refresh) return;
    const timer = setInterval(() => { setTick((t) => t + 1); setFailed(false); }, Math.max(15, refresh) * 1000);
    return () => clearInterval(timer);
  }, [refresh]);
  const src = refresh ? `${image}${image.includes('?') ? '&' : '?'}t=${tick}` : image;
  const picture = useVideo && video
    ? <video src={video} autoPlay loop muted playsInline onError={() => setUseVideo(false)} />
    : failed
      ? <div className="cam-missing">{tr('Kein Bild verfügbar', 'No image available')}</div>
      // eslint-disable-next-line @next/next/no-img-element -- Fremdbild, das sich ständig ändert
      : <img src={src} alt={live ? tr('Aktuelles Kamerabild', 'Current camera image') : ''} referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
  return (
    <div className="cam-view">
      {link ? <a href={link} target="_blank" rel="noopener noreferrer" title={tr('Kamera bei der Quelle öffnen', 'Open camera at the source')}>{picture}</a> : picture}
      {live && <span className="cam-live"><i />LIVE</span>}
    </div>
  );
}

// Objekte im Umkreis der Bildmitte; solange die Liste offen ist, alle zwei Sekunden neu.
export function ContactsPanel({ engine, onPick }: { engine: any; onPick: (c: Contact) => void }) {
  const [list, setList] = useState<Contact[]>([]);
  useEffect(() => {
    if (!engine) return;
    const draw = () => setList(engine.hud.contacts());
    draw();
    const timer = setInterval(draw, 2000);
    return () => clearInterval(timer);
  }, [engine]);

  return (
    <aside id="panel-contacts" className="panel">
      <h2>{tr('Kontakte', 'Contacts')} <small className="dim">{tr('250 km um Bildmitte', '250 km around screen center')}</small></h2>
      <ol id="contacts">
        {list.length === 0 && <li className="dim" style={{ display: 'block' }}>{tr('Keine Objekte im Umkreis.', 'No objects nearby.')}</li>}
        {list.map((o) => (
          <li key={`${o.layer}:${o.id}`} onClick={() => onPick(o)}>
            <span className="k" style={swatch((CLASS_COLORS as Record<string, string>)[o.cls] ?? '#fff')} />
            <span>{o.label} <small>{o.sub ?? ''}</small></span>
            <span className="d">{fmtDist(o.dist)} · {pad3(o.brg)}°</span>
          </li>
        ))}
      </ol>
    </aside>
  );
}

const SHORTCUTS: [string, string][] = [
  ['1 – 6', tr('Bildmodus: Normal, Nachtsicht, FLIR, Wärmebild, Röhre, Noir', 'Image mode: normal, night vision, FLIR, thermal, CRT, noir')],
  ['H', tr('HUD ein/aus', 'HUD on/off')],
  ['D', tr('Zielerfassung (Rahmen um Objekte)', 'Target detection (boxes around objects)')],
  ['K', tr('Kontakte im Umkreis', 'Nearby contacts')],
  ['L', tr('Ebenen-Leiste', 'Layers panel')],
  ['T', tr('Tag/Nacht-Grenze', 'Day/night terminator')],
  ['F', tr('Auswahl verfolgen', 'Follow selection')],
  ['C', tr('Cockpit (bei Flugzeugen)', 'Cockpit (for aircraft)')],
  ['W', tr('Wetter an der Bildmitte (Rechtsklick: an beliebiger Stelle)', 'Weather at screen center (right-click: anywhere)')],
  ['S', tr('Google Street View an der Bildmitte (neuer Tab; zur Auswahl: Knopf im Infofenster)', 'Google Street View at screen center (new tab; for the selection: button in the info panel)')],
  ['Z', tr('Zeitreise: zurückspulen und abspielen', 'Time travel: rewind and play back')],
  ['G', tr('Tour: spannende Orte nacheinander anfliegen', 'Tour: fly to interesting places one after another')],
  ['M', tr('Messen: Entfernung und Kurs', 'Measure: distance and heading')],
  ['O', tr('Sonnensystem: Übersicht (oder einfach weit herauszoomen)', 'Solar system: overview (or just zoom far out)')],
  ['A', tr('Alarme einstellen', 'Configure alerts')],
  ['B', tr('Militär und Konflikte: Militärflüge nach Land, Front, Kampfmeldungen', 'Military and conflicts: military flights by country, front line, combat reports')],
  ['E', tr('Wirtschaft und Handel: Handelspartner, Abhängigkeiten, Weltnetz', 'Economy and trade: trading partners, dependencies, world network')],
  ['P', tr('Nachrichten: Meldungen am Ort des Geschehens, nach Thema filtern', 'News: reports where they happen, filter by topic')],
  ['N', tr('Norden oben', 'North up')],
  ['R', tr('Globus zurücksetzen', 'Reset globe')],
  ['/', tr('Suche', 'Search')],
  ['`', tr('Bildrate anzeigen', 'Show frame rate')],
  ['Esc', tr('Cockpit / Verfolgung / Auswahl beenden', 'Exit cockpit / follow / selection')],
];

export function HelpDialog({ onClose, gpu }: { onClose: () => void; gpu?: string }) {
  return (
    <div id="help" role="dialog" aria-label={tr('Tastenkürzel', 'Keyboard shortcuts')} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="help-box">
        <h2>{tr('Tastenkürzel', 'Keyboard shortcuts')}</h2>
        <dl>
          {SHORTCUTS.flatMap(([k, v]) => [<dt key={`k${k}`}>{k}</dt>, <dd key={`v${k}`}>{v}</dd>])}
        </dl>
        <p className="dim">{tr('Klick auf ein Objekt wählt es aus. Ziehen dreht, Rechtsziehen oder Mausrad zoomt, Strg + Ziehen neigt, linke und rechte Maustaste zusammen verschieben die Ansicht (im Sonnensystem auch den Drehpunkt).', 'Click an object to select it. Drag to rotate, right-drag or mouse wheel to zoom, Ctrl + drag to tilt, left and right mouse buttons together to pan the view (in the solar system also the pivot point).')}</p>
        {gpu && <p className="dim">{tr('Grafik', 'Graphics')}: {gpu}</p>}
        <button onClick={onClose}>{tr('Schließen', 'Close')}</button>
      </div>
    </div>
  );
}
