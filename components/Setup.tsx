'use client';

// Einrichtungsassistent: führt Schritt für Schritt durch alle optionalen Zugänge, mit Links zum
// Anlegen der Konten, Prüfung beim Dienst und Speichern in die .env (über /api/setup).
// Läuft auch auf dem Server (erste Darstellung) – deshalb die Sprache als Prop statt lib/i18n.js.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { STEPS, TESTABLE } from '@/lib/setup/catalog';
import { COOKIE, makeTr, resolveDeep } from '@/lib/i18n-core';

type Lang = 'de' | 'en';
type Tr = ReturnType<typeof makeTr>;

type Field = { key: string; label: string; type: 'secret' | 'text' | 'email' | 'number' | 'select'; public?: boolean; looks?: string; placeholder?: string; options?: [string, string][] };
type Step = { id: string; title: string; group: string; cost: string; unlocks: string; links?: { label: string; href: string }[]; how: string[]; note?: string; fields: Field[] };
type FieldState = { set: boolean; value?: string; hint?: string; src: 'file' | 'env' | 'override' | null };
type Status = { envExists: boolean; writable: boolean; reason: string | null; fields: Record<string, FieldState> };
type Check = { ok: boolean | null; msg: string; pending?: boolean };

const PAGES: string[] = ['welcome', ...(STEPS as unknown as Step[]).map((s) => s.id), 'summary'];
const CLEAR = '\u0000clear'; // Markierung „Eintrag entfernen“ (ein echter Wert kann kein NUL enthalten)

async function api(method: 'GET' | 'POST', body?: unknown) {
  const res = await fetch('/api/setup', {
    method, cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
  return j;
}

const srcText = (tr: Tr): Record<string, string> => ({
  file: tr('aus .env', 'from .env'),
  env: tr('von außerhalb der .env (Umgebungsvariable oder .env.local)', 'from outside the .env (environment variable or .env.local)'),
  override: tr('in .env, aber von einer Umgebungsvariablen oder .env.local überstimmt', 'in .env, but overridden by an environment variable or .env.local'),
});

export default function Setup({ lang, first, start }: { lang: Lang; first: boolean; start?: string }) {
  const tr = makeTr(lang);
  const steps = useMemo(() => resolveDeep(STEPS, lang) as unknown as Step[], [lang]);
  const SRC = useMemo(() => srcText(makeTr(lang)), [lang]);
  const [status, setStatus] = useState<Status | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [page, setPage] = useState(() => Math.max(0, PAGES.indexOf(start ?? '')));
  const [edits, setEdits] = useState<Record<string, string>>({}); // nur geänderte Felder
  const [show, setShow] = useState<Record<string, boolean>>({});
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ created: boolean; backup: boolean; keys: string[] } | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);

  const load = useCallback(() => api('GET').then((s) => { setStatus(s); setLoadErr(null); }).catch((e) => setLoadErr(e.message)), []);
  useEffect(() => { load(); }, [load]);

  // Änderungen gegenüber dem gespeicherten Stand (was beim Speichern geschickt wird)
  const changes = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(edits)) {
      const cur = status?.fields[k];
      if (v === CLEAR) { if (cur?.set) out[k] = ''; continue; }
      const field = steps.flatMap((s) => s.fields).find((f) => f.key === k);
      if (field?.type === 'secret') { if (v.trim() !== '') out[k] = v; continue; }
      if (v.trim() !== (cur?.value ?? '')) out[k] = v;
    }
    return out;
  }, [edits, status, steps]);
  const dirty = Object.keys(changes).length > 0;

  // Ungespeicherte Eingaben nicht versehentlich verlieren
  useEffect(() => {
    if (!dirty || saved) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, saved]);

  const setVal = (step: string, key: string, v: string) => {
    setEdits((e) => ({ ...e, [key]: v }));
    setChecks((c) => { const n = { ...c }; delete n[step]; return n; });
    setSaved(null);
  };
  const undo = (step: string, key: string) => {
    setEdits((e) => { const n = { ...e }; delete n[key]; return n; });
    setChecks((c) => { const n = { ...c }; delete n[step]; return n; });
  };

  const runCheck = async (step: Step) => {
    setChecks((c) => ({ ...c, [step.id]: { ok: null, msg: tr('Prüfe …', 'Checking …'), pending: true } }));
    const values: Record<string, string> = {};
    for (const f of step.fields) { const v = edits[f.key]; if (v && v !== CLEAR) values[f.key] = v; }
    try {
      const r = await api('POST', { action: 'test', step: step.id, values });
      setChecks((c) => ({ ...c, [step.id]: r }));
    } catch (e) {
      setChecks((c) => ({ ...c, [step.id]: { ok: false, msg: (e as Error).message } }));
    }
  };

  const save = async (values: Record<string, string>, thenGo?: string) => {
    setSaving(true); setSaveErr(null);
    try {
      const r = await api('POST', { action: 'save', values });
      setStatus(r.status);
      setEdits({});
      setSaved({ created: r.created, backup: r.backup, keys: r.keys });
      if (thenGo) window.location.href = thenGo;
    } catch (e) {
      setSaveErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const go = (i: number) => { setPage(Math.max(0, Math.min(PAGES.length - 1, i))); document.querySelector('.su-main')?.scrollTo(0, 0); };

  // Zustand eines Schritts für die Seitenleiste
  const stepState = (s: Step) => {
    const c = checks[s.id];
    if (s.fields.some((f) => f.key in changes)) return c?.ok === true ? 'ok' : c?.ok === false ? 'bad' : 'new';
    if (c?.ok === false) return 'bad';
    return s.fields.some((f) => status?.fields[f.key]?.set) ? 'set' : '';
  };

  if (loadErr) {
    return (
      <div className="setup"><div className="su-wrap"><Header lang={lang} />
        <div className="su-card"><p className="su-err">{loadErr}</p><a className="su-btn" href="/">{tr('Zum Globus', 'To the globe')}</a></div>
      </div></div>
    );
  }
  if (!status) return <div className="setup"><div className="su-wrap"><Header lang={lang} /><p className="dim">{tr('Lade …', 'Loading …')}</p></div></div>;

  const id = PAGES[page];
  const step = steps.find((s) => s.id === id);

  return (
    <div className="setup">
      <div className="su-wrap">
        <Header lang={lang} />
        {!status.writable && <div className="su-banner">{status.reason}</div>}
        <div className="su-grid">
          <nav className="su-nav" aria-label={tr('Schritte', 'Steps')}>
            {PAGES.map((p, i) => {
              const s = steps.find((x) => x.id === p);
              const prevGroup = i > 1 ? steps.find((x) => x.id === PAGES[i - 1])?.group : null;
              return (
                <div key={p}>
                  {s && s.group !== prevGroup && <div className="su-group">{s.group}</div>}
                  <button className={`su-navitem${i === page ? ' on' : ''}`} onClick={() => go(i)} aria-current={i === page ? 'step' : undefined}>
                    <span className={`su-dot ${s ? stepState(s) : ''}`} />
                    {p === 'welcome' ? 'Start' : p === 'summary' ? `${tr('Speichern', 'Save')}${dirty ? ` (${Object.keys(changes).length})` : ''}` : s?.title}
                  </button>
                </div>
              );
            })}
          </nav>

          <main className="su-main">
            {id === 'welcome' && (
              <section className="su-card">
                <h2>{tr('Willkommen', 'Welcome')}</h2>
                {first && (lang === 'en'
                  ? <p className="su-hint">First start: there is no <code>.env</code> yet. This wizard creates it.</p>
                  : <p className="su-hint">Erster Start: Es gibt noch keine <code>.env</code>. Dieser Assistent legt sie an.</p>)}
                <p>{tr(
                  'WUW läuft ohne jeden Schlüssel. Mit kostenlosen Konten bei einigen Anbietern kommen Zusatzebenen dazu – etwa 3D-Gelände, Schiffe, mehr Webcams oder häufigere Flugdaten.',
                  'WUW runs without any keys. Free accounts with a few providers add extra layers – such as 3D terrain, ships, more webcams or more frequent flight data.',
                )}</p>
                {lang === 'en' ? (
                  <ul className="su-list">
                    <li>Every step is <b>optional</b> and can be skipped.</li>
                    <li>Each service comes with links for creating the account and a short guide.</li>
                    <li>With <b>Check</b>, WUW tests the access directly with the provider.</li>
                    <li>At the end, the values go into the <code>.env</code> file in the project folder. It is excluded from Git; the previous version is backed up as <code>.env.bak</code>.</li>
                    <li>The wizard never shows saved secrets again – only that they are set.</li>
                  </ul>
                ) : (
                  <ul className="su-list">
                    <li>Jeder Schritt ist <b>optional</b> und lässt sich überspringen.</li>
                    <li>Zu jedem Dienst gibt es Links zum Anlegen des Kontos und eine kurze Anleitung.</li>
                    <li>Mit <b>Prüfen</b> testet WUW den Zugang direkt beim Anbieter.</li>
                    <li>Am Ende landen die Werte in der Datei <code>.env</code> im Projektordner. Sie ist von Git ausgenommen; die vorige Fassung wird als <code>.env.bak</code> gesichert.</li>
                    <li>Gespeicherte Geheimnisse zeigt der Assistent nie wieder an – nur, dass sie gesetzt sind.</li>
                  </ul>
                )}
                {lang === 'en'
                  ? <p className="dim">Available again later under “Tools → Setup” or <code>/setup</code>. Without a browser: <code>npm run setup</code> in the terminal.</p>
                  : <p className="dim">Später wieder erreichbar unter „Werkzeuge → Einrichtung“ oder <code>/setup</code>. Ohne Browser: <code>npm run setup</code> im Terminal.</p>}
                <div className="su-actions">
                  {!status.envExists && status.writable && (
                    <button className="su-btn ghost" disabled={saving} onClick={() => save({}, '/')}>{tr('Ohne Schlüssel starten', 'Start without keys')}</button>
                  )}
                  {status.envExists && <a className="su-btn ghost" href="/">{tr('Zum Globus', 'To the globe')}</a>}
                  <button className="su-btn primary" onClick={() => go(1)}>{tr("Los geht's →", "Let's go →")}</button>
                </div>
              </section>
            )}

            {step && (
              <section className="su-card">
                <div className="su-chips"><span className="su-chip">{step.group}</span><span className="su-chip cost">{step.cost}</span></div>
                <h2>{step.title}</h2>
                <p className="su-unlocks">{step.unlocks}</p>
                {step.links && (
                  <div className="su-links">
                    {step.links.map((l) => <a key={l.href} className="su-btn link" href={l.href} target="_blank" rel="noopener noreferrer">{l.label} ↗</a>)}
                  </div>
                )}
                <ol className="su-how">{step.how.map((h) => <li key={h}>{h}</li>)}</ol>
                {step.note && <p className="su-note">{step.note}</p>}

                <div className="su-fields">
                  {step.fields.map((f) => {
                    const cur = status.fields[f.key];
                    const edit = edits[f.key];
                    const clearing = edit === CLEAR;
                    const val = clearing ? '' : edit ?? (f.type === 'secret' ? '' : cur?.value ?? '');
                    const bad = f.looks && val.trim() && !new RegExp(f.looks).test(val.trim());
                    const inputId = `su-${f.key}`;
                    return (
                      <div key={f.key} className="su-field">
                        <label className="su-label" htmlFor={inputId}>{f.label} <code>{f.key}</code></label>
                        <span className="su-input">
                          {f.type === 'select' ? (
                            <select id={inputId} value={val} onChange={(e) => setVal(step.id, f.key, e.target.value)}>
                              {f.options!.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                            </select>
                          ) : (
                            <input
                              id={inputId}
                              type={f.type === 'secret' && !show[f.key] ? 'password' : f.type === 'number' ? 'text' : f.type}
                              inputMode={f.type === 'number' ? 'numeric' : undefined}
                              value={val} disabled={clearing} spellCheck={false} autoComplete="off"
                              placeholder={clearing ? tr('wird beim Speichern entfernt', 'will be removed on save') : f.type === 'secret' && cur?.set ? tr(`gespeichert (${cur.hint}) – leer lassen, um ihn zu behalten`, `saved (${cur.hint}) – leave empty to keep it`) : f.placeholder ?? ''}
                              onChange={(e) => setVal(step.id, f.key, e.target.value)}
                            />
                          )}
                          {f.type === 'secret' && !clearing && (
                            <button type="button" className="su-mini" aria-controls={inputId} onClick={() => setShow((s) => ({ ...s, [f.key]: !s[f.key] }))}>
                              {show[f.key] ? tr('verbergen', 'hide') : tr('zeigen', 'show')}
                            </button>
                          )}
                          {cur?.set && f.type !== 'select' && (
                            <button type="button" className="su-mini" onClick={() => (clearing ? undo(step.id, f.key) : setVal(step.id, f.key, CLEAR))}>
                              {clearing ? tr('doch behalten', 'keep after all') : tr('entfernen', 'remove')}
                            </button>
                          )}
                        </span>
                        <span className="su-sub">
                          {cur?.set ? <>{tr('gesetzt', 'set')}{cur.hint ? ` (${cur.hint})` : ''} · {SRC[cur.src ?? 'file']}</> : tr('noch nicht gesetzt', 'not set yet')}
                          {f.public && tr(' · geht an den Browser', ' · sent to the browser')}
                          {bad && <span className="su-warn">{tr(' · ungewöhnliches Format – bitte prüfen', ' · unusual format – please check')}</span>}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {checks[step.id] && (
                  <p className={`su-check ${checks[step.id].pending ? 'pending' : checks[step.id].ok === true ? 'ok' : checks[step.id].ok === false ? 'bad' : 'warn'}`} role="status">
                    {checks[step.id].pending ? '…' : checks[step.id].ok === true ? '✓' : checks[step.id].ok === false ? '✗' : '!'} {checks[step.id].msg}
                  </p>
                )}

                <div className="su-actions">
                  <button className="su-btn ghost" onClick={() => go(page - 1)}>{tr('← Zurück', '← Back')}</button>
                  {TESTABLE.has(step.id) && (
                    <button className="su-btn" disabled={!status.writable || checks[step.id]?.pending || !step.fields.every((f) => (edits[f.key] && edits[f.key] !== CLEAR) || (status.fields[f.key]?.set && edits[f.key] !== CLEAR))}
                      onClick={() => runCheck(step)}>{tr('Prüfen', 'Check')}</button>
                  )}
                  <button className="su-btn primary" onClick={() => go(page + 1)}>
                    {step.fields.some((f) => f.key in changes) ? tr('Weiter →', 'Next →') : tr('Überspringen →', 'Skip →')}
                  </button>
                </div>
              </section>
            )}

            {id === 'summary' && (
              <section className="su-card">
                <h2>{tr('Übersicht & Speichern', 'Overview & save')}</h2>
                <table className="su-table">
                  <thead><tr><th>{tr('Eintrag', 'Entry')}</th><th>{tr('Dienst', 'Service')}</th><th>{tr('Stand', 'Status')}</th></tr></thead>
                  <tbody>
                    {steps.flatMap((s) => s.fields.map((f) => {
                      const cur = status.fields[f.key];
                      const ch = changes[f.key];
                      const state = ch === '' ? <span className="su-warn">{tr('wird entfernt', 'will be removed')}</span>
                        : ch != null ? <span className="su-new">{tr('neu', 'new')}{f.type === 'secret' ? '' : `: ${ch}`}</span>
                        : cur?.set ? <span>{tr('gesetzt', 'set')}{cur.hint ? ` (${cur.hint})` : cur.value ? `: ${cur.value}` : ''}</span>
                        : <span className="dim">{tr('leer', 'empty')}</span>;
                      return (
                        <tr key={f.key}>
                          <td><code>{f.key}</code></td>
                          <td><button className="su-linkbtn" onClick={() => go(PAGES.indexOf(s.id))}>{s.title}</button></td>
                          <td>{state}</td>
                        </tr>
                      );
                    }))}
                  </tbody>
                </table>

                {saveErr && <p className="su-check bad">✗ {saveErr}</p>}
                {saved && (
                  <div className="su-check ok">
                    <p>✓ {lang === 'en'
                      ? `${saved.keys.length ? `${saved.keys.length} ${saved.keys.length === 1 ? 'entry' : 'entries'}` : 'File'} ${saved.created ? 'created in new .env' : 'saved to .env'}${saved.backup ? ' (previous version: .env.bak)' : ''}.`
                      : `${saved.keys.length ? `${saved.keys.length} Einträge` : 'Datei'} ${saved.created ? 'in neuer .env angelegt' : 'in .env gespeichert'}${saved.backup ? ' (vorige Fassung: .env.bak)' : ''}.`}</p>
                    <p className="dim">{tr(
                      'Die Zugänge wirken sofort; Karten- und 3D-Schlüssel (Cesium, Google) beim nächsten Laden des Globus. Nach einem Neustart des Servers liest WUW sie aus der .env.',
                      'The accounts take effect immediately; map and 3D keys (Cesium, Google) the next time the globe loads. After a server restart, WUW reads them from the .env.',
                    )}</p>
                  </div>
                )}

                <div className="su-actions">
                  <button className="su-btn ghost" onClick={() => go(page - 1)}>{tr('← Zurück', '← Back')}</button>
                  {(saved || !dirty) && <a className="su-btn" href="/">{tr('Zum Globus', 'To the globe')}</a>}
                  <button className="su-btn primary" disabled={!status.writable || saving || (!dirty && status.envExists)}
                    onClick={() => save(changes)}>
                    {saving ? tr('Speichere …', 'Saving …') : dirty
                      ? tr(`${Object.keys(changes).length} Änderung${Object.keys(changes).length === 1 ? '' : 'en'} speichern`, `Save ${Object.keys(changes).length} change${Object.keys(changes).length === 1 ? '' : 's'}`)
                      : status.envExists ? tr('Nichts zu speichern', 'Nothing to save') : tr('.env anlegen', 'Create .env')}
                  </button>
                </div>
              </section>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}

// Sprache umschalten: Cookie setzen (gilt auch für den Globus) und neu laden
function switchLang(l: Lang) {
  document.cookie = `${COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
  window.location.reload();
}

function Header({ lang }: { lang: Lang }) {
  const tr = makeTr(lang);
  const other: Lang = lang === 'de' ? 'en' : 'de';
  return (
    <header className="su-head">
      <a href="/" className="su-logo" title={tr('Zum Globus', 'To the globe')}>WUW</a>
      <span className="su-title">{tr('EINRICHTUNG · ZUGÄNGE & SCHLÜSSEL', 'SETUP · ACCOUNTS & KEYS')}</span>
      <button type="button" className="su-mini" style={{ marginLeft: 'auto', alignSelf: 'center' }} lang={other}
        title={lang === 'de' ? 'Switch to English' : 'Auf Deutsch umschalten'} onClick={() => switchLang(other)}>
        {other.toUpperCase()}
      </button>
    </header>
  );
}
