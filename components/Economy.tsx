'use client';

// Wirtschafts-Übersicht in drei Reitern:
//   Handel          – Handelspartner eines Landes (auch je Warengruppe), Verlauf mit einem Partner, Abhängige, Drehkreuze
//   Länder          – Länderfarben für Wirtschaftsdaten, Abhängigkeiten und Sanktionen
//   Wege & Energie  – Meerengen (IMF PortWatch), Unterseekabel und Pipelines, Stromflüsse in Europa
import { useEffect, useState, type CSSProperties } from 'react';
import type { ChoroSummary, Settings, TradePartner, TradeSummary } from './types';
import { Flag } from './Flag';
import { METRICS, groupName } from '@/lib/globe/metrics';
import { store } from '@/lib/store';
import { tr, EN, LOCALE } from '@/lib/i18n';

const swatch = (c: string) => ({ '--c': c }) as CSSProperties;
// Eingabe aus der Vorschlagsliste (oder eingefügt) statt getippt: sonst würde beim Tippen von
// „Nigeria“ schon bei „Niger“ gewählt. Getippte Namen übernimmt Enter.
const pickedFromList = (e: { nativeEvent: Event }) => {
  const t = (e.nativeEvent as InputEvent).inputType;
  return !t || t === 'insertReplacementText' || t === 'insertFromPaste';
};
const EXPORT = '#3ddc84';
const IMPORT = '#4dabff';
const DEPENDS = '#ffa94d';

// bare: ohne Dollarzeichen (für die Balkenliste)
function usd(v: number | null, bare = false) {
  if (v == null) return '–';
  const a = Math.abs(v);
  const n = (x: number, d?: number) => (EN ? Math.abs(x) : x).toLocaleString(LOCALE, { maximumFractionDigits: d });
  const [s, unit] = a >= 1e12 ? [n(v / 1e12, 2), tr('Bio.', 'tn')] : a >= 1e9 ? [n(v / 1e9, 1), tr('Mrd.', 'bn')] : a >= 1e6 ? [n(v / 1e6, 0), tr('Mio.', 'm')] : [n(v), ''];
  const body = unit ? `${s} ${unit}` : s;
  if (!EN) return bare ? body : `${body} $`;
  return `${v < 0 ? '-' : ''}${bare ? '' : '$'}${body}`; // Englisch: „$1.2 bn“
}
const pct = (v: number | null | undefined) => (v == null ? '–' : tr(`${v.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} %`, `${v.toLocaleString(LOCALE, { maximumFractionDigits: 1 })}%`));

function Bars({ list, color, onPick }: { list: TradePartner[]; color: string; onPick: (code: string) => void }) {
  if (!list.length) return <div className="dim">{tr('keine Angaben', 'no data')}</div>;
  const size = (p: TradePartner) => p.value ?? p.pct ?? 0;
  const max = Math.max(...list.map(size), 1);
  return (
    <ol className="eco-bars">
      {list.map((p) => (
        <li key={p.en} className={p.code ? 'pick' : ''} onClick={() => p.code && onPick(p.code)}
          title={[p.code ? tr(`${p.name} auswählen`, `Select ${p.name}`) : p.name, p.value != null ? usd(p.value) : null].filter(Boolean).join(' · ')}>
          <span className="nm">{p.name}</span>
          <span className="bar"><i style={{ width: `${(size(p) / max) * 100}%`, background: color }} /></span>
          <span className="v">{p.value != null ? usd(p.value, true) : pct(p.pct)}</span>
          {p.value != null && <span className="v2">{pct(p.pct)}</span>}
        </li>
      ))}
    </ol>
  );
}

type Update = <K extends keyof Settings>(key: K, value: Settings[K]) => void;
type Tab = 'handel' | 'laender' | 'wege';
const TABS: [Tab, string][] = [['handel', tr('Handel', 'Trade')], ['laender', tr('Länder', 'Countries')], ['wege', tr('Wege & Energie', 'Routes & energy')]];
const ECO_GROUPS = ['Wirtschaft', 'Abhängigkeit', 'Sanktionen'];

type Choke = { id: string; name: string; avg7: number | null; prevYear7: number | null; change: number | null; last: string; weekly: [string, number][] };
type Series = { running: boolean; done: number; total: number; error: string | null; points: [number, number | null, number | null][] };

const changeColor = (c: number | null) => (c == null ? '#adb5bd' : c <= -30 ? '#ff3b3b' : c <= -10 ? '#ff922b' : c < 10 ? '#ffd43b' : '#3ddc84');

function Spark({ data, color }: { data: [string, number][]; color: string }) {
  if (data.length < 2) return null;
  const W = 90, H = 20;
  const vals = data.map((d) => d[1]);
  const hi = Math.max(...vals) || 1;
  const path = vals.map((v, i) => `${i ? 'L' : 'M'}${((i / (vals.length - 1)) * W).toFixed(1)},${(H - (v / hi) * H).toFixed(1)}`).join(' ');
  return <svg className="spark" viewBox={`0 0 ${W} ${H}`} aria-hidden="true"><path d={path} fill="none" stroke={color} strokeWidth="1.4" /></svg>;
}

// Exporte und Importe zwischen zwei Ländern über die Jahre
function SeriesChart({ s }: { s: Series }) {
  const pts = s.points;
  if (pts.length < 2) return null;
  const W = 320, H = 80;
  const y0 = pts[0][0], y1 = pts[pts.length - 1][0];
  const hi = Math.max(1, ...pts.flatMap((p) => [p[1] ?? 0, p[2] ?? 0]));
  const x = (y: number) => ((y - y0) / (y1 - y0 || 1)) * W;
  const y = (v: number) => H - (v / hi) * H;
  const line = (k: 1 | 2) => pts.filter((p) => p[k] != null).map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[k] as number).toFixed(1)}`).join(' ');
  return (
    <svg className="front-chart" viewBox={`0 0 ${W} ${H + 14}`} role="img" aria-label={tr('Handel über die Jahre', 'Trade over the years')}>
      <path d={line(1)} fill="none" stroke={EXPORT} strokeWidth="1.8" />
      <path d={line(2)} fill="none" stroke={IMPORT} strokeWidth="1.8" />
      {pts.map((p) => <circle key={p[0]} cx={x(p[0])} cy={y(p[1] ?? 0)} r="1.8" fill={EXPORT} />)}
      <text x="2" y="10" className="lbl">{usd(hi)}</text>
      <text x="0" y={H + 12} className="lbl">{y0}</text>
      <text x={W} y={H + 12} className="lbl" textAnchor="end">{y1}</text>
    </svg>
  );
}

function TradeSeries({ engine, iso, partners }: { engine: any; iso: string; partners: { iso: string; name: string }[] }) {
  const [partner, setPartner] = useState<string>(partners[0]?.iso ?? '');
  const [s, setS] = useState<Series | null>(null);
  useEffect(() => { if (partners.length && !partners.some((p) => p.iso === partner)) setPartner(partners[0].iso); }, [partners, partner]);
  useEffect(() => {
    if (!partner) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    setS(null);
    const load = async () => {
      try {
        const res = await fetch(`/api/trade/series?iso=${iso}&partner=${partner}`, { cache: 'no-store' });
        const body = await res.json().catch(() => null);
        if (!alive) return;
        // Fehlerantwort ({ error }) nicht als Verlauf übernehmen – sonst stürzt das Rendern ab
        if (!res.ok || !Array.isArray(body?.points)) {
          setS(null);
          if (res.status >= 500) timer = setTimeout(load, 8000);
          return;
        }
        const r: Series = body;
        setS(r);
        if (r.running) timer = setTimeout(load, 3000);
      } catch { if (alive) timer = setTimeout(load, 8000); }
    };
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [engine, iso, partner]);
  if (!partners.length) return null;
  const last = s?.points.at(-1);
  return (
    <>
      <h4>{tr('Verlauf mit', 'History with')}{' '}
        <select className="inline-select" value={partner} onChange={(e) => setPartner(e.target.value)} aria-label={tr('Partnerland für den Verlauf', 'Partner country for the history')}>
          {partners.map((p) => <option key={p.iso} value={p.iso}>{p.name}</option>)}
        </select>
      </h4>
      {s && <SeriesChart s={s} />}
      <div className="dim">
        {!s ? tr('wird geladen …', 'loading …') : s.running ? tr(`UN Comtrade wird Jahr für Jahr abgefragt: ${s.done} von ${s.total} …`, `Querying UN Comtrade year by year: ${s.done} of ${s.total} …`) : s.points.length < 2 ? tr(`Zu wenige Jahre gemeldet${s.error ? ` (${s.error})` : ''}.`, `Too few years reported${s.error ? ` (${s.error})` : ''}.`) : ''}
        {last && <> <span className="t-exp">{tr('Export', 'Exports')} {usd(last[1])}</span> · <span className="t-imp">{tr('Import', 'Imports')} {usd(last[2])}</span> ({last[0]})</>}
      </div>
    </>
  );
}

export function EconomyPanel({ engine, settings, update, onPick, onSelect, onClose }: {
  engine: any;
  settings: Settings;
  update: Update;
  onPick: (code: string) => void;
  onSelect: (layer: string, id: string) => void;
  onClose: () => void;
}) {
  const [s, setS] = useState<TradeSummary | null>(null);
  const [extra, setExtra] = useState<{ choro: ChoroSummary; chokes: any; cables: any; power: any } | null>(null);
  const [q, setQ] = useState('');
  const [tab, setTabState] = useState<Tab>(() => store.get<Tab>('ecoTab', 'handel'));
  const setTab = (t: Tab) => { setTabState(t); store.set('ecoTab', t); };

  useEffect(() => {
    if (!engine) return;
    const draw = () => {
      setS(engine.layers.trade.summary());
      setExtra({ choro: engine.layers.choro.summary(), chokes: engine.layers.chokepoints.summary(), cables: engine.layers.cables.summary(), power: engine.layers.power.summary() });
    };
    draw();
    const timer = setInterval(draw, 1000);
    return () => clearInterval(timer);
  }, [engine]);
  useEffect(() => { if (tab === 'wege') engine?.layers.chokepoints.ensure(); }, [engine, tab]);

  if (!s || !extra) return null;
  const c = s.selected;
  const choose = (name: string) => {
    const hit = s.countries.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
    if (hit) { onPick(hit.code); setQ(''); }
  };
  const goods = s.cmd !== 'TOTAL' ? s.commodities?.[s.cmd] ?? `HS ${s.cmd}` : null;
  const partnersForSeries = c ? [...c.trade.exp, ...c.trade.imp]
    .map((p) => ({ iso: (p.code ? engine.layers.trade.country(p.code)?.iso : null) ?? (/^[a-z]{2}$/.test(p.en) ? p.en : null), name: p.name }))
    // ohne das Land selbst (Comtrade führt Reimporte mit dem Land als eigenem Partner)
    .filter((p, i, all): p is { iso: string; name: string } => Boolean(p.iso) && p.iso !== c.iso && all.findIndex((x) => x.iso === p.iso) === i)
    .slice(0, 15) : [];
  const ch = extra.choro;
  const ecoChoro = ch.metric && METRICS[ch.metric as keyof typeof METRICS] && ECO_GROUPS.includes(METRICS[ch.metric as keyof typeof METRICS].group);
  const chokes: Choke[] = extra.chokes.list ?? [];

  return (
    <aside id="panel-eco" className="panel">
      <h2>{tr('Wirtschaft & Handel', 'Economy & trade')} <button className="x" onClick={onClose} aria-label={tr('Schließen', 'Close')}>✕</button></h2>
      <div className="seg mil-tabs" role="tablist">
        {TABS.map(([k, name]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{name}</button>)}
      </div>

      {tab === 'handel' && (
        <>
          <div className="eco-pick">
            <input
              type="text" list="eco-countries" placeholder={tr('Land wählen …', 'Choose a country …')} value={q}
              onChange={(e) => { setQ(e.target.value); if (pickedFromList(e)) choose(e.target.value); }}
              onKeyDown={(e) => { if (e.key === 'Enter') choose(q); }}
              aria-label={tr('Land wählen', 'Choose a country')}
            />
            <datalist id="eco-countries">{s.countries.map((x) => <option key={x.code} value={x.name} />)}</datalist>
          </div>
          <label className="row select-row" title={tr('Nur eine Warengruppe zeigen (UN Comtrade)', 'Show only one commodity group (UN Comtrade)')}>
            {tr('Waren', 'Goods')}
            <select value={s.cmd} onChange={(e) => engine.layers.trade.setCommodity(e.target.value)} aria-label={tr('Warengruppe', 'Commodity group')}>
              {(s.commodityList ?? [['TOTAL', tr('alle Waren', 'all goods')]]).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
            </select>
          </label>
          {!goods && (
            <div className="seg eco-src" title={tr('Woher die Handelspartner des gewählten Landes kommen', 'Where the trading partners of the selected country come from')}>
              <button className={s.source === 'comtrade' ? 'on' : ''} onClick={() => engine.layers.trade.setSource('comtrade')}>{tr('UN Comtrade (aktuell)', 'UN Comtrade (current)')}</button>
              <button className={s.source === 'factbook' ? 'on' : ''} onClick={() => engine.layers.trade.setSource('factbook')}>CIA Factbook</button>
            </div>
          )}
          <label className="row"><input type="checkbox" checked={s.network} onChange={(e) => engine.layers.trade.setNetwork(e.target.checked)} /> {tr('Weltnetz: wichtigster Exportmarkt jedes Landes', 'World network: main export market of each country')}</label>
          <label className="row"><input type="checkbox" checked={s.deps} onChange={(e) => engine.layers.trade.setDeps(e.target.checked)} /> <span className="sw" style={swatch(DEPENDS)} />{tr('Länder zeigen, die von der Auswahl abhängen', 'Show countries that depend on the selection')}</label>
          {!s.loaded && <div className="dim">{s.error ? tr(`Nicht verfügbar: ${s.error}`, `Unavailable: ${s.error}`) : tr('Daten werden geladen … (beim ersten Mal einige Sekunden)', 'Loading data … (a few seconds the first time)')}</div>}

          {c ? (
            <>
              <h3><Flag cc={c.iso} /> {c.name}</h3>
              <div className="dim eco-status">
                {goods ? `${goods} · ` : ''}{tr('Handelspartner', 'Trading partners')}: {c.trade.source}{c.trade.year ? ` ${c.trade.year}` : ''}
                {c.trade.status === 'ok' && !goods && tr(' · nur Warenhandel', ' · goods only')}
                {c.trade.status === 'loading' && tr(' · UN Comtrade wird geladen …', ' · loading UN Comtrade …')}
                {c.trade.status === 'fallback' && ` · UN Comtrade: ${c.trade.reason}`}
              </div>
              <dl className="eco-facts">
                <dt>{tr('BIP', 'GDP')}</dt><dd>{usd(c.gdp)}</dd>
                <dt>{tr('pro Kopf', 'per capita')}</dt><dd>{c.gdpPc != null ? tr(`${c.gdpPc.toLocaleString(LOCALE)} $`, `$${c.gdpPc.toLocaleString(LOCALE)}`) : '–'}</dd>
                <dt>{goods ? tr('Export', 'Exports') : tr('Exporte', 'Exports')}</dt><dd>{usd(c.trade.exports)}</dd>
                <dt>{goods ? tr('Import', 'Imports') : tr('Importe', 'Imports')}</dt><dd>{usd(c.trade.imports)}</dd>
                <dt>{tr('Wachstum', 'Growth')}</dt><dd>{pct(c.growth)}</dd>
                <dt>Inflation</dt><dd>{pct(c.inflation)}</dd>
              </dl>
              <h4><span className="sw" style={swatch(EXPORT)} />{tr('Abnehmer', 'Buyers')} {c.trade.status === 'ok' ? tr('– Exporte in US-$', '– exports in US$') : tr('– Anteil am Export', '– share of exports')}</h4>
              <Bars list={c.trade.exp} color={EXPORT} onPick={onPick} />
              {!goods && c.expGoods.length > 0 && <div className="eco-goods">{c.expGoods.map((g) => <span key={g}>{g}</span>)}</div>}
              <h4><span className="sw" style={swatch(IMPORT)} />{tr('Lieferanten', 'Suppliers')} {c.trade.status === 'ok' ? tr('– Importe in US-$', '– imports in US$') : tr('– Anteil am Import', '– share of imports')}</h4>
              <Bars list={c.trade.imp} color={IMPORT} onPick={onPick} />
              {!goods && c.impGoods.length > 0 && <div className="eco-goods">{c.impGoods.map((g) => <span key={g}>{g}</span>)}</div>}
              {c.iso && <TradeSeries engine={engine} iso={c.iso} partners={partnersForSeries} />}
              <h4><span className="sw" style={swatch(DEPENDS)} />{tr(`Haupthandelspartner für ${c.dependents.length} Länder`, `Main trading partner for ${c.dependents.length} countries`)} <small className="dim">(Factbook)</small></h4>
              <ol className="eco-deps">
                {c.dependents.slice(0, 30).map((d) => (
                  <li key={d.code} onClick={() => onPick(d.code)}>
                    <span><Flag cc={d.iso} /> {d.name}</span>
                    <span className="dim">{[d.exp != null ? tr(`${pct(d.exp)} ihres Exports`, `${pct(d.exp)} of its exports`) : null, d.imp != null ? tr(`${pct(d.imp)} ihres Imports`, `${pct(d.imp)} of its imports`) : null].filter(Boolean).join(' · ')}</span>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <>
              <h3>{tr('Drehkreuze des Welthandels', 'Hubs of world trade')}</h3>
              <p className="dim">{tr('Wie oft ein Land unter den fünf größten Abnehmern bzw. Lieferanten anderer Länder steht. Ein Land anklicken – hier oder auf dem Globus.', 'How often a country ranks among the five largest buyers or suppliers of other countries. Click a country – here or on the globe.')}</p>
              <ol className="eco-hubs">
                {s.hubs.map((h) => (
                  <li key={h.code} onClick={() => onPick(h.code)}>
                    <span><Flag cc={h.iso} /> {h.name}</span>
                    <span title={tr('Abnehmer für … Länder', 'Buyer for … countries')}><i style={swatch(EXPORT)} />{h.buyer}</span>
                    <span title={tr('Lieferant für … Länder', 'Supplier for … countries')}><i style={swatch(IMPORT)} />{h.supplier}</span>
                    <span className="dim" title={tr('Wichtigster Abnehmer für … Länder', 'Main buyer for … countries')}>{tr('Nr. 1', 'No. 1')}: {h.first}</span>
                  </li>
                ))}
              </ol>
            </>
          )}
          <p className="note">
            {tr('Handelspartner des gewählten Landes: UN Comtrade (Warenhandel, neuestes gemeldetes Jahr, bis zu zwölf Partner, wahlweise je '
              + 'Warengruppe); meldet ein Land nicht, gilt das Factbook. Kennzahlen, Güter, Abhängigkeiten und Weltnetz: CIA World Factbook, '
              + `letzte Ausgabe (eingestellt im Februar 2026), Handelspartner ${s.year ?? ''}. Pfeile: grün zum Abnehmer, blau vom Lieferanten.`,
            'Trading partners of the selected country: UN Comtrade (trade in goods, latest reported year, up to twelve partners, optionally per '
              + 'commodity group); if a country does not report, the Factbook applies. Indicators, goods, dependencies and world network: CIA World Factbook, '
              + `last edition (discontinued in February 2026), trading partners ${s.year ?? ''}. Arrows: green to the buyer, blue from the supplier.`)}
          </p>
        </>
      )}

      {tab === 'laender' && (
        <>
          {ECO_GROUPS.map((g) => (
            <div key={g}>
              <h4>{groupName(g)}</h4>
              <div className="mil-cats">
                {Object.entries(METRICS).filter(([, m]) => m.group === g).map(([k, m]) => (
                  <button key={k} className={ch.metric === k ? 'on' : ''} onClick={() => update('choro', ch.metric === k ? 'off' : k)} title={m.name}>{m.short}</button>
                ))}
              </div>
            </div>
          ))}
          {ecoChoro ? (
            <>
              <h4>{ch.name}</h4>
              {ch.loading && <div className="dim">{tr('wird geladen …', 'loading …')}</div>}
              {ch.error && <div className="dim">{tr('Nicht verfügbar', 'Unavailable')}: {ch.error}</div>}
              {ch.note && <div className="dim">{ch.note}</div>}
              <ol className="mil-hot">
                {ch.top?.map((t, i) => (
                  <li key={t.iso} onClick={() => onSelect('choro', t.iso)}>
                    <span className="rank">{i + 1}</span>
                    <span><Flag cc={t.iso} /> {t.name}</span>
                    <span className="d">{t.text}</span>
                  </li>
                ))}
              </ol>
            </>
          ) : <p className="dim">{tr('Eine Kennzahl wählen – die Länder werden auf dem Globus eingefärbt. Ein Klick auf ein Land zeigt Wert und Rang.', 'Choose a metric – the countries are colored on the globe. Clicking a country shows its value and rank.')}</p>}
          <p className="note">{tr('Wirtschaft und Abhängigkeit: CIA World Factbook (letzte Ausgabe; Partneranteile nur für die fünf größten Partner). Sanktionen: OpenSanctions, nur für nicht-kommerzielle Nutzung.', 'Economy and dependency: CIA World Factbook (last edition; partner shares only for the five largest partners). Sanctions: OpenSanctions, for non-commercial use only.')}</p>
        </>
      )}

      {tab === 'wege' && (
        <>
          <section className="mil-sec">
            <h3>{tr('Meerengen', 'Chokepoints')} <span className="dim">{tr('Schiffe pro Tag, Vergleich zum Vorjahr', 'ships per day, compared with last year')}</span>
              <label className="mil-toggle"><input type="checkbox" checked={settings.chokepoints} onChange={(e) => update('chokepoints', e.target.checked)} /> {tr('Globus', 'Globe')}</label>
            </h3>
            {extra.chokes.error && <div className="dim">{tr('Nicht verfügbar', 'Unavailable')}: {extra.chokes.error}</div>}
            {!extra.chokes.loaded && !extra.chokes.error && <div className="dim">{tr('IMF PortWatch wird abgefragt …', 'Querying IMF PortWatch …')}</div>}
            <ol className="mil-hot choke-list">
              {chokes.map((k) => (
                <li key={k.id} onClick={() => { if (!settings.chokepoints) update('chokepoints', true); setTimeout(() => onSelect('chokepoints', k.id), 300); }} title={tr(`Stand ${k.last} · vor einem Jahr ${k.prevYear7 ?? '–'} pro Tag`, `As of ${k.last} · a year ago ${k.prevYear7 ?? '–'} per day`)}>
                  <span className="k" style={swatch(changeColor(k.change))} />
                  <span>{k.name}</span>
                  <Spark data={k.weekly} color={changeColor(k.change)} />
                  <span className="d">{k.avg7 != null ? Math.round(k.avg7) : '–'}<small>{k.change != null ? tr(`${k.change > 0 ? '+' : ''}${Math.round(k.change)} %`, `${k.change > 0 ? '+' : ''}${Math.round(k.change)}%`) : ''}</small></span>
                </li>
              ))}
            </ol>
          </section>

          <section className="mil-sec">
            <h3>{tr('Unterseekabel & Pipelines', 'Submarine cables & pipelines')}
              <label className="mil-toggle"><input type="checkbox" checked={settings.cables} onChange={(e) => update('cables', e.target.checked)} /> {tr('Globus', 'Globe')}</label>
            </h3>
            {extra.cables.loaded
              ? <div className="dim">{tr(`${extra.cables.cables} Unterseekabel${extra.cables.pipes ? `, ${extra.cables.pipes} Pipelines` : ''}. Ein Kabel anklicken zeigt Betreiber und Anlandungen.`, `${extra.cables.cables} submarine cables${extra.cables.pipes ? `, ${extra.cables.pipes} pipelines` : ''}. Click a cable to see operators and landing points.`)}</div>
              : <div className="dim">{extra.cables.loading ? tr('wird geladen …', 'loading …') : extra.cables.error ? tr(`Nicht verfügbar: ${extra.cables.error}`, `Unavailable: ${extra.cables.error}`) : tr('Einschalten zeigt rund 700 Unterseekabel (TeleGeography).', 'Switch on to show about 700 submarine cables (TeleGeography).')}</div>}
            {extra.cables.loaded && !extra.cables.pipeFiles && (
              <div className="dim">
                {tr('Pipelines: Global Energy Monitor gibt die Verläufe nur über ein Formular heraus (kostenlos, CC BY 4.0). Die GeoJSON-Dateien des Gas- und Öl-Trackers unter ',
                  'Pipelines: Global Energy Monitor only releases the routes via a form (free, CC BY 4.0). Put the GeoJSON files of the gas and oil trackers in ')}
                <code>data/pipelines</code>
                {tr(' ablegen – dann erscheinen sie hier (Gas hellblau, Öl orange).', ' – then they appear here (gas light blue, oil orange).')}
              </div>
            )}
          </section>

          <section className="mil-sec">
            <h3>{tr('Stromflüsse Europa', 'Power flows in Europe')}
              <label className="mil-toggle"><input type="checkbox" checked={settings.power} onChange={(e) => update('power', e.target.checked)} /> {tr('Globus', 'Globe')}</label>
            </h3>
            {!settings.power ? <div className="dim">{tr('Einschalten zeigt die Stromflüsse über die Grenzen (energy-charts.info, Fraunhofer ISE). Der erste Abruf dauert etwa 30 Sekunden.', 'Switch on to show cross-border power flows (energy-charts.info, Fraunhofer ISE). The first request takes about 30 seconds.')}</div> : (
              <>
                {extra.power.error && <div className="dim">{tr('Nicht verfügbar', 'Unavailable')}: {extra.power.error}</div>}
                {extra.power.loading && !extra.power.loaded && <div className="dim">{tr('wird geladen … (etwa 30 Sekunden)', 'loading … (about 30 seconds)')}</div>}
                {extra.power.loaded && (
                  <>
                    <div className="dim">{tr('Stand', 'As of')} {extra.power.t ? new Date(extra.power.t).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' }) : '–'} · {tr('größte Flüsse:', 'largest flows:')}</div>
                    <ol className="mil-hot">
                      {extra.power.flows.slice(0, 8).map((f: any, i: number) => (
                        <li key={`${f.from}${f.to}`} onClick={() => onSelect('power', String(i))}>
                          <span className="k" style={swatch('#ffe066')} />
                          <span><Flag cc={f.from} /> → <Flag cc={f.to} /> {f.fromName} → {f.toName}</span>
                          <span className="d">{f.gw.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} GW</span>
                        </li>
                      ))}
                    </ol>
                    <h4>{tr('Saldo je Land', 'Balance per country')}</h4>
                    <ol className="eco-bars power-bal">
                      {extra.power.balance.map((b: any) => (
                        <li key={b.cc}>
                          <span className="nm"><Flag cc={b.cc} /> {b.name}</span>
                          <span className="bar"><i style={{ width: `${Math.min(100, Math.abs(b.gw) * 15)}%`, background: b.gw < 0 ? EXPORT : IMPORT }} /></span>
                          <span className="v">{b.gw > 0 ? '+' : ''}{b.gw.toLocaleString(LOCALE, { maximumFractionDigits: 1 })}</span>
                        </li>
                      ))}
                    </ol>
                    <div className="dim">{tr('GW · grün: Land exportiert, blau: Land importiert (Summe über die erfassten Grenzen).', 'GW · green: country exports, blue: country imports (sum over the covered borders).')}</div>
                  </>
                )}
              </>
            )}
          </section>
          <p className="note">{tr('Meerengen: IMF PortWatch (aus AIS, einige Tage Verzug). Kabel: TeleGeography Submarine Cable Map (CC BY-NC-SA). Strom: energy-charts.info (CC BY 4.0).', 'Chokepoints: IMF PortWatch (from AIS, a few days delay). Cables: TeleGeography Submarine Cable Map (CC BY-NC-SA). Power: energy-charts.info (CC BY 4.0).')}</p>
        </>
      )}
    </aside>
  );
}
