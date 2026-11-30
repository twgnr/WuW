'use client';

// Leiste für das Sonnensystem: erscheint, sobald sich die Kamera weit genug von der Erde entfernt.
// Fokus wählen (oder per Klick auf ein Objekt im Globus), Fokus lösen, Zeitraffer, Sichtbarkeit.
import type { CSSProperties } from 'react';
import type { SpaceState } from './types';
import { LOCALE, num, tr } from '@/lib/i18n';

const RATES: [number, string, string][] = [
  [0, '❚❚', tr('Anhalten', 'Pause')],
  [1, '×1', tr('Echtzeit', 'Real time')],
  [3600, '1 h/s', tr('Eine Stunde pro Sekunde', 'One hour per second')],
  [86400, tr('1 Tag/s', '1 day/s'), tr('Ein Tag pro Sekunde', 'One day per second')],
  [604800, tr('1 Wo/s', '1 wk/s'), tr('Eine Woche pro Sekunde', 'One week per second')],
  [2629800, tr('1 Mon/s', '1 mo/s'), tr('Ein Monat pro Sekunde', 'One month per second')],
  [31557600, tr('1 J/s', '1 yr/s'), tr('Ein Jahr pro Sekunde', 'One year per second')],
];

type SpaceApi = {
  overview: () => void; focus: (id: string) => void; home: () => void; free: () => void;
  rate: (r: number) => void; now: () => void; show: (key: string, on: boolean) => void; majors: () => [string, string][];
  sunChannel: (ch: string) => void;
  /** Objekt auswählen (Infoleiste) und hinfliegen; ohne: nur hinfliegen. */
  select?: (id: string) => void;
};

// Nahe Vorbeiflüge an der Erde (lib/globe/layers/space.js → neoUi). id: Objekt im Sonnensystem oder null.
type NeoBrief = { id: string | null; name: string; t: number; ld: number; km: number; v: number; moon: boolean; size: string | null };
type NeoUi = { list: NeoBrief[]; closest: NeoBrief | null; total: number; upcoming: number; moon: number; loading: boolean; error: string | null };

const ldFmt = (ld: number) => ld.toLocaleString(LOCALE, { maximumFractionDigits: ld < 1 ? 2 : 1 });
const dayFmt = (t: number) => new Date(t).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit' });
const neoTitle = (a: NeoBrief) =>
  `${a.name}: ${new Date(a.t).toLocaleString(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`
  + ` · ${ldFmt(a.ld)} ${tr('Mondentfernungen', 'lunar distances')} (${a.km.toLocaleString(LOCALE)} km) · ${a.v.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} km/s`
  + `${a.size ? ` · ${tr('Größe', 'Size')} ${a.size}` : ''}${a.id ? '' : tr(' · nicht im Datensatz', ' · not in dataset')}`;

function NeoRow({ neo, api }: { neo: NeoUi; api: SpaceApi }) {
  if (!neo.list.length && !neo.loading && !neo.error) return null;
  const go = (id: string) => (api.select ?? api.focus)(id);
  const inList = neo.closest && neo.list.some((a) => a.name === neo.closest!.name && a.t === neo.closest!.t);
  const entry = (a: NeoBrief) => {
    const body = <>{a.name} <small className="dim">{dayFmt(a.t)} · {ldFmt(a.ld)} LD</small></>;
    const style: CSSProperties | undefined = a.moon ? { color: 'var(--danger)' } : undefined;
    return a.id
      ? <button key={`${a.name}:${a.t}`} style={style} onClick={() => go(a.id!)} title={neoTitle(a)}>{body}</button>
      : <span key={`${a.name}:${a.t}`} style={style} title={neoTitle(a)}>{body}</span>;
  };
  return (
    <div className="sb-row">
      <span className="dim" title={tr('Asteroiden, die in den nächsten 60 Tagen näher als 0,05 AE (rund 19 Mondentfernungen) an der Erde vorbeifliegen. LD = Mondentfernung, im Mittel 384.400 km. Quelle: NASA/JPL Close-Approach Data', 'Asteroids passing Earth closer than 0.05 AU (about 19 lunar distances) in the next 60 days. LD = lunar distance, 384,400 km on average. Source: NASA/JPL Close-Approach Data')}>
        {tr('Nahe Vorbeiflüge:', 'Close approaches:')}
      </span>
      {neo.loading && <span className="dim">{tr('lädt …', 'loading …')}</span>}
      {neo.list.map(entry)}
      <span className="tl-spacer" />
      <span className="dim">
        {neo.upcoming} {tr('in 60 Tagen', 'in 60 days')}
        {neo.moon > 0 && <span style={{ color: 'var(--danger)' }}> · {neo.moon} {tr('innerhalb der Mondentfernung', 'within lunar distance')}</span>}
        {neo.closest && !inList && <> · {tr('engster:', 'closest:')} <span title={neoTitle(neo.closest)}>{neo.closest.name} {dayFmt(neo.closest.t)} ({ldFmt(neo.closest.ld)} LD)</span></>}
      </span>
      {neo.error && <span className="dim" title={neo.error}>{tr('· teilweise nicht verfügbar', '· partly unavailable')}</span>}
    </div>
  );
}

export function SpaceBar({ s, api }: { s: NonNullable<SpaceState>; api: SpaceApi }) {
  // neo kommt von der Ebene mit, steht aber (noch) nicht im gemeinsamen Typ SpaceState
  const neo = (s as NonNullable<SpaceState> & { neo?: NeoUi }).neo;
  const majors = api.majors();
  const inList = majors.some(([id]) => id === s.focusId);
  const live = s.rate === 1 && Math.abs(Date.now() - s.time) < 60_000;
  const box = (key: keyof typeof s.show, label: string, color: string, n?: number) => (
    <label>
      <input type="checkbox" checked={s.show[key]} onChange={(e) => api.show(key, e.target.checked)} />
      <span className="sw" style={{ '--c': color } as CSSProperties} />{label}{n ? <small className="dim"> {n.toLocaleString(LOCALE)}</small> : null}
    </label>
  );
  return (
    <div id="spacebar" role="group" aria-label={tr('Sonnensystem', 'Solar system')}>
      <div className="sb-row">
        <span className="sb-title">{tr('SONNENSYSTEM', 'SOLAR SYSTEM')}</span>
        <span className="sb-time">
          {new Date(s.time).toLocaleString(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
        </span>
        <span className="dim">{live ? tr('· jetzt', '· now') : ''}</span>
        <span className="tl-spacer" />
        <span className="dim">{tr('Fokus:', 'Focus:')}</span>
        <select value={s.free ? '' : inList ? s.focusId ?? '' : '·'} onChange={(e) => { if (e.target.value && e.target.value !== '·') api.focus(e.target.value); }}
          title={tr('Kamera auf dieses Objekt richten (oder ein Objekt im Globus anklicken)', 'Point the camera at this object (or click an object on the globe)')}>
          {s.free && <option value="">{tr('frei', 'free')}</option>}
          {!s.free && !inList && <option value="·">{s.focus}</option>}
          {majors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <button className={s.free ? 'on' : ''} onClick={api.free} disabled={!s.engaged} title={tr('Fokus lösen: die Kamera bleibt, wo sie ist, und folgt keinem Objekt mehr', 'Release focus: the camera stays where it is and no longer follows an object')}>{tr('FREI', 'FREE')}</button>
        <button onClick={api.overview} title={tr('Draufsicht bis zur Saturnbahn', 'Top-down view out to the orbit of Saturn')}>{tr('ÜBERSICHT', 'OVERVIEW')}</button>
        <button onClick={api.home} disabled={!s.engaged} title={tr('Zurück zur Erde', 'Back to Earth')}>{tr('ZUR ERDE', 'TO EARTH')}</button>
      </div>
      {!s.replay && (
        <div className="sb-row">
          <span className="dim">{tr('Zeit:', 'Time:')}</span>
          {RATES.map(([r, label, title]) => (
            <button key={r} className={s.rate === r ? 'on' : ''} onClick={() => api.rate(r)} title={title}>{label}</button>
          ))}
          <button onClick={api.now} title={tr('Zurück zur aktuellen Zeit, Echtzeit', 'Back to the current time, real time')}>{tr('JETZT', 'NOW')}</button>
        </div>
      )}
      <div className="sb-row">
        {box('sun', tr('Sonne:', 'Sun:'), '#ffd45a')}
        <select value={s.sun.channel} onChange={(e) => api.sunChannel(e.target.value)} title={tr('Aktuelles Bild des Solar Dynamics Observatory (NASA) auf der Seite zur Erde', 'Latest Solar Dynamics Observatory (NASA) image on the Earth-facing side')}>
          {s.sun.channels.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
        </select>
        <span className="dim">
          {tr('Röntgen', 'X-ray')} {s.sun.xray ?? '–'} · Kp {s.sun.kp != null ? num(s.sun.kp, 1) : '–'}{s.sun.g ? ` (G${s.sun.g})` : ''}
          {s.sun.regions != null ? tr(` · ${s.sun.regions} aktive Regionen`, ` · ${s.sun.regions} active regions`) : ''}
          {tr(` · ${s.sun.cmes} CMEs unterwegs`, ` · ${s.sun.cmes} CMEs in transit`)}
        </span>
        {s.sun.cmesEarth > 0 && <span style={{ color: 'var(--danger)' }}>· {s.sun.cmesEarth} {tr('Richtung Erde', 'Earth-directed')}</span>}
      </div>
      <div className="sb-row">
        {box('bodies', tr('Asteroiden', 'Asteroids'), '#c4b393', s.counts.bodies)}
        {box('comets', tr('Kometen', 'Comets'), '#66d9ff', s.counts.comets)}
        {box('craft', tr('Raumsonden', 'Spacecraft'), '#7cffb2', s.counts.craft)}
        {box('moons', tr('Monde', 'Moons'), '#e9d36b')}
        {box('orbits', tr('Planetenbahnen', 'Planet orbits'), '#5fa8ff')}
        <span className="tl-spacer" />
        <span className="dim" title={tr('Asteroiden und Kometen: Mehrkörper-Rechnung mit Sonne und allen Planeten (JPL-Ephemeriden 1950–2100). Ein ausgewähltes Objekt folgt der exakten Bahn von JPL Horizons.', 'Asteroids and comets: n-body integration with the Sun and all planets (JPL ephemerides 1950–2100). A selected object follows the exact JPL Horizons trajectory.')}>
          {tr('Bahnen:', 'Orbits:')} {s.orbits.error ? tr(`Zweikörper (${s.orbits.error})`, `two-body (${s.orbits.error})`)
            : s.orbits.mode === 'sync' ? tr(`Mehrkörper rechnet ${Math.round((s.orbits.progress ?? 0) * 100)} %`, `n-body computing ${Math.round((s.orbits.progress ?? 0) * 100)} %`)
              : s.orbits.mode === 'catching' ? tr(`Mehrkörper holt auf (${s.orbits.lag} Tage)`, `n-body catching up (${s.orbits.lag} days)`)
                : s.orbits.mode === 'nbody' ? tr('Sonne + 8 Planeten', 'Sun + 8 planets')
                  : s.orbits.mode === 'sun' ? tr('nur Sonne (außerhalb 1950–2100)', 'Sun only (outside 1950–2100)') : tr('Zweikörper', 'two-body')}
        </span>
        {s.loading && <span className="dim">{tr('lädt …', 'loading …')}</span>}
        {s.error && <span className="dim" title={s.error}>{tr('Teilweise nicht verfügbar', 'Partly unavailable')}</span>}
        <span className="dim"><span className="sw" style={{ '--c': '#ff6b6b' } as CSSProperties} /> {tr('gefährlich (PHA)', 'hazardous (PHA)')} <span className="sw" style={{ '--c': '#ffa94d' } as CSSProperties} /> {tr('erdnah', 'near-Earth')}</span>
      </div>
      {neo && <NeoRow neo={neo} api={api} />}
    </div>
  );
}
