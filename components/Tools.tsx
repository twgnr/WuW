'use client';

// Werkzeuge rund um den Globus: Zeitreise-Leiste, Alarme (Liste und Regeln), Tour-Anzeige,
// Messwerkzeug und die Überflüge eines Satelliten.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Alert, AlertRules, MeasureState, Pass, TimelineState, TourState } from './types';
import { MIL_CATS } from '@/lib/globe/miltypes';
import { LOCALE, num, tr } from '@/lib/i18n';

// Arten, die man als Militär-Alarm beobachten kann (ohne „Sonstige“)
const geo = (v: number, pos: string, neg: string) => `${num(Math.abs(v), 1)}° ${v < 0 ? neg : pos}`;
const WATCH_CATS = Object.entries(MIL_CATS as Record<string, { name: string; color: string }>).filter(([k]) => k !== 'other');

const SPEEDS = [1, 10, 60, 300, 900];
const DIRS = ['N', tr('NO', 'NE'), tr('O', 'E'), tr('SO', 'SE'), 'S', 'SW', 'W', 'NW'];
const EAST = tr('O', 'E');
const dir8 = (deg: number) => DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
const pad3 = (n: number) => String(Math.round(((n % 360) + 360) % 360)).padStart(3, '0');
function fmtDist(m: number) {
  if (m >= 100_000) return `${Math.round(m / 1000).toLocaleString(LOCALE)} km`;
  if (m >= 1000) return `${num(m / 1000, 1)} km`;
  return `${Math.round(m)} m`;
}
function ago(ms: number) {
  const m = Math.round(ms / 60_000);
  if (m < 1) return tr('gerade eben', 'just now');
  if (m < 60) return tr(`vor ${m} min`, `${m} min ago`);
  const h = Math.floor(m / 60);
  return tr(`vor ${h} h ${String(m % 60).padStart(2, '0')} min`, `${h} h ${String(m % 60).padStart(2, '0')} min ago`);
}

// ── Zeitreise ──
export function TimelineBar({ tl, onSeek, onPlay, onSpeed, onLive, onClose }: {
  tl: TimelineState;
  onSeek: (t: number) => void;
  onPlay: (on: boolean) => void;
  onSpeed: (x: number) => void;
  onLive: () => void;
  onClose: () => void;
}) {
  // Während des Ziehens den Regler selbst führen, erst beim Loslassen springen
  const [drag, setDrag] = useState<number | null>(null);
  const from = tl.from ?? tl.to - 3600_000;
  const t = drag ?? (tl.live ? tl.to : tl.t);
  const span = Math.max(1, tl.to - from);
  const when = new Date(t);
  const label = tl.live ? 'LIVE' : when.toLocaleString(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return (
    <div id="timeline" role="group" aria-label={tr('Zeitreise', 'Time travel')}>
      <div className="tl-row">
        <b className={`tl-time${tl.live ? ' live' : ''}`}>{label}</b>
        {!tl.live && <span className="dim">{ago(tl.to - t)}</span>}
        <span className="tl-spacer" />
        <button onClick={() => onPlay(!tl.playing)} disabled={!tl.frames} title={tr('Abspielen / Anhalten', 'Play / pause')}>{tl.playing ? '❚❚' : '▶'}</button>
        <select value={tl.speed} onChange={(e) => onSpeed(Number(e.target.value))} title={tr('Geschwindigkeit', 'Speed')}>
          {SPEEDS.map((x) => <option key={x} value={x}>{x}×</option>)}
        </select>
        <button className={tl.live ? 'on' : ''} onClick={onLive} title={tr('Zurück zur Gegenwart', 'Back to the present')}>LIVE</button>
        <button onClick={onClose} aria-label={tr('Zeitreise schließen', 'Close time travel')} title={tr('Schließen (Z)', 'Close (Z)')}>✕</button>
      </div>
      <input
        type="range" min={from} max={tl.to} step={1000} value={Math.min(tl.to, Math.max(from, t))}
        disabled={!tl.frames}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={() => { if (drag != null) { onSeek(drag); setDrag(null); } }}
        onKeyUp={() => { if (drag != null) { onSeek(drag); setDrag(null); } }}
        aria-label={tr('Zeitpunkt', 'Point in time')}
      />
      <div className="tl-row dim">
        <span>{tl.frames ? tr(`Aufzeichnung seit ${new Date(from).toLocaleString(LOCALE, { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · ${tl.frames} Schnappschüsse`, `Recording since ${new Date(from).toLocaleString(LOCALE, { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · ${tl.frames} snapshots`) : ''}</span>
        <span className="tl-spacer" />
        <span>{tl.loading ? tr('lädt …', 'loading …') : tl.error ?? `${((t - from) / span * 100).toFixed(0)} %`}</span>
      </div>
      <p className="note">{tr('Flüge, Schiffe, Satelliten, Beben, Brände, Wolken und Tag/Nacht folgen dem Zeitpunkt. Radar, Wind und Webcams bleiben live.', 'Flights, ships, satellites, quakes, fires, clouds and day/night follow the selected time. Radar, wind and webcams stay live.')}</p>
    </div>
  );
}

// ── Alarme ──
export function AlertStack({ alerts, onShow, onDismiss }: { alerts: Alert[]; onShow: (a: Alert) => void; onDismiss: (id: string) => void }) {
  if (!alerts.length) return null;
  return (
    <div id="alerts" aria-live="assertive">
      {alerts.slice(0, 4).map((a) => (
        <div key={a.id} className={`alert ${a.level}`}>
          <div><b>{a.title}</b><small>{a.text}</small></div>
          {a.layer && <button onClick={() => onShow(a)}>{tr('ZEIGEN', 'SHOW')}</button>}
          <button onClick={() => onDismiss(a.id)} aria-label={tr('Meldung schließen', 'Dismiss alert')}>✕</button>
        </div>
      ))}
    </div>
  );
}

export function AlertsPanel({ rules, onChange, history, onClose, onRegionFromView }: {
  rules: AlertRules; onChange: (r: Partial<AlertRules>) => void; history: Alert[]; onClose: () => void;
  /** Militär-Alarme auf den gerade sichtbaren Ausschnitt beschränken */
  onRegionFromView: () => void;
}) {
  const [cs, setCs] = useState(rules.callsigns);
  const [mc, setMc] = useState(rules.milCountries);
  const cats = rules.milCats ?? [];
  const reg = rules.milRegion;
  const box = (k: keyof AlertRules, label: string) => (
    <label className="row"><input type="checkbox" checked={Boolean(rules[k])} onChange={(e) => onChange({ [k]: e.target.checked })} /> {label}</label>
  );
  return (
    <aside id="panel-alerts" className="panel">
      <h2>{tr('Alarme', 'Alerts')} <button className="x" onClick={onClose} aria-label={tr('Schließen', 'Close')}>✕</button></h2>
      <label className="row">
        <input type="checkbox" checked={rules.quake != null} onChange={(e) => onChange({ quake: e.target.checked ? 6 : null })} /> {tr('Erdbeben ab M', 'Earthquakes from M')}
        <input type="number" min={3} max={9} step={0.5} value={rules.quake ?? 6} disabled={rules.quake == null}
          onChange={(e) => onChange({ quake: Number(e.target.value) })} style={{ width: 56, marginLeft: 6 }} />
      </label>
      {box('emergency', tr('Notfall-Squawk (7500, 7600, 7700)', 'Emergency squawk (7500, 7600, 7700)'))}
      {box('launch', tr('Raketenstart in 15 min / Übertragung', 'Rocket launch in 15 min / livestream'))}
      {box('tsunami', tr('Tsunami-Warnung', 'Tsunami warning'))}
      {box('storm', tr('Neuer Tropensturm', 'New tropical storm'))}
      {box('volcano', tr('Neuer Vulkanausbruch', 'New volcanic eruption'))}
      <label className="row">
        <input type="checkbox" checked={rules.dwd != null} onChange={(e) => onChange({ dwd: e.target.checked ? 3 : null })} /> {tr('DWD-Warnung ab Stufe', 'DWD warning from level')}
        <select value={rules.dwd ?? 3} disabled={rules.dwd == null} onChange={(e) => onChange({ dwd: Number(e.target.value) })} style={{ marginLeft: 6 }}>
          <option value={2}>{tr('2 – markant', '2 – significant')}</option>
          <option value={3}>{tr('3 – Unwetter', '3 – severe')}</option>
          <option value={4}>{tr('4 – extrem', '4 – extreme')}</option>
        </select>
      </label>
      {box('nina', tr('Bevölkerungsschutz: hohe Gefahr (NINA)', 'Civil protection: high danger (NINA)'))}
      {box('spacewx', tr('Weltraumwetter: Flare ab M5, Sturm ab G3, CME Richtung Erde', 'Space weather: flare from M5, storm from G3, Earth-directed CME'))}
      <label className="row">
        <input type="checkbox" checked={rules.conflict != null} onChange={(e) => onChange({ conflict: e.target.checked ? 10 : null })} /> {tr('Neues Kampfgebiet ab', 'New combat area from')}
        <input type="number" min={2} max={100} step={1} value={rules.conflict ?? 10} disabled={rules.conflict == null}
          onChange={(e) => onChange({ conflict: Number(e.target.value) })} style={{ width: 56, margin: '0 6px' }} /> {tr('Meldungen', 'reports')}
      </label>
      <label className="col">
        {tr('Flüge beobachten', 'Watch flights')} <small className="dim">{tr('Rufzeichen oder Anfang, mit Komma getrennt', 'callsigns or prefixes, comma-separated')}</small>
        <input type="text" value={cs} placeholder={tr('z. B. DLH400, AFR', 'e.g. DLH400, AFR')} onChange={(e) => setCs(e.target.value)}
          onBlur={() => onChange({ callsigns: cs })} onKeyDown={(e) => { if (e.key === 'Enter') onChange({ callsigns: cs }); }} />
      </label>
      <h2>{tr('Militärflüge beobachten', 'Watch military flights')}</h2>
      <label className="col">
        {tr('Länder', 'Countries')} <small className="dim">{tr('Ländercodes, z. B. RU, CN, IR', 'country codes, e.g. RU, CN, IR')}</small>
        <input type="text" value={mc} placeholder={tr('z. B. RU, BY', 'e.g. RU, BY')} onChange={(e) => setMc(e.target.value)}
          onBlur={() => onChange({ milCountries: mc })} onKeyDown={(e) => { if (e.key === 'Enter') onChange({ milCountries: mc }); }} />
      </label>
      <div className="alert-cats">
        {WATCH_CATS.map(([k, c]) => (
          <label key={k} className="row">
            <input type="checkbox" checked={cats.includes(k)} onChange={(e) => onChange({ milCats: e.target.checked ? [...cats, k] : cats.filter((x) => x !== k) })} />
            <span className="sw" style={{ '--c': c.color } as CSSProperties} />{c.name}
          </label>
        ))}
      </div>
      <div className="alert-region">
        <span>Region: {reg ? <b>{geo(reg[1], 'N', 'S')} {tr('bis', 'to')} {geo(reg[3], 'N', 'S')}, {geo(reg[0], EAST, 'W')} {tr('bis', 'to')} {geo(reg[2], EAST, 'W')}</b> : <b>{tr('überall', 'everywhere')}</b>}</span>
        <button onClick={onRegionFromView}>{tr('AKTUELLE ANSICHT', 'CURRENT VIEW')}</button>
        {reg && <button onClick={() => onChange({ milRegion: null })}>{tr('ÜBERALL', 'EVERYWHERE')}</button>}
      </div>
      <h2>{tr('Bei einer Meldung', 'On an alert')}</h2>
      {box('popup', tr('Oben einblenden (30 s; sonst nur Zahl am ALARM-Knopf)', 'Show at the top (30 s; otherwise only a count on the ALERTS button)'))}
      {box('fly', tr('Sofort dorthin fliegen', 'Fly there immediately'))}
      {box('notify', tr('Systembenachrichtigung, wenn das Fenster im Hintergrund ist', 'System notification when the window is in the background'))}
      <h2>{tr('Letzte Meldungen', 'Recent alerts')}</h2>
      <ol className="alert-log">
        {history.length === 0 && <li className="dim">{tr('Noch keine.', 'None yet.')}</li>}
        {history.slice(0, 12).map((a) => (
          <li key={a.id}><b className={a.level}>{a.title}</b> {a.text} <small className="dim">{new Date(a.time).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}</small></li>
        ))}
      </ol>
    </aside>
  );
}

// ── Tour ──
export function TourBanner({ tour, onStop }: { tour: TourState; onStop: () => void }) {
  if (!tour.active) return null;
  return (
    <div id="tour-banner" role="status">
      <span className="dim">TOUR {tour.index}/{tour.total}</span>
      <b>{tour.why}</b>
      <span>{tour.title}</span>
      <button onClick={onStop}>{tr('BEENDEN', 'STOP')} <kbd>G</kbd></button>
    </div>
  );
}

// ── Messen ──
export function MeasurePanel({ m, onClear, onStop }: { m: NonNullable<MeasureState>; onClear: () => void; onStop: () => void }) {
  return (
    <div id="measure" role="status">
      <div className="tl-row">
        <b>{tr('MESSEN', 'MEASURE')}</b>
        <span>{m.points < 2 ? tr('Punkte auf dem Globus anklicken', 'Click points on the globe') : `${tr('Gesamt', 'Total')} ${fmtDist(m.total)}`}</span>
        <span className="tl-spacer" />
        <button onClick={onClear} disabled={!m.points}>{tr('LEEREN', 'CLEAR')}</button>
        <button onClick={onStop}>{tr('FERTIG', 'DONE')} <kbd>M</kbd></button>
      </div>
      {m.segments.length > 0 && (
        <ol>
          {m.segments.map((s, i) => (
            <li key={i}><span className="dim">{i + 1}.</span> {fmtDist(s.dist)} <span className="dim">{tr('Kurs', 'Heading')}</span> {pad3(s.brg)}° ({dir8(s.brg)})</li>
          ))}
        </ol>
      )}
    </div>
  );
}

// ── Überflüge eines Satelliten ──
export function Passes({ id, name, compute, fallback }: {
  id: string; name: string;
  compute: (id: string, lat: number, lon: number) => Pass[];
  fallback: () => { lat: number; lon: number };
}) {
  const [where, setWhere] = useState<{ lat: number; lon: number; how: string } | null>(null);
  const [list, setList] = useState<Pass[] | null>(null);
  const [busy, setBusy] = useState(false);

  // Aktueller Satellit: Ergebnisse einer Berechnung für einen vorher gewählten werden verworfen
  // (die Standortabfrage kann mehrere Sekunden dauern).
  const current = useRef(id);
  useEffect(() => { current.current = id; setList(null); setWhere(null); setBusy(false); }, [id]);

  const run = (forId: string, lat: number, lon: number, how: string) => {
    if (current.current !== forId) return;
    setWhere({ lat, lon, how });
    // Rechnen im nächsten Bild, damit „wird berechnet“ zu sehen ist
    setTimeout(() => {
      if (current.current !== forId) return;
      setList(compute(forId, lat, lon));
      setBusy(false);
    }, 30);
  };
  const start = (useGps: boolean) => {
    const forId = id;
    setBusy(true);
    if (useGps && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (p) => run(forId, p.coords.latitude, p.coords.longitude, tr('Eigener Standort', 'Your location')),
        () => { const c = fallback(); run(forId, c.lat, c.lon, tr('Bildmitte (Standort nicht freigegeben)', 'Screen center (location not shared)')); },
        { timeout: 8000, maximumAge: 600_000 },
      );
    } else { const c = fallback(); run(forId, c.lat, c.lon, tr('Bildmitte', 'Screen center')); }
  };

  return (
    <section className="passes">
      <h4>{tr('Überflüge', 'Passes')} {name && <small>{name}</small>}</h4>
      {!list && (
        <div className="info-actions">
          <button onClick={() => start(true)} disabled={busy}>{tr('MEIN STANDORT', 'MY LOCATION')}</button>
          <button onClick={() => start(false)} disabled={busy}>{tr('BILDMITTE', 'SCREEN CENTER')}</button>
          {busy && <span className="dim">{tr('wird berechnet …', 'computing …')}</span>}
        </div>
      )}
      {list && where && (
        <>
          <div className="dim">{where.how}: {where.lat.toFixed(2)}, {where.lon.toFixed(2)} · {tr('nächste 4 Tage, ab 10° Höhe', 'next 4 days, above 10° elevation')}</div>
          {list.length === 0 && <div className="dim">{tr('Kein Überflug in den nächsten vier Tagen.', 'No pass in the next four days.')}</div>}
          <ol>
            {list.map((p) => (
              <li key={p.start} className={p.visible ? 'vis' : ''}>
                <b>{new Date(p.start).toLocaleString(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</b>
                {' '}{Math.round((p.end - p.start) / 60_000)} min · max. {p.maxEl}° · {dir8(p.startAz)} → {dir8(p.endAz)}
                {p.visible && <span className="tag">{tr('SICHTBAR', 'VISIBLE')}</span>}
              </li>
            ))}
          </ol>
          <div className="dim">{tr('„Sichtbar“: Satellit im Sonnenlicht, während es am Boden dunkel ist.', '“Visible”: satellite in sunlight while it is dark on the ground.')}</div>
          <button className="link" onClick={() => { setList(null); setWhere(null); }}>{tr('neu berechnen', 'recompute')}</button>
        </>
      )}
    </section>
  );
}
