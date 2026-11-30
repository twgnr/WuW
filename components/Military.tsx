'use client';

// Militär-Übersicht in vier Reitern:
//   Luft     – Militärflüge nach Land und Art (auch als Filter auf dem Globus), Kreisflüge, GPS-Störungen
//   Ukraine  – Frontverlauf mit Zeitachse seit 2022, Luftalarm je Oblast, Brände an der Front
//   Kämpfe   – Orte mit den meisten Kampfmeldungen (GDELT, mit Zugang auch ACLED)
//   Rüstung  – Militärausgaben als Länderfarben, Waffenhandel (UN Comtrade), Stützpunkte, Marineschiffe
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { MilitarySummary, Settings, TradePartner } from './types';
import { Flag } from './Flag';
import { store } from '@/lib/store';
import { LOCALE, tr } from '@/lib/i18n';

const swatch = (c: string) => ({ '--c': c }) as CSSProperties;
// Eingabe aus der Vorschlagsliste (oder eingefügt) statt getippt: sonst würde beim Tippen von
// „Guinea-Bissau“ schon bei „Guinea“ gewählt. Getippte Namen übernimmt Enter.
const pickedFromList = (e: { nativeEvent: Event }) => {
  const t = (e.nativeEvent as InputEvent).inputType;
  return !t || t === 'insertReplacementText' || t === 'insertFromPaste';
};
const KIND_COLORS: Record<string, string> = { war: '#ff3b3b', violence: '#ffa94d', acled: '#c77dff' };
const km2 = (v: number | undefined) => (v ? `${v.toLocaleString(LOCALE)} km²` : '–');
const day = (t: number) => new Date(t).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric' });
// Drehsinn der Kreisflüge kommt vom Server als „rechts“/„links“
const turnDir = (d: string) => (d === 'rechts' ? tr('rechtsherum', 'clockwise') : tr('linksherum', 'counterclockwise'));

type Series = { total: number; done: number; running: boolean; error: string | null; points: [number, number, number, number][] };

// Archivstände auf etwa einen je Woche ausdünnen (plus den neuesten)
function weekly(hist: [number, number][]) {
  const out: [number, number][] = [];
  for (const h of hist) if (!out.length || h[1] - out[out.length - 1][1] >= 7 * 86400_000) out.push(h);
  if (hist.length && out[out.length - 1][0] !== hist[hist.length - 1][0]) out.push(hist[hist.length - 1]);
  return out;
}

// Flächenverlauf: besetzte Fläche (gesamt) über die Zeit, Markierung beim gezeigten Stand
function AreaChart({ s, at, onPick }: { s: Series; at: number | null; onPick: (t: number) => void }) {
  const pts = s.points.map(([t, a, b]) => [t, a + b] as const);
  if (pts.length < 2) return null;
  const W = 300, H = 70;
  const t0 = pts[0][0], t1 = pts[pts.length - 1][0];
  const vals = pts.map((p) => p[1]);
  const lo = Math.min(...vals) * 0.98, hi = Math.max(...vals) * 1.02;
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * W;
  const y = (v: number) => H - ((v - lo) / (hi - lo || 1)) * H;
  const path = pts.map(([t, v], i) => `${i ? 'L' : 'M'}${x(t).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return (
    <svg className="front-chart" viewBox={`0 0 ${W} ${H + 14}`} role="img" aria-label={tr('Besetzte Fläche über die Zeit', 'Occupied area over time')}
      onClick={(e) => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); onPick(t0 + ((e.clientX - r.left) / r.width) * (t1 - t0)); }}>
      <path d={`${path} L${W},${H} L0,${H} Z`} fill="rgba(255,59,59,0.18)" />
      <path d={path} fill="none" stroke="#ff3b3b" strokeWidth="1.6" />
      {at != null && at >= t0 && <line x1={x(at)} x2={x(at)} y1={0} y2={H} stroke="#fff" strokeWidth="1" strokeDasharray="3 2" />}
      <text x="2" y="10" className="lbl">{Math.round(hi / 1000).toLocaleString(LOCALE)}{tr(' Tsd. km²', 'k km²')}</text>
      <text x="2" y={H - 3} className="lbl">{Math.round(lo / 1000).toLocaleString(LOCALE)}{tr(' Tsd.', 'k')}</text>
      <text x="0" y={H + 12} className="lbl">{new Date(t0).getFullYear()}</text>
      <text x={W} y={H + 12} className="lbl" textAnchor="end">{new Date(t1).getFullYear()}</text>
    </svg>
  );
}

function FrontTimeline({ engine, front }: { engine: any; front: MilitarySummary['front'] }) {
  const [hist, setHist] = useState<[number, number][] | null>(null);
  const [series, setSeries] = useState<Series | null>(null);
  const [idx, setIdx] = useState<number | null>(null); // null = aktueller Stand
  const [playing, setPlaying] = useState(false);
  const steps = useMemo(() => (hist ? weekly(hist) : []), [hist]);

  useEffect(() => { engine.layers.front.history().then(setHist).catch(() => setHist([])); }, [engine]);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const s: Series = await engine.layers.front.series();
        if (!alive) return;
        setSeries(s);
        // Nur nachfragen, solange der Server lädt. Fehlt danach noch etwas, ist ein Monat
        // dauerhaft gescheitert – weiteres Nachfragen würde ihn nur endlos neu anstoßen.
        if (s.running) timer = setTimeout(load, 5000);
      } catch { if (alive) timer = setTimeout(load, 15000); }
    };
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [engine]);

  const show = useCallback((i: number | null) => {
    setIdx(i);
    engine.layers.front.setFrame(i == null || i >= steps.length - 1 ? null : steps[i][0]);
  }, [engine, steps]);

  // Abspielen: eine Woche je Schritt, warten, solange ein Stand noch lädt
  const ref = useRef({ idx, front });
  ref.current = { idx, front };
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      const { idx: i, front: f } = ref.current;
      if (f?.loading) return;
      const next = (i ?? 0) + 1;
      if (next >= steps.length - 1) { setPlaying(false); show(null); return; }
      show(next);
    }, 1200);
    return () => clearInterval(timer);
  }, [playing, steps, show]);

  useEffect(() => () => { engine.layers.front.setFrame(null); }, [engine]); // beim Schließen zurück zum aktuellen Stand

  if (!steps.length) return <div className="dim">{hist ? tr('Archiv nicht verfügbar.', 'Archive unavailable.') : tr('Archiv wird geladen …', 'Loading archive …')}</div>;
  const cur = idx == null ? steps.length - 1 : idx;
  return (
    <div className="front-time">
      <div className="tl-row">
        <button onClick={() => { if (!playing && (idx == null || idx >= steps.length - 1)) show(0); setPlaying(!playing); }} title={tr('Wochenweise abspielen', 'Play week by week')}>{playing ? '❚❚' : '▶'}</button>
        <b>{front?.archive || idx != null ? day(steps[cur][1]) : tr('aktuell', 'current')}</b>
        {front?.loading && <span className="dim">{tr('lädt …', 'loading …')}</span>}
        <span className="tl-spacer" />
        <button className={idx == null ? 'on' : ''} onClick={() => { setPlaying(false); show(null); }}>{tr('AKTUELL', 'CURRENT')}</button>
      </div>
      <input type="range" min={0} max={steps.length - 1} value={cur} aria-label={tr('Stand der Front', 'Front line date')}
        onChange={(e) => setIdx(Number(e.target.value))}
        onPointerUp={(e) => show(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => show(Number((e.target as HTMLInputElement).value))} />
      {series && <AreaChart s={series} at={front?.t ?? null} onPick={(t) => {
        let best = 0;
        steps.forEach((s, i) => { if (Math.abs(s[1] - t) < Math.abs(steps[best][1] - t)) best = i; });
        setPlaying(false); show(best);
      }} />}
      {series && series.done < series.total && (
        <div className="dim">{tr(`Flächenverlauf wird aufgebaut: ${series.done} von ${series.total} Monaten`, `Building area history: ${series.done} of ${series.total} months`)}{series.error ? ` (${series.error})` : ''}</div>
      )}
    </div>
  );
}

type Update = <K extends keyof Settings>(key: K, value: Settings[K]) => void;
type Tab = 'luft' | 'ukraine' | 'kampf' | 'ruestung';
const TABS: [Tab, string][] = [['luft', tr('Luft', 'Air')], ['ukraine', 'Ukraine'], ['kampf', tr('Kämpfe', 'Fighting')], ['ruestung', tr('Rüstung', 'Arms')]];
const MIL_METRICS: [string, string][] = [
  ['milGdp', tr('% des BIP', '% of GDP')], ['milUsd', tr('US-Dollar', 'US dollars')],
  ['milGov', tr('% Staatshaushalt', '% of gov. spending')], ['milPers', tr('Soldaten', 'Troops')],
];
// cur = false: ohne Währungszeichen (Balken im Waffenhandel)
function usd(v: number | null | undefined, cur = true) {
  if (v == null) return '–';
  const a = Math.abs(v);
  const f = (x: number, d: number, de: string, en: string) => {
    const s = x.toLocaleString(LOCALE, { maximumFractionDigits: d });
    return cur ? tr(`${s}${de} $`, `$${s}${en}`) : tr(`${s}${de}`, `${s}${en}`);
  };
  if (a >= 1e12) return f(v / 1e12, 2, ' Bio.', ' tn');
  if (a >= 1e9) return f(v / 1e9, 2, ' Mrd.', ' bn');
  if (a >= 1e6) return f(v / 1e6, 0, ' Mio.', ' m');
  return f(Math.round(v), 0, '', '');
}

// Abschnitt mit Schalter für die zugehörige Globus-Ebene
function Section({ title, layer, settings, update, extra, children }: {
  title: string; layer?: keyof Settings; settings: Settings; update: Update; extra?: ReactNode; children: ReactNode;
}) {
  return (
    <section className="mil-sec">
      <h3>
        {title} {extra}
        {layer && (
          <label className="mil-toggle" title={tr('Auf dem Globus zeigen', 'Show on the globe')}>
            <input type="checkbox" checked={Boolean(settings[layer])} onChange={(e) => update(layer, e.target.checked as never)} /> {tr('Globus', 'Globe')}
          </label>
        )}
      </h3>
      {children}
    </section>
  );
}

// Säulen je Tag (Brände an der Front)
function DayBars({ days }: { days: [string, number][] }) {
  const max = Math.max(1, ...days.map((d) => d[1]));
  return (
    <div className="day-bars" role="img" aria-label={tr('Wärmesignaturen je Tag', 'Heat signatures per day')}>
      {days.map(([d, n]) => (
        <div key={d} title={`${new Date(d).toLocaleDateString(LOCALE)}: ${n}`}>
          <b>{n || ''}</b>
          <i style={{ height: `${(n / max) * 100}%` }} />
          <small>{new Date(d).toLocaleDateString(LOCALE, { weekday: 'short' }).slice(0, 2)}</small>
        </div>
      ))}
    </div>
  );
}

// Verlauf einer Reihe [Jahr, Wert] als Linie
function YearLine({ series, fmt }: { series: [number, number][]; fmt: (v: number) => string }) {
  if (series.length < 2) return null;
  const W = 300, H = 60;
  const y0 = series[0][0], y1 = series[series.length - 1][0];
  const vals = series.map((p) => p[1]);
  const lo = Math.min(0, ...vals), hi = Math.max(...vals) || 1;
  const x = (y: number) => ((y - y0) / (y1 - y0 || 1)) * W;
  const y = (v: number) => H - ((v - lo) / (hi - lo || 1)) * H;
  const path = series.map(([a, v], i) => `${i ? 'L' : 'M'}${x(a).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return (
    <svg className="front-chart" viewBox={`0 0 ${W} ${H + 14}`} role="img" aria-label={tr('Verlauf über die Jahre', 'Trend over the years')}>
      <path d={path} fill="none" stroke="#fd8d3c" strokeWidth="1.8" />
      <text x="2" y="10" className="lbl">{fmt(hi)}</text>
      <text x="0" y={H + 12} className="lbl">{y0}</text>
      <text x={W} y={H + 12} className="lbl" textAnchor="end">{y1}</text>
    </svg>
  );
}

type ArmsData = {
  loading?: boolean; failed?: string; reason?: string; year?: number | null; exports?: number | null; imports?: number | null;
  expPartners?: (TradePartner & { iso: string; value: number })[]; impPartners?: (TradePartner & { iso: string; value: number })[];
};

// Waffenhandel eines Landes (UN Comtrade, HS 93) mit Abnehmern und Lieferanten
function ArmsTrade({ engine, update, onPick }: { engine: any; update: Update; onPick: (layer: string, id: string) => void }) {
  const [countries, setCountries] = useState<{ code: string; name: string; iso: string | null }[]>([]);
  const [sel, setSel] = useState<{ code: string; name: string; iso: string | null } | null>(null);
  const [q, setQ] = useState('');
  const [data, setData] = useState<ArmsData | null>(null);

  useEffect(() => {
    let alive = true;
    engine.layers.trade.ensure().then(() => {
      if (!alive) return;
      const list = engine.layers.trade.summary().countries
        .map((c: { code: string; name: string }) => ({ ...c, iso: engine.layers.trade.country(c.code)?.iso ?? null }));
      setCountries(list);
      setSel((cur) => cur ?? list.find((c: { iso: string | null }) => c.iso === 'de') ?? null);
    });
    return () => { alive = false; };
  }, [engine]);

  useEffect(() => {
    if (!sel?.iso) return;
    let alive = true;
    setData({ loading: true });
    engine.layers.trade.fetchTrade(sel.iso, '93').then((d: ArmsData) => { if (alive) setData(d); });
    return () => { alive = false; };
  }, [engine, sel]);

  const choose = (name: string) => {
    const hit = countries.find((c) => c.name.toLowerCase() === name.trim().toLowerCase());
    if (hit) { setSel(hit); setQ(''); }
  };
  const bars = (list: { iso: string; name: string; value: number; pct: number | null }[], color: string) => {
    if (!list.length) return <div className="dim">{tr('keine', 'none')}</div>;
    const max = Math.max(1, ...list.map((p) => p.value));
    return (
      <ol className="eco-bars">
        {list.slice(0, 8).map((p) => (
          <li key={p.iso}>
            <span className="nm"><Flag cc={p.iso} /> {p.name}</span>
            <span className="bar"><i style={{ width: `${(p.value / max) * 100}%`, background: color }} /></span>
            <span className="v">{usd(p.value, false)}</span>
            <span className="v2">{p.pct != null ? `${p.pct.toLocaleString(LOCALE)} %` : ''}</span>
          </li>
        ))}
      </ol>
    );
  };

  return (
    <>
      <div className="eco-pick">
        <input type="text" list="arms-countries" placeholder={sel ? tr(`${sel.name} – anderes Land wählen …`, `${sel.name} – choose another country …`) : tr('Land wählen …', 'Choose country …')} value={q}
          aria-label={tr('Land für den Waffenhandel', 'Country for arms trade')}
          onChange={(e) => { setQ(e.target.value); if (pickedFromList(e)) choose(e.target.value); }} onKeyDown={(e) => { if (e.key === 'Enter') choose(q); }} />
        <datalist id="arms-countries">{countries.map((c) => <option key={c.code} value={c.name} />)}</datalist>
      </div>
      {sel && <div className="dim"><Flag cc={sel.iso} /> {sel.name}{data?.year ? ` · ${data.year}` : ''}</div>}
      {data?.loading && <div className="dim">{tr('UN Comtrade wird abgefragt …', 'Querying UN Comtrade …')}</div>}
      {data && !data.loading && !data.year && <div className="dim">{tr('Keine Angaben: ', 'No data: ')}{data.failed ?? data.reason ?? tr('unbekannt', 'unknown')}</div>}
      {data?.year && (
        <>
          <h4><span className="sw" style={swatch('#3ddc84')} />{tr(`Exporte ${usd(data.exports)} – an`, `Exports ${usd(data.exports)} – to`)}</h4>
          {bars(data.expPartners ?? [], '#3ddc84')}
          <h4><span className="sw" style={swatch('#4dabff')} />{tr(`Importe ${usd(data.imports)} – von`, `Imports ${usd(data.imports)} – from`)}</h4>
          {bars(data.impPartners ?? [], '#4dabff')}
          <button className="link" onClick={() => {
            engine.layers.trade.setCommodity('93');
            update('trade', true);
            if (sel) onPick('trade', sel.code);
          }}>{tr('Als Bögen auf dem Globus zeigen', 'Show as arcs on the globe')}</button>
        </>
      )}
    </>
  );
}

export function MilitaryPanel({ engine, settings, update, onPick, onClose }: {
  engine: any;
  settings: Settings;
  update: Update;
  onPick: (layer: string, id: string) => void;
  onClose: () => void;
}) {
  const [m, setM] = useState<MilitarySummary | null>(null);
  const [open, setOpen] = useState<string | null>(null); // aufgeklapptes Land
  const [tab, setTabState] = useState<Tab>(() => store.get<Tab>('milTab', 'luft'));
  const [spendIso, setSpendIso] = useState<string | null>(null);
  const setTab = (t: Tab) => { setTabState(t); store.set('milTab', t); };

  useEffect(() => {
    // ohne Motor (Neustart nach Fast Refresh) nichts Altes zeigen – die Unterteile brauchen engine
    if (!engine) { setM(null); return; }
    const draw = () => setM(engine.military());
    draw();
    const timer = setInterval(draw, 2000);
    return () => clearInterval(timer);
  }, [engine]);

  if (!m || !engine) return null;
  const f = m.flights;
  const cats = m.filter.cats ?? [];
  const setFilter = (next: { cats?: string[] | null; cc?: string | null }) => {
    engine.layers.flights.setMilFilter({ cats: next.cats !== undefined ? next.cats : m.filter.cats, cc: next.cc !== undefined ? next.cc : m.filter.cc });
    setM(engine.military());
  };
  const catName = (key: string) => f.byCat.find((c) => c.key === key)?.name ?? key;
  const catColor = (key: string) => f.byCat.find((c) => c.key === key)?.color ?? '#adb5bd';
  const filtered = Boolean(cats.length || m.filter.cc);
  const countries = f.byCountry.filter((c) => (!cats.length || cats.some((k) => c.cats[k])) && (!m.filter.cc || c.cc === m.filter.cc));
  const h = m.hotspots;
  const sec = { settings, update };
  const milChoro = Boolean(m.choro.metric && MIL_METRICS.some(([k]) => k === m.choro.metric));
  const spendSeries: [number, number][] = spendIso && milChoro ? engine.layers.choro.values()[spendIso]?.series ?? [] : [];
  const spendName = spendIso ? m.choro.top?.find((t) => t.iso === spendIso)?.name ?? spendIso.toUpperCase() : '';
  const fmtNum = (v: number) => v.toLocaleString(LOCALE, { maximumFractionDigits: v < 100 ? 1 : 0 });

  return (
    <aside id="panel-mil" className="panel">
      <h2>{tr('Militär & Konflikte', 'Military & Conflicts')} <button className="x" onClick={onClose} aria-label={tr('Schließen', 'Close')}>✕</button></h2>
      <div className="seg mil-tabs" role="tablist">
        {TABS.map(([k, name]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{name}</button>)}
      </div>

      {tab === 'luft' && (
        <>
          <Section title={tr('Militärflüge jetzt', 'Military flights now')} layer="mil" {...sec} extra={<span className="dim">{f.on ? f.total : ''}</span>}>
            {f.error && <div className="dim">{tr('Militärdaten: ', 'Military data: ')}{f.error}</div>}
            {f.byCat.length > 0 && (
              <div className="mil-cats">
                {f.byCat.map((c) => (
                  <button key={c.key} className={cats.includes(c.key) ? 'on' : ''} title={tr('Nur diese Art zeigen – auch auf dem Globus', 'Show only this type – on the globe too')}
                    onClick={() => setFilter({ cats: cats.includes(c.key) ? cats.filter((x) => x !== c.key) : [...cats, c.key] })}>
                    <span className="sw" style={swatch(c.color)} />{c.name} <b>{c.n}</b>
                  </button>
                ))}
              </div>
            )}
            {filtered && (
              <div className="mil-filter">
                {tr('Globus zeigt nur: ', 'Globe shows only: ')}{[cats.map(catName).join(', '), m.filter.cc ? f.byCountry.find((c) => c.cc === m.filter.cc)?.name ?? m.filter.cc.toUpperCase() : ''].filter(Boolean).join(' · ')}
                <button className="link" onClick={() => setFilter({ cats: null, cc: null })}>{tr('Filter aufheben', 'Clear filter')}</button>
              </div>
            )}
            <ol className="mil-list">
              {countries.map((c) => {
                const key = c.cc ?? '??';
                const shown = cats.length ? c.list.filter((a) => cats.includes(a.mcat)) : c.list;
                return (
                  <li key={key}>
                    <button className="mil-country" onClick={() => setOpen(open === key ? null : key)} aria-expanded={open === key}>
                      <Flag cc={c.cc} title={c.name} />
                      <span className="nm">{c.name}<small>{Object.entries(c.cats).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${catName(k)} ${n}`).join(' · ')}</small></span>
                      <b>{shown.length}</b>
                    </button>
                    {open === key && (
                      <>
                        {c.cc && (
                          <button className="link mil-only" onClick={() => setFilter({ cc: m.filter.cc === c.cc ? null : c.cc })}>
                            {m.filter.cc === c.cc ? tr('Alle Länder zeigen', 'Show all countries') : tr(`Auf dem Globus nur ${c.name} zeigen`, `Show only ${c.name} on the globe`)}
                          </button>
                        )}
                        <ol className="mil-ac">
                          {shown.map((a) => (
                            <li key={a.id} onClick={() => onPick('flights', a.id)} title={tr('Auswählen und hinfliegen', 'Select and fly there')}>
                              <span className="k" style={swatch(catColor(a.mcat))} />
                              <span>{a.name} <small>{a.type ?? tr('Typ ?', 'Type ?')} · {catName(a.mcat)}</small></span>
                              <span className="d">{a.alt != null ? `FL${String(Math.round(a.alt / 100)).padStart(3, '0')}` : ''}</span>
                            </li>
                          ))}
                        </ol>
                      </>
                    )}
                  </li>
                );
              })}
            </ol>
          </Section>

          <Section title={tr('Kreisflüge', 'Circling flights')} layer="orbits" {...sec} extra={<span className="dim">{m.orbits.list.length || ''}</span>}>
            {m.orbits.list.length ? (
              <ol className="mil-hot">
                {m.orbits.list.map((o) => (
                  <li key={o.id} onClick={() => onPick('flights', o.id)} title={tr(`${o.minutes} min beobachtet, ${turnDir(o.dir)} – Flugzeug auswählen`, `${o.minutes} min observed, ${turnDir(o.dir)} – select aircraft`)}>
                    <span className="k" style={swatch(catColor(o.mcat))} />
                    <span>{o.name} <small>{[o.type, o.catName, o.country].filter(Boolean).join(' · ')}</small></span>
                    <span className="d">{o.laps.toLocaleString(LOCALE)} ×</span>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="dim">
                {m.orbits.error
                  ? tr(`Nicht verfügbar: ${m.orbits.error}`, `Unavailable: ${m.orbits.error}`)
                  : tr(`Gerade keine erkannt (${m.orbits.tracked} Militärflugzeuge in Beobachtung). Die Erkennung braucht etwa 20 Minuten, solange WUW offen ist.`,
                    `None detected right now (${m.orbits.tracked} military aircraft being tracked). Detection takes about 20 minutes while WUW is open.`)}
              </div>
            )}
          </Section>

          <Section title={tr('GPS-Störungen', 'GPS interference')} layer="gpsjam" {...sec} extra={<span className="dim">{tr('letzte 3 h', 'last 3 h')}</span>}>
            {!settings.gpsjam ? (
              <div className="dim">{tr('Einschalten, um die Störkarte aufzubauen. WUW fragt dann zusätzlich bekannte Störgebiete ab (Ostsee, Schwarzes Meer, Nahost, …).',
                'Turn on to build the interference map. WUW then also queries known jamming areas (Baltic Sea, Black Sea, Middle East, …).')}</div>
            ) : (
              <>
                <div className="dim">
                  {tr(`${m.gps.total} Felder mit Flugverkehr · `, `${m.gps.total} cells with air traffic · `)}<span className="t-red">{tr(`${m.gps.high} stark`, `${m.gps.high} severe`)}</span> · <span className="t-yellow">{tr(`${m.gps.mid} leicht gestört`, `${m.gps.mid} mild`)}</span>
                  {m.gps.scan ? tr(` · Rundgang ${m.gps.scan.round + 1} über ${m.gps.scan.points} Gebiete`, ` · scan round ${m.gps.scan.round + 1} over ${m.gps.scan.points} areas`) : ''}
                </div>
                <ol className="mil-hot">
                  {m.gps.regions.map((g) => (
                    <li key={g.name} onClick={() => onPick('gpsjam', g.id)}>
                      <span className="k" style={swatch(g.high ? '#ff3b3b' : '#ffd43b')} />
                      <span>{g.name} <small>{tr(`${g.cells} Felder · ${g.bad} von ${g.n} Flugzeugen ungenau`, `${g.cells} cells · ${g.bad} of ${g.n} aircraft inaccurate`)}</small></span>
                      <span className="d">{Math.round((g.bad / g.n) * 100)} %</span>
                    </li>
                  ))}
                </ol>
                {m.gps.loaded && !m.gps.regions.length && <div className="dim">{tr('Noch keine Störungen erkannt – die Karte füllt sich in den ersten Minuten.', 'No interference detected yet – the map fills in over the first few minutes.')}</div>}
              </>
            )}
          </Section>
        </>
      )}

      {tab === 'ukraine' && (
        <>
          <Section title={tr('Luftalarm', 'Air raid alert')} layer="airalert" {...sec}
            extra={<span className="dim">{m.airalert.loaded ? tr(`${m.airalert.active.length} von ${m.airalert.total - m.airalert.permanent.length} Gebieten`, `${m.airalert.active.length} of ${m.airalert.total - m.airalert.permanent.length} regions`) : ''}</span>}>
            {m.airalert.error && <div className="dim">{tr('Nicht verfügbar: ', 'Unavailable: ')}{m.airalert.error}</div>}
            {m.airalert.active.length > 0 && (
              <ol className="mil-hot">
                {m.airalert.active.map((a) => (
                  <li key={a.id} onClick={() => onPick('airalert', a.id)}>
                    <span className="k" style={swatch('#ff3fd5')} />
                    <span>{a.name}</span>
                    <span className="d">{tr('seit ', 'since ')}{a.since ? new Date(a.since).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) : '?'}</span>
                  </li>
                ))}
              </ol>
            )}
            {m.airalert.loaded && !m.airalert.active.length && <div className="dim">{tr('Derzeit kein Luftalarm.', 'No air raid alert right now.')}</div>}
            {m.airalert.permanent.length > 0 && <div className="dim">{tr('Daueralarm (besetzt): ', 'Permanent alert (occupied): ')}{m.airalert.permanent.join(', ')}</div>}
          </Section>

          <Section title={tr('Frontverlauf', 'Front line')} layer="front" {...sec}>
            {m.front ? (
              <>
                <dl className="mil-front">
                  <dt><span className="sw" style={swatch('#ff3b3b')} />{tr('besetzt seit 2022', 'occupied since 2022')}</dt><dd>{km2(m.front.km2.occupied)}</dd>
                  <dt><span className="sw" style={swatch('#c2185b')} />{tr('besetzt seit 2014', 'occupied since 2014')}</dt><dd>{km2(m.front.km2.occupied2014)}</dd>
                  <dt><span className="sw" style={swatch('#ffb020')} />{tr('umkämpft / unklar', 'contested / unclear')}</dt><dd>{km2(m.front.km2.contested)}</dd>
                  <dt>{tr('Angriffsrichtungen', 'Attack directions')}</dt><dd>{m.front.attacks}</dd>
                </dl>
                <FrontTimeline engine={engine} front={m.front} />
                <button className="link" onClick={() => engine.flyToFront()}>{tr('Zum Frontverlauf fliegen', 'Fly to the front line')}</button>
              </>
            ) : <div className="dim">{m.frontError ? tr(`Nicht verfügbar: ${m.frontError}`, `Unavailable: ${m.frontError}`) : tr('wird geladen …', 'loading …')}</div>}
          </Section>

          <Section title={tr('Brände an der Front', 'Fires at the front')} layer="frontfire" {...sec} extra={<span className="dim">{tr('7 Tage', '7 days')}</span>}>
            {m.frontfire.error && <div className="dim">{tr('Nicht verfügbar: ', 'Unavailable: ')}{m.frontfire.error}</div>}
            {m.frontfire.loaded && (
              <>
                <DayBars days={m.frontfire.days} />
                <div className="dim">
                  {tr(`${m.frontfire.total} Wärmesignaturen höchstens 20 km von der Front, davon ${m.frontfire.last24} in den letzten 24 h.`,
                    `${m.frontfire.total} heat signatures within 20 km of the front, ${m.frontfire.last24} of them in the last 24 h.`)}
                  {tr(' Wolken verdecken die Sicht der Satelliten – im Winter sind es deshalb wenige.', ' Clouds block the satellites’ view – so there are few in winter.')}
                </div>
              </>
            )}
          </Section>
        </>
      )}

      {tab === 'kampf' && (
        <Section title={tr('Kampfmeldungen', 'Combat reports')} layer="conflict" {...sec} extra={<span className="dim">{tr('nach Zahl der Meldungen', 'by number of reports')}</span>}>
          {h.acled.enabled ? (
            <div className="seg mil-src">
              {([['gdelt', 'GDELT 24 h'], ['acled', tr('ACLED 21 Tage', 'ACLED 21 days')], ['both', tr('beide', 'both')]] as const).map(([k, name]) => (
                <button key={k} className={h.source === k ? 'on' : ''} onClick={() => { engine.layers.conflict.setSource(k); setM(engine.military()); }}>{name}</button>
              ))}
            </div>
          ) : <div className="dim">{tr('Quelle: GDELT, letzte 24 h. Geprüfte Daten von ACLED mit ACLED_EMAIL und ACLED_PASSWORD in der .env.', 'Source: GDELT, last 24 h. Verified ACLED data with ACLED_EMAIL and ACLED_PASSWORD in .env.')}</div>}
          {h.acled.error && <div className="dim">ACLED: {h.acled.error}</div>}
          {!h.loaded && <div className="dim">{h.error ? tr(`Nicht verfügbar: ${h.error}`, `Unavailable: ${h.error}`) : tr('wird geladen … (beim ersten Mal etwa 10 Sekunden)', 'loading … (about 10 seconds the first time)')}</div>}
          <ol className="mil-hot">
            {h.list.map((s) => (
              <li key={s.id} onClick={() => onPick('conflict', s.id)} title={s.kinds.map(([k, n]) => `${k} (${n})`).join(', ')}>
                <span className="k" style={swatch(KIND_COLORS[s.kind] ?? '#ff3b3b')} />
                <span>{s.name} <small>{s.country}{s.kinds[0] ? ` · ${s.kinds[0][0]}` : ''}{s.fatalities ? tr(` · ${s.fatalities} Tote`, ` · ${s.fatalities} fatalities`) : ''}</small></span>
                <span className="d">{s.reports}</span>
              </li>
            ))}
          </ol>
        </Section>
      )}

      {tab === 'ruestung' && (
        <>
          <Section title={tr('Militärausgaben', 'Military spending')} {...sec} extra={<span className="dim">{tr('Länderfarben', 'country colors')}</span>}>
            <div className="seg mil-src">
              {MIL_METRICS.map(([k, name]) => (
                <button key={k} className={m.choro.metric === k ? 'on' : ''} onClick={() => update('choro', m.choro.metric === k ? 'off' : k)}>{name}</button>
              ))}
            </div>
            {milChoro ? (
              <>
                {m.choro.loading && <div className="dim">{tr('wird geladen …', 'loading …')}</div>}
                {m.choro.error && <div className="dim">{tr('Nicht verfügbar: ', 'Unavailable: ')}{m.choro.error}</div>}
                <ol className="mil-hot">
                  {m.choro.top?.map((t, i) => (
                    <li key={t.iso} className={spendIso === t.iso ? 'on' : ''} onClick={() => { setSpendIso(t.iso); onPick('choro', t.iso); }}>
                      <span className="rank">{i + 1}</span>
                      <span><Flag cc={t.iso} /> {t.name} <small>{t.year}</small></span>
                      <span className="d">{t.text}</span>
                    </li>
                  ))}
                </ol>
                {spendSeries.length > 1 && (
                  <>
                    <h4>{spendName} – {m.choro.short} {tr('seit', 'since')} {spendSeries[0][0]}</h4>
                    <YearLine series={spendSeries} fmt={fmtNum} />
                  </>
                )}
              </>
            ) : <div className="dim">{tr('Kennzahl wählen – die Länder werden auf dem Globus eingefärbt. Ein Land in der Liste zeigt den Verlauf.', 'Choose a metric – countries are colored on the globe. Pick a country in the list to see its trend.')}</div>}
          </Section>

          <Section title={tr('Waffenhandel', 'Arms trade')} {...sec} extra={<span className="dim">UN Comtrade, HS 93</span>}>
            <ArmsTrade engine={engine} update={update} onPick={onPick} />
            <div className="dim">
              {tr('HS 93: Waffen, Munition, Bomben, Raketen und Teile davon. Große Waffensysteme (Kampfjets, Panzer, Kriegsschiffe) stehen unter Fahrzeugen bzw. Luftfahrzeugen; manche Länder melden Rüstungsgüter gar nicht.',
                'HS 93: arms, ammunition, bombs, missiles and parts thereof. Major weapon systems (fighter jets, tanks, warships) are listed under vehicles or aircraft; some countries do not report arms at all.')}
            </div>
          </Section>

          <Section title={tr('Stützpunkte', 'Bases')} layer="bases" {...sec} extra={<span className="dim">{m.bases.total ? m.bases.total.toLocaleString(LOCALE) : ''}</span>}>
            {m.bases.loading && <div className="dim">{tr('wird geladen … (Wikidata, beim ersten Mal einige Sekunden)', 'loading … (Wikidata, a few seconds the first time)')}</div>}
            {m.bases.error && <div className="dim">{tr('Nicht verfügbar: ', 'Unavailable: ')}{m.bases.error}</div>}
            {m.bases.loaded ? (
              <>
                <div className="mil-cats">
                  {m.bases.kinds.map((k) => <span key={k.name} className="chip"><span className="sw" style={swatch(k.color)} />{k.name} <b>{k.n}</b></span>)}
                </div>
                <div className="dim">{tr('Meiste Einträge: ', 'Most entries: ')}{m.bases.countries.slice(0, 8).map((c) => `${c.name} ${c.n}`).join(' · ')}</div>
                <div className="dim">{tr('Sichtbar ab etwa 4.500 km Höhe. Wikidata ist unvollständig – geheime oder neue Anlagen fehlen.', 'Visible below about 4,500 km altitude. Wikidata is incomplete – secret or new sites are missing.')}</div>
              </>
            ) : !m.bases.loading && <div className="dim">{tr('Einschalten zeigt rund 3.000 Militärbasen, Luftwaffen- und Marinestützpunkte aus Wikidata.', 'Turn on to show about 3,000 military, air and naval bases from Wikidata.')}</div>}
          </Section>

          <Section title={tr('Marineschiffe (AIS)', 'Naval vessels (AIS)')} layer="ships" {...sec} extra={<span className="dim">{m.naval.total || ''}</span>}>
            {!m.naval.enabled ? (
              <div className="dim">{tr('Ohne AISSTREAM_API_KEY nur Schiffe in der Ostsee um Finnland (Digitraffic); weltweit mit Schlüssel (kostenlos bei aisstream.io, Werkzeuge → Einrichtung).',
                'Without AISSTREAM_API_KEY only ships in the Baltic around Finland (Digitraffic); worldwide with a key (free at aisstream.io, Tools → Setup).')}</div>
            ) : m.naval.total ? (
              <ol className="mil-list">
                {m.naval.byCountry.map((c) => {
                  const key = `n:${c.cc ?? '??'}`;
                  return (
                    <li key={key}>
                      <button className="mil-country" onClick={() => setOpen(open === key ? null : key)} aria-expanded={open === key}>
                        <Flag cc={c.cc} title={c.name} /><span className="nm">{c.name}</span><b>{c.n}</b>
                      </button>
                      {open === key && (
                        <ol className="mil-ac">
                          {c.list.map((s) => (
                            <li key={s.id} onClick={() => onPick('ships', s.id)}>
                              <span className="k" style={swatch('#ff922b')} /><span>{s.name}</span>
                              <span className="d">{s.sog != null ? `${s.sog.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} kn` : ''}</span>
                            </li>
                          ))}
                        </ol>
                      )}
                    </li>
                  );
                })}
              </ol>
            ) : <div className="dim">{tr('Noch keine Marineschiffe empfangen. Viele Marinen schalten AIS im Einsatz ab.', 'No naval vessels received yet. Many navies switch off AIS on operations.')}</div>}
          </Section>
        </>
      )}

      <p className="note">
        {tab === 'luft' && tr('Militärflüge: nur Maschinen, die ADS-B senden – Kampfeinsätze und Aufklärung über Krisengebieten fliegen meist ohne. Land aus der ICAO-Adresse, Art grob aus dem Typcode. GPS-Störungen: Anteil der Flugzeuge mit ungenauer Positionsmeldung (NACp), Verfahren wie gpsjam.org.',
          'Military flights: only aircraft that transmit ADS-B – combat missions and reconnaissance over crisis areas usually fly without it. Country from the ICAO address, type roughly from the type code. GPS interference: share of aircraft reporting an inaccurate position (NACp), method as on gpsjam.org.')}
        {tab === 'ukraine' && tr('Front: DeepStateMap (ukrainisches OSINT-Projekt). Luftalarm: offizielle Alarme über ubilling.net.ua. Brände: NASA FIRMS (VIIRS) – nicht jede Wärmequelle ist Beschuss.',
          'Front: DeepStateMap (Ukrainian OSINT project). Air raid alerts: official alerts via ubilling.net.ua. Fires: NASA FIRMS (VIIRS) – not every heat source is shelling.')}
        {tab === 'kampf' && tr(`Meldungen: GDELT, automatisch aus Nachrichten erkannt und ungeprüft${h.acled.enabled ? '; ACLED, geprüft, www.acleddata.com' : ''}.`,
          `Reports: GDELT, detected automatically from news and unverified${h.acled.enabled ? '; ACLED, verified, www.acleddata.com' : ''}.`)}
        {tab === 'ruestung' && tr('Militärausgaben: Weltbank (Daten von SIPRI, Streitkräfte vom IISS). Waffenhandel: UN Comtrade. Stützpunkte: Wikidata. Schiffe: AISStream.',
          'Military spending: World Bank (data from SIPRI, armed forces from IISS). Arms trade: UN Comtrade. Bases: Wikidata. Ships: AISStream.')}
      </p>
    </aside>
  );
}
