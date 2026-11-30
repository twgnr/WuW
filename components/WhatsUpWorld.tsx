'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MODES } from '@/lib/globe/constants';
import { loadCesium } from '@/lib/globe/loadCesium';
import { store } from '@/lib/store';
import { lang, setLang, tr } from '@/lib/i18n';
import { openStreetView } from '@/lib/streetview';
import { Cockpit, Hud } from './Hud';
import { Search } from './Search';
import { ContactsPanel, HelpDialog, InfoPanel, LayersPanel } from './panels';
import { AlertStack, AlertsPanel, MeasurePanel, TimelineBar, TourBanner } from './Tools';
import { MilitaryPanel } from './Military';
import { EconomyPanel } from './Economy';
import { NewsPanel } from './News';
import { ToolsMenu, type Preset } from './ToolsMenu';
import { ChoroLegend } from './Choro';
import { SpaceBar } from './Space';
import type {
  Alert, AlertRules, CockpitFrame, Config, EngineUi, MeasureState, OverlayInfo, RadarState, Settings, SourceHealth,
  SpaceState, Tip, TimelineState, TourState, TrackState,
} from './types';

const DEFAULTS: Settings = {
  base: 'sat', dop: true, labels: true, light: true, terrain: false, tiles3d: false,
  civil: true, mil: true, sats: true, quakes: true, events: true, ships: true, cams: true, fires: true, launches: true,
  airports: false, storms: true, volcanoes: true, tsunami: true, front: true, conflict: true, trade: false,
  gpsjam: false, orbits: true, airalert: true, frontfire: true, bases: false, choro: 'off', chokepoints: false, cables: false, power: false,
  trains: true, fireballs: false, autobahn: false, avalanche: false, conjunctions: false, reentries: true,
  sigmet: false, navwarn: false, asam: false, radiation: false, gauges: false, internet: false, news: false,
  dwd: true, nina: true, space: true, spacewx: true, radar: true, dwdradar: false, clouds: false, wind: false, currents: false, lightning: false, aurora: true, gibs: 'off', density: false,
  hud: true, detect: false, mode: 'normal', layersOpen: true,
};

// Ebenen, die eine Ansicht (Werkzeuge → Ansicht) festlegt. Nicht genannte Ebenen sind dort aus.
const LAYER_KEYS: (keyof Settings)[] = [
  'civil', 'mil', 'density', 'sats', 'quakes', 'events', 'ships', 'cams', 'fires', 'launches', 'airports', 'storms', 'volcanoes', 'tsunami',
  'front', 'conflict', 'trade', 'gpsjam', 'orbits', 'airalert', 'frontfire', 'bases', 'choro', 'chokepoints', 'cables', 'power',
  'trains', 'fireballs', 'autobahn', 'avalanche', 'conjunctions', 'reentries', 'sigmet', 'navwarn', 'asam', 'radiation', 'gauges', 'internet', 'news',
  'dwd', 'nina', 'spacewx', 'radar', 'dwdradar', 'clouds', 'wind', 'currents', 'lightning', 'aurora', 'gibs',
];
/** So lange bleibt eine Meldung oben eingeblendet. */
const ALERT_SHOW_MS = 30_000;

const pick = (keys: (keyof Settings)[]) => Object.fromEntries(keys.map((k) => [k, DEFAULTS[k]])) as Partial<Settings>;
const PRESETS: Preset[] = [
  { key: 'standard', name: tr('Standard', 'Default'), desc: tr('die Grundeinstellung', 'the default setup'), s: pick(LAYER_KEYS) },
  {
    key: 'lage', name: tr('Lage', 'Situation'), desc: tr('Militär, Front, Luftalarm, GPS-Störungen, Kampfmeldungen', 'military, front line, air raid alerts, GPS jamming, combat reports'), panel: 'mil',
    s: {
      mil: true, quakes: true, events: true, ships: true, storms: true, volcanoes: true, tsunami: true, front: true, conflict: true,
      gpsjam: true, orbits: true, airalert: true, frontfire: true, nina: true, spacewx: true,
      navwarn: true, asam: true, conjunctions: true, reentries: true, autobahn: true, radiation: true, gauges: true, internet: true, news: true,
    },
  },
  {
    key: 'luft', name: tr('Luftfahrt', 'Aviation'), desc: tr('Flüge, Flughäfen, SIGMETs, Radar, Blitze, Wind', 'flights, airports, SIGMETs, radar, lightning, wind'),
    s: { civil: true, mil: true, airports: true, sigmet: true, storms: true, volcanoes: true, radar: true, wind: true, lightning: true },
  },
  {
    key: 'wetter', name: tr('Wetter', 'Weather'), desc: tr('Radar, Wolken, Wind, Blitze, Stürme, DWD-Warnungen', 'radar, clouds, wind, lightning, storms, DWD warnings'),
    s: {
      events: true, fires: true, cams: true, storms: true, tsunami: true, dwd: true, radar: true, dwdradar: true, clouds: true, wind: true,
      lightning: true, aurora: true, spacewx: true, sigmet: true, avalanche: true, fireballs: true, gauges: true,
    },
  },
  {
    key: 'wirtschaft', name: tr('Wirtschaft', 'Economy'), desc: tr('Handelsnetz, Meerengen, Seekabel, Strom, Nachtlichter', 'trade network, chokepoints, submarine cables, power, night lights'), panel: 'eco',
    s: { trade: true, ships: true, chokepoints: true, cables: true, power: true, gibs: 'night', trains: true, navwarn: true, asam: true },
  },
  { key: 'ruhig', name: tr('Nur Globus', 'Globe only'), desc: tr('alle Ebenen aus', 'all layers off'), s: {} },
];
const presetValue = (p: Preset, k: keyof Settings) => p.s[k] ?? (k === 'gibs' || k === 'choro' ? 'off' : false);

// Diese Einstellungen laden Daten nach und werden beim Start im Hintergrund angewandt.
const BACKGROUND: (keyof Settings)[] = ['dop', 'terrain', 'tiles3d', 'radar', 'dwdradar', 'clouds', 'wind', 'currents', 'lightning', 'aurora', 'gibs', 'choro'];

// Eine Einstellung auf die Engine anwenden. Gibt den Wert zurück, der tatsächlich gilt
// (Gelände und 3D-Städte können scheitern und bleiben dann aus).
function applySetting(e: any, key: keyof Settings, v: any): any {
  switch (key) {
    case 'base': return e.setBase(v);
    case 'dop': return e.setDop(v);
    case 'labels': return e.setLabels(v);
    case 'light': return e.setLight(v);
    case 'terrain': return e.setTerrain(v);
    case 'tiles3d': return e.set3d(v);
    case 'civil': case 'mil': e.layers.flights.setFilter(key, v); return v;
    case 'sats': case 'quakes': case 'events': case 'ships': case 'cams': case 'fires': case 'launches':
    case 'airports': case 'storms': case 'volcanoes': case 'tsunami': case 'front': case 'conflict': case 'trade':
    case 'gpsjam': case 'orbits': case 'airalert': case 'frontfire': case 'bases': case 'chokepoints': case 'cables': case 'power':
    case 'dwd': case 'nina': case 'space': case 'spacewx':
    case 'trains': case 'fireballs': case 'autobahn': case 'avalanche': case 'conjunctions': case 'reentries':
    case 'sigmet': case 'navwarn': case 'asam': case 'radiation': case 'gauges': case 'internet': case 'news':
      e.layers[key].setVisible(v); return v;
    case 'choro': return e.setChoro(v);
    case 'aurora': return e.setAurora(v);
    case 'radar': return e.setRadar(v);
    case 'dwdradar': return e.setDwdRadar(v);
    case 'clouds': return e.setClouds(v);
    case 'wind': return e.setWind(v);
    case 'currents': return e.setCurrents(v);
    case 'lightning': return e.setLightning(v);
    case 'gibs': return e.setGibs(v);
    case 'density': return e.setDensity(v);
    case 'detect': e.hud.setDetect(v); return v;
    case 'mode': return e.setMode(v);
    case 'hud': document.body.dataset.hud = v ? 'on' : 'off'; return v;
    case 'layersOpen': document.body.classList.toggle('layers-closed', !v); return v;
  }
}

export default function WhatsUpWorld({ cfg }: { cfg: Config }) {
  const globeRef = useRef<HTMLDivElement>(null);
  const detectRef = useRef<HTMLCanvasElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const engineRef = useRef<any>(null);
  const cockpitFrame = useRef<(f: CockpitFrame) => void>(() => {});
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const [engine, setEngine] = useState<any>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings>(() => ({
    ...DEFAULTS, layersOpen: window.innerWidth > 760, ...store.get<Partial<Settings>>('settings', {}),
  }));
  const [sources, setSources] = useState<SourceHealth>({});
  const [offline, setOffline] = useState(false);
  const [radar, setRadar] = useState<RadarState | null>(null);
  const [overlayInfo, setOverlayInfo] = useState<OverlayInfo>({});
  const [track, setTrack] = useState<TrackState>({ info: null, lost: false, mode: 'none' });
  const [tip, setTip] = useState<Tip | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [satActive, setSatActive] = useState<string[]>([]);
  const [contactsOpen, setContactsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [alerts, setAlerts] = useState<Alert[]>([]); // eingeblendete Meldungen
  const [alertLog, setAlertLog] = useState<Alert[]>([]); // alle Meldungen dieser Sitzung
  const [unread, setUnread] = useState(0); // Zahl am ALARM-Knopf, bis das Fenster geöffnet wird
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [milOpen, setMilOpen] = useState(false);
  const [ecoOpen, setEcoOpen] = useState(false);
  const [newsOpen, setNewsOpen] = useState(false);
  const [alertRules, setAlertRules] = useState<AlertRules | null>(null);
  const [tour, setTour] = useState<TourState>({ active: false });
  const [measure, setMeasure] = useState<MeasureState>(null);
  const [timeline, setTimeline] = useState<TimelineState | null>(null);
  const [space, setSpace] = useState<SpaceState>(null);

  // Eingeblendete Meldungen verschwinden nach einer halben Minute; im Alarm-Fenster bleiben sie im Verlauf.
  useEffect(() => {
    if (!alerts.length) return;
    const timer = setInterval(() => setAlerts((prev) => {
      const keep = prev.filter((a) => Date.now() - a.time < ALERT_SHOW_MS);
      return keep.length === prev.length ? prev : keep;
    }), 2000);
    return () => clearInterval(timer);
  }, [alerts.length]);
  // Wer das Alarm-Fenster öffnet, hat die Meldungen gesehen; solange es offen ist, zählt nichts hoch.
  const alertsOpenRef = useRef(alertsOpen);
  useEffect(() => {
    alertsOpenRef.current = alertsOpen;
    if (alertsOpen) setUnread(0);
  }, [alertsOpen]);

  // Militär-, Wirtschafts- und Nachrichten-Übersicht liegen an derselben Stelle – immer nur eine offen.
  useEffect(() => { if (milOpen) { setEcoOpen(false); setNewsOpen(false); } }, [milOpen]);
  useEffect(() => { if (ecoOpen) { setMilOpen(false); setNewsOpen(false); } }, [ecoOpen]);
  useEffect(() => { if (newsOpen) { setMilOpen(false); setEcoOpen(false); } }, [newsOpen]);

  const helpRef = useRef(helpOpen);
  useEffect(() => { helpRef.current = helpOpen; }, [helpOpen]);

  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
    store.set('settings', settings);
  }, [settings]);

  const showToast = useCallback((msg: string, ms = 2600) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), ms);
  }, []);

  const patch = useCallback((p: Partial<Settings>) => setSettings((prev) => ({ ...prev, ...p })), []);

  const update = useCallback(async <K extends keyof Settings>(key: K, value: Settings[K]) => {
    const e = engineRef.current;
    if (!e) return;
    const applied = await applySetting(e, key, value);
    if (engineRef.current === e) patch({ [key]: applied } as Partial<Settings>);
  }, [patch]);

  // ── Engine starten: Cesium laden, Viewer bauen, gespeicherte Einstellungen anwenden ──
  useEffect(() => {
    let cancelled = false;
    let eng: any = null;
    const ui: EngineUi = {
      toast: showToast,
      onTrack: (p) => setTrack((prev) => ({ ...prev, ...p })),
      onHover: setTip,
      onRadar: setRadar,
      onOverlayInfo: (key, text) => setOverlayInfo((prev) => ({ ...prev, [key]: text })),
      onCockpitFrame: (f) => cockpitFrame.current(f),
      onAlert: (a) => {
        if (a.popup !== false) setAlerts((prev) => [a, ...prev].slice(0, 8));
        setAlertLog((prev) => [a, ...prev].slice(0, 50));
        if (!alertsOpenRef.current) setUnread((n) => n + 1);
      },
      onTour: setTour,
      onMeasure: setMeasure,
      onTimeline: setTimeline,
      onSpace: setSpace,
      onSetting: (key, value) => patch({ [key]: value } as Partial<Settings>),
    };
    (async () => {
      try {
        await loadCesium();
        const { createEngine } = await import('@/lib/globe/engine');
        if (cancelled) return;
        eng = await createEngine({ container: globeRef.current, detectCanvas: detectRef.current, cfg, ui });
        if (cancelled) { eng.destroy(); return; }
        engineRef.current = eng;
        (window as any).wuw = eng; // für Fehlersuche in der Konsole

        const s = { ...settingsRef.current, mode: eng.hashMode ?? settingsRef.current.mode };
        const applied: Partial<Settings> = {};
        for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
          if (BACKGROUND.includes(key)) {
            // Laden im Hintergrund, damit der Start nicht darauf wartet.
            if (s[key] && s[key] !== 'off') Promise.resolve(applySetting(eng, key, s[key])).then((on) => { if (engineRef.current === eng) patch({ [key]: on }); });
          } else {
            // tatsächlich geltenden Wert übernehmen (z. B. 'google' ohne ion-Zugang → 'sat')
            const v = applySetting(eng, key, s[key]);
            if (v !== undefined && !(v instanceof Promise)) (applied as Record<string, unknown>)[key] = v;
          }
        }
        patch(applied);
        setSatActive([...eng.layers.sats.state.active]);
        setAlertRules({ ...eng.alerts.rules });
        eng.start();
        setEngine(eng);
      } catch (err) {
        console.error(err);
        if (!cancelled) setBootError(`${tr('Start fehlgeschlagen.', 'Startup failed.')}\n${(err as Error).message}`);
      }
    })();
    return () => {
      cancelled = true;
      engineRef.current = null;
      setEngine(null);
      setTrack({ info: null, lost: false, mode: 'none' });
      setTip(null);
      setTimeline(null);
      setSpace(null);
      setMeasure(null);
      setTour({ active: false });
      eng?.destroy();
    };
  }, [cfg, showToast, patch]);

  // Die HUD-Werte lesen Hud und LayersPanel selbst (useHud) – sonst würde viermal pro Sekunde
  // die ganze Oberfläche neu gerendert. Hier nur der Zustand der Datenquellen, alle 15 Sekunden.

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const r = await fetch('/api/status', { cache: 'no-store' }).then((x) => x.json());
        if (alive && r.health) { setSources(r.health); setOffline(false); }
      } catch { if (alive) setOffline(true); }
    };
    poll();
    const timer = setInterval(poll, 15_000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  const share = useCallback(async () => {
    const e = engineRef.current;
    if (!e) return;
    const url = e.shareUrl();
    try { await navigator.clipboard.writeText(url); showToast(tr('Link zur Ansicht kopiert.', 'Link to this view copied.')); }
    catch { showToast(url, 6000); }
  }, [showToast]);

  const setSatGroup = useCallback((group: string, on: boolean) => {
    const e = engineRef.current;
    if (!e) return;
    if (group === 'starlink' && on) showToast(tr('Starlink: mehrere Tausend Satelliten – das kann etwas dauern.', 'Starlink: several thousand satellites – this may take a moment.'));
    e.layers.sats.setGroup(group, on);
    setSatActive([...e.layers.sats.state.active]);
  }, [showToast]);

  // Google Street View an der Bildmitte, in Blickrichtung der Kamera (neuer Tab)
  const streetViewHere = useCallback(() => {
    const e = engineRef.current;
    if (!e) return;
    const c = e.hud.center();
    openStreetView(c.lat, c.lon, (e.viewer.camera.heading * 180) / Math.PI);
  }, []);

  const toggleTimeline = useCallback(() => {
    const e = engineRef.current;
    if (!e) return;
    if (e.timeline.state.open) e.timeline.close(); else e.timeline.open();
  }, []);

  const showAlert = useCallback((a: Alert) => {
    const e = engineRef.current;
    if (e && a.layer && a.objId) e.tracker.select(a.layer, a.objId, { fly: true });
    setAlerts((prev) => prev.filter((x) => x.id !== a.id));
  }, []);

  const changeRules = useCallback((r: Partial<AlertRules>) => {
    const e = engineRef.current;
    if (e) setAlertRules({ ...e.alerts.setRules(r) });
  }, []);

  // Ansicht anwenden: alle Ebenen auf die Werte des Profils setzen, passende Übersicht öffnen.
  const applyPreset = useCallback((p: Preset) => {
    for (const k of LAYER_KEYS) {
      const v = presetValue(p, k);
      if (settingsRef.current[k] !== v) update(k, v as never);
    }
    if (p.panel === 'mil') setMilOpen(true);
    if (p.panel === 'eco') setEcoOpen(true);
    showToast(`${tr('Ansicht', 'View')}: ${p.name}`);
  }, [update, showToast]);
  const currentPreset = PRESETS.find((p) => LAYER_KEYS.every((k) => settings[k] === presetValue(p, k)))?.key ?? null;

  // Wirtschafts-Übersicht ohne die Ebene wäre leer – beim Öffnen einschalten.
  useEffect(() => { if (ecoOpen && engine && !settingsRef.current.trade) update('trade', true); }, [ecoOpen, engine, update]);
  const enableNews = useCallback(() => update('news', true), [update]);

  // ── Tastatur ──
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const e = engineRef.current;
      // auch in Auswahllisten und Textfeldern nicht (dort springt ein Buchstabe zur passenden Option)
      const t = ev.target;
      if (!e || t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement
        || (t instanceof HTMLElement && t.isContentEditable) || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const s = settingsRef.current;
      const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
      if (k >= '1' && k <= '6') update('mode', MODES[+k - 1].key);
      else if (k === 'h') update('hud', !s.hud);
      else if (k === 'd') update('detect', !s.detect);
      else if (k === 'k') setContactsOpen((o) => !o);
      else if (k === 'l') update('layersOpen', !s.layersOpen);
      else if (k === 't') update('light', !s.light);
      else if (k === 'f') e.tracker.follow();
      else if (k === 'c') e.tracker.cockpit();
      else if (k === 'w') e.weatherHere();
      else if (k === 's') streetViewHere();
      else if (k === 'z') toggleTimeline();
      else if (k === 'g') e.tour.toggle();
      else if (k === 'm') e.measure.toggle();
      else if (k === 'o') { if (!s.space) update('space', true); e.space.overview(); }
      else if (k === 'a') setAlertsOpen((o) => !o);
      else if (k === 'b') setMilOpen((o) => !o);
      else if (k === 'e') setEcoOpen((o) => !o);
      else if (k === 'p') setNewsOpen((o) => !o);
      else if (k === 'n') e.northUp();
      else if (k === 'r') e.resetView();
      else if (k === '/') searchRef.current?.focus();
      else if (k === '?') setHelpOpen((o) => !o);
      else if (k === '`' || k === '^') e.toggleFps();
      else if (k === 'Escape') {
        if (helpRef.current) setHelpOpen(false);
        else if (e.measure.active) e.measure.stop();
        else if (e.tour.active) e.tour.stop();
        else e.tracker.escape();
      }
      else return;
      ev.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [update, toggleTimeline, streetViewHere]);

  const modeName = MODES.find((m) => m.key === settings.mode)?.name ?? '';
  const inCockpit = track.mode === 'cockpit';

  return (
    <>
      <div id="globe" ref={globeRef} />
      <canvas id="detect" ref={detectRef} aria-hidden="true" />

      <Hud engine={engine} modeName={modeName} target={track.mode === 'follow' ? track.info?.title ?? null : null} sources={sources} />
      <Cockpit active={inCockpit} title={track.info?.title ?? ''} frameRef={cockpitFrame} />

      <header id="topbar">
        <button className={`tb-btn${settings.layersOpen ? ' on' : ''}`} id="btn-layers" title={tr('Ebenen (L)', 'Layers (L)')} aria-label={tr('Ebenen', 'Layers')} onClick={() => update('layersOpen', !settings.layersOpen)}>
          <svg viewBox="0 0 24 24" width="18" height="18"><path d="M12 3 2 8l10 5 10-5-10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>
        </button>
        <Search engine={engine} inputRef={searchRef} />
        <button className={`tb-btn${milOpen ? ' on' : ''}`} id="btn-mil" title={tr('Militär und Konflikte (B)', 'Military and conflicts (B)')} onClick={() => setMilOpen((o) => !o)}>{tr('MILITÄR', 'MILITARY')}</button>
        <button className={`tb-btn${ecoOpen ? ' on' : ''}`} id="btn-eco" title={tr('Wirtschaft und Handel (E)', 'Economy and trade (E)')} onClick={() => setEcoOpen((o) => !o)}>{tr('WIRTSCHAFT', 'ECONOMY')}</button>
        <button className={`tb-btn${newsOpen ? ' on' : ''}`} id="btn-news" title={tr('Nachrichten am Ort des Geschehens (P)', 'News where it happens (P)')} onClick={() => setNewsOpen((o) => !o)}>{tr('NACHRICHTEN', 'NEWS')}</button>
        <button className={`tb-btn${alertsOpen ? ' on' : ''}`} id="btn-alerts" title={tr('Alarme (A)', 'Alerts (A)')} onClick={() => setAlertsOpen((o) => !o)}>
          {tr('ALARM', 'ALERTS')}{unread > 0 && <span className="badge" title={tr('Neue Meldungen seit dem letzten Öffnen', 'New alerts since last opened')}>{unread}</span>}
        </button>
        <ToolsMenu
          presets={PRESETS} current={currentPreset} onPreset={applyPreset}
          tools={[
            { key: 'contacts', name: tr('Kontakte im Umkreis', 'Nearby contacts'), kbd: 'K', on: contactsOpen, run: () => setContactsOpen((o) => !o) },
            { key: 'time', name: tr('Zeitreise', 'Time travel'), kbd: 'Z', on: Boolean(timeline?.open), run: toggleTimeline },
            { key: 'tour', name: tr('Tour zu spannenden Orten', 'Tour of interesting places'), kbd: 'G', on: tour.active, run: () => engineRef.current?.tour.toggle() },
            { key: 'measure', name: tr('Entfernung messen', 'Measure distance'), kbd: 'M', on: Boolean(measure?.active), run: () => engineRef.current?.measure.toggle() },
            {
              key: 'space', name: tr('Sonnensystem', 'Solar system'), kbd: 'O', on: Boolean(space?.engaged),
              run: () => { if (!settingsRef.current.space) update('space', true); engineRef.current?.space.overview(); },
            },
            { key: 'mil', name: tr('Militär & Konflikte', 'Military & conflicts'), kbd: 'B', on: milOpen, run: () => setMilOpen((o) => !o) },
            { key: 'eco', name: tr('Wirtschaft & Handel', 'Economy & trade'), kbd: 'E', on: ecoOpen, run: () => setEcoOpen((o) => !o) },
            { key: 'news', name: tr('Nachrichten', 'News'), kbd: 'P', on: newsOpen, run: () => setNewsOpen((o) => !o) },
            { key: 'alerts', name: tr('Alarme', 'Alerts'), kbd: 'A', on: alertsOpen, badge: unread, run: () => setAlertsOpen((o) => !o) },
            { key: 'weather', name: tr('Wetter an der Bildmitte', 'Weather at screen center'), kbd: 'W', run: () => engineRef.current?.weatherHere() },
            { key: 'streetview', name: tr('Street View an der Bildmitte', 'Street View at screen center'), kbd: 'S', run: streetViewHere },
            { key: 'share', name: tr('Link zur Ansicht kopieren', 'Copy link to this view'), run: share },
            { key: 'help', name: tr('Tastenkürzel', 'Keyboard shortcuts'), kbd: '?', run: () => setHelpOpen(true) },
            { key: 'setup', name: tr('Einrichtung: Zugänge & Schlüssel', 'Setup: accounts & keys'), run: () => { window.location.href = '/setup'; } },
          ]}
        />
        <button className="tb-btn" id="btn-lang" lang={lang === 'de' ? 'en' : 'de'}
          title={lang === 'de' ? 'Switch to English' : 'Auf Deutsch umschalten'}
          onClick={() => setLang(lang === 'de' ? 'en' : 'de')}>
          {lang === 'de' ? 'EN' : 'DE'}
        </button>
      </header>

      <LayersPanel
        cfg={cfg} settings={settings} update={update} engine={engine} radar={radar} overlayInfo={overlayInfo}
        onRadarPlay={(on) => engineRef.current?.playRadar(on)} satActive={satActive} onSatGroup={setSatGroup}
        onIss={() => { if (!settings.sats) update('sats', true); engineRef.current?.findIss(); setSatActive([...(engineRef.current?.layers.sats.state.active ?? [])]); }}
      />

      <InfoPanel
        track={track}
        onFollow={() => engineRef.current?.tracker.follow()}
        onCockpit={() => engineRef.current?.tracker.cockpit()}
        onClose={() => engineRef.current?.tracker.close()}
        onSelect={(layer, id) => engineRef.current?.tracker.select(layer, id, { fly: true })}
        passes={engine ? { compute: engine.satPasses, center: () => engine.hud.center() } : null}
      />

      {contactsOpen && <ContactsPanel engine={engine} onPick={(c) => engineRef.current?.tracker.select(c.layer, c.id, { fly: true })} />}
      {ecoOpen && (
        <EconomyPanel engine={engine} settings={settings} update={update} onClose={() => setEcoOpen(false)}
          onPick={(code) => engineRef.current?.tracker.select('trade', code, { fly: true })}
          onSelect={(layer, id) => engineRef.current?.tracker.select(layer, id, { fly: true })} />
      )}
      {milOpen && (
        <MilitaryPanel engine={engine} settings={settings} update={update} onClose={() => setMilOpen(false)}
          onPick={(layer, id) => engineRef.current?.tracker.select(layer, id, { fly: true })} />
      )}
      {newsOpen && (
        <NewsPanel engine={engine} layerOn={settings.news} onEnable={enableNews} onClose={() => setNewsOpen(false)}
          onPick={(id) => engineRef.current?.tracker.select('news', id, { fly: true })} />
      )}
      {settings.choro !== 'off' && <ChoroLegend engine={engine} onClose={() => update('choro', 'off')} />}
      {alertsOpen && alertRules && (
        <AlertsPanel rules={alertRules} onChange={changeRules} history={alertLog} onClose={() => setAlertsOpen(false)}
          onRegionFromView={() => { const e = engineRef.current; if (e) changeRules({ milRegion: e.viewRect() }); }} />
      )}
      <AlertStack alerts={alerts} onShow={showAlert} onDismiss={(id) => setAlerts((prev) => prev.filter((x) => x.id !== id))} />
      <TourBanner tour={tour} onStop={() => engineRef.current?.tour.stop()} />
      {timeline?.open && (
        <TimelineBar
          tl={timeline}
          onSeek={(t) => engineRef.current?.timeline.seek(t)}
          onPlay={(on) => engineRef.current?.timeline.play(on)}
          onSpeed={(x) => engineRef.current?.timeline.setSpeed(x)}
          onLive={() => engineRef.current?.timeline.live()}
          onClose={() => engineRef.current?.timeline.close()}
        />
      )}
      {space && !timeline?.open && engine && <SpaceBar s={space} api={engine.space} />}
      {measure?.active && <MeasurePanel m={measure} onClear={() => engineRef.current?.measure.clear()} onStop={() => engineRef.current?.measure.stop()} />}

      <nav id="modebar" aria-label={tr('Bildmodus', 'Image mode')}>
        {MODES.map((m, i) => (
          <button key={m.key} className={settings.mode === m.key ? 'on' : ''} onClick={() => update('mode', m.key)}><b>{i + 1}</b>{m.name}</button>
        ))}
      </nav>

      {tip && !inCockpit && <div id="tooltip" style={{ left: tip.x, top: tip.y }}>{tip.title}<small>{tip.kind}</small></div>}
      {offline && <div id="offline" role="alert">{tr('Keine Verbindung zum WUW-Server – läuft „npm run dev“ noch? Live-Daten sind angehalten.', 'No connection to the WUW server – is “npm run dev” still running? Live data is paused.')}</div>}
      <div id="toast" className={toast ? '' : 'hidden'} role="status">{toast}</div>
      {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} gpu={engine?.gpu} />}

      <div id="boot" className={bootError ? 'error' : engine ? 'gone' : ''}>{bootError ?? tr('WHATS UP WORLD WIRD GESTARTET …', 'WHATS UP WORLD IS STARTING …')}</div>
    </>
  );
}
