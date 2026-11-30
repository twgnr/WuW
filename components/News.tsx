'use client';

// Nachrichten-Fenster (oben „NACHRICHTEN“): Liste der verorteten Meldungen des Nachrichtentischs
// (lib/globe/layers/news.js). Themenfilter wirkt auch auf die Pins auf dem Globus; ein Klick auf
// eine Meldung fliegt hin und öffnet die Infoleiste.
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { NEWS_SHORT, NEWS_TOPICS } from '@/lib/globe/constants';
import { tr } from '@/lib/i18n';

type Story = {
  id: string; title: string; place: string; topic: string; t: number; breaking?: boolean; teaser?: string;
  links: { src: string; name?: string; title: string; url: string; lang?: string }[];
};
type Snapshot = { list: Story[]; fetched: number; loaded: boolean; error: string | null; topics: string[] | null };

const TOPICS = NEWS_TOPICS as Record<string, { name: string; color: string }>;
const SHORT = NEWS_SHORT as Record<string, string>;
const topicOf = (s: Story) => (TOPICS[s.topic] ? s.topic : 'other');
const swatch = (c: string) => ({ '--c': c }) as CSSProperties;

function age(ms: number) {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 1) return tr('gerade eben', 'just now');
  if (m < 60) return tr(`vor ${m} min`, `${m} min ago`);
  const h = Math.round(m / 60);
  return h < 48 ? tr(`vor ${h} h`, `${h} h ago`) : tr(`vor ${Math.round(h / 24)} d`, `${Math.round(h / 24)} d ago`);
}

function snapshot(layer: any): Snapshot {
  return {
    list: layer.list(), fetched: layer.fetched ?? 0, loaded: Boolean(layer.state?.loaded),
    error: layer.state?.error ?? null, topics: layer.topics ?? null,
  };
}

export function NewsPanel({ engine, layerOn, onEnable, onPick, onClose }: {
  engine: any;
  /** Ebene „Nachrichten“ eingeschaltet */
  layerOn: boolean;
  onEnable: () => void;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [q, setQ] = useState('');
  const [order, setOrder] = useState<'top' | 'new'>('top');
  const [, setNow] = useState(0); // Altersangaben auffrischen

  // Ohne die Ebene gäbe es keine Meldungen – beim Öffnen einschalten
  useEffect(() => { if (engine && !layerOn) onEnable(); }, [engine, layerOn, onEnable]);

  // Stand der Ebene regelmäßig lesen; neu rendern nur, wenn neue Daten oder ein anderer Filter
  useEffect(() => {
    const layer = engine?.layers?.news;
    if (!layer) return;
    const read = () => setSnap((prev) => {
      const next = snapshot(layer);
      return prev && prev.fetched === next.fetched && prev.list === next.list && prev.error === next.error
        && String(prev.topics) === String(next.topics) ? prev : next;
    });
    read();
    const timer = setInterval(read, 1500);
    const clock = setInterval(() => setNow(Date.now()), 60_000);
    return () => { clearInterval(timer); clearInterval(clock); };
  }, [engine]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of snap?.list ?? []) m.set(topicOf(s), (m.get(topicOf(s)) ?? 0) + 1);
    return m;
  }, [snap?.list]);

  const active = snap?.topics ?? null;
  const toggleTopic = (key: string) => {
    const layer = engine?.layers?.news;
    if (!layer) return;
    const cur = new Set(active ?? []);
    if (cur.has(key)) cur.delete(key); else cur.add(key);
    layer.setTopics(cur.size ? [...cur] : null);
    setSnap(snapshot(layer));
  };
  const allTopics = () => { engine?.layers?.news?.setTopics(null); if (engine?.layers?.news) setSnap(snapshot(engine.layers.news)); };

  const shown = useMemo(() => {
    const u = q.trim().toLowerCase();
    let list = (snap?.list ?? []).filter((s) => !active || active.includes(topicOf(s)));
    if (u) list = list.filter((s) => s.title.toLowerCase().includes(u) || s.place.toLowerCase().includes(u) || s.links.some((l) => l.title.toLowerCase().includes(u)));
    if (order === 'new') list = [...list].sort((a, b) => b.t - a.t);
    return list;
  }, [snap?.list, active, q, order]);

  const sources = (s: Story) => [...new Set(s.links.map((l) => SHORT[l.src] ?? l.name ?? l.src))];

  return (
    <aside id="panel-news" className="panel">
      <h2>{tr('Nachrichten', 'News')} <button className="x" onClick={onClose} aria-label={tr('Schließen', 'Close')}>✕</button></h2>
      <p className="dim news-status">
        {!snap || (!snap.loaded && !snap.error) ? tr('lädt …', 'loading …')
          : snap.error && !snap.list.length ? `${tr('nicht verfügbar', 'unavailable')}: ${snap.error}`
          : <>{snap.list.length} {tr('Meldungen am Ort des Geschehens', 'reports where they happen')}{snap.fetched ? ` · ${tr('Stand', 'As of')} ${age(Date.now() - snap.fetched)}` : ''}{snap.error ? tr(' · Aktualisierung gestört', ' · update failing') : ''}</>}
      </p>

      <div className="mil-cats news-topics">
        <button className={active ? '' : 'on'} onClick={allTopics}>{tr('Alle', 'All')}</button>
        {Object.entries(TOPICS).filter(([k]) => counts.get(k)).map(([k, t]) => (
          <button key={k} className={active?.includes(k) ? 'on' : ''} onClick={() => toggleTopic(k)} title={tr(`${t.name} – auch auf dem Globus filtern`, `${t.name} – also filter on the globe`)}>
            <span className="sw" style={swatch(t.color)} />{t.name} <span className="dim">{counts.get(k)}</span>
          </button>
        ))}
      </div>

      <div className="news-tools">
        <input type="text" placeholder={tr('Suchen (Ort, Stichwort) …', 'Search (place, keyword) …')} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="seg">
          <button className={order === 'top' ? 'on' : ''} onClick={() => setOrder('top')} title={tr('Mehrere Quellen und Eilmeldungen zuerst', 'Multiple sources and breaking news first')}>{tr('Wichtig', 'Top')}</button>
          <button className={order === 'new' ? 'on' : ''} onClick={() => setOrder('new')}>{tr('Neueste', 'Latest')}</button>
        </div>
      </div>

      <ol className="news-list">
        {shown.map((s) => {
          const t = TOPICS[topicOf(s)];
          const src = sources(s);
          return (
            <li key={s.id}>
              <button className="news-item" onClick={() => onPick(s.id)} title={tr('Auf dem Globus zeigen', 'Show on the globe')}>
                <span className="k" style={swatch(t.color)} />
                <span className="body">
                  {s.breaking && <span className="news-breaking">{tr('EILMELDUNG', 'BREAKING')}</span>}
                  <b>{s.title}</b>
                  <small>{s.place} · {src.join(', ')}{s.links.length > 1 ? ` (${s.links.length})` : ''} · {age(Date.now() - s.t)}</small>
                  {s.teaser && <span className="teaser">{s.teaser}</span>}
                </span>
              </button>
              {s.links[0]?.url && /^https?:\/\//.test(s.links[0].url) && (
                <a className="news-src" href={s.links[0].url} target="_blank" rel="noopener noreferrer" title={tr(`Bericht bei ${src[0]} öffnen`, `Open report at ${src[0]}`)}>↗</a>
              )}
            </li>
          );
        })}
        {snap?.loaded && !shown.length && <li className="dim">{tr('Keine Meldung passt.', 'No matching reports.')}</li>}
      </ol>
      <p className="note">{tr('Überschrift und Anriss der Anbieter, Ort automatisch aus dem Text erkannt (kann danebenliegen). Nur zur privaten Nutzung.', 'Headline and teaser from the publishers; location detected automatically from the text (may be off). For private use only.')}</p>
    </aside>
  );
}
