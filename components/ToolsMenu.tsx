'use client';

// Menü „Werkzeuge“ in der Kopfleiste: fertige Ansichten (Ebenen-Profile) und alle Werkzeuge mit
// ihrer Taste. Funktioniert auch auf schmalen Bildschirmen, wo nicht alle Knöpfe Platz haben.
import { useEffect, useRef, useState } from 'react';
import type { Settings } from './types';
import { lang, setLang, tr } from '@/lib/i18n';

export type Preset = { key: string; name: string; desc: string; s: Partial<Settings>; panel?: 'mil' | 'eco' };
export type ToolItem = { key: string; name: string; kbd?: string; on?: boolean; badge?: number; run: () => void };

export function ToolsMenu({ presets, current, onPreset, tools }: {
  presets: Preset[];
  current: string | null;
  onPreset: (p: Preset) => void;
  tools: ToolItem[];
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Schließen bei Klick daneben oder Escape
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); e.stopPropagation(); } };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc, true);
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc, true); };
  }, [open]);

  return (
    <div className="tools-menu" ref={ref}>
      <button className={`tb-btn${open ? ' on' : ''}`} id="btn-tools" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} title={tr('Ansichten, Werkzeuge und Sprache', 'Views, tools and language')}>
        {tr('WERKZEUGE', 'TOOLS')} ▾
      </button>
      {open && (
        <div className="tm-pop" role="menu">
          <div className="tm-head">{tr('Ansicht', 'View')}</div>
          {presets.map((p) => (
            <button key={p.key} role="menuitemradio" aria-checked={current === p.key} className={current === p.key ? 'on' : ''}
              onClick={() => { onPreset(p); setOpen(false); }}>
              <span className="tm-mark">{current === p.key ? '●' : ''}</span>
              <span>{p.name}<small>{p.desc}</small></span>
            </button>
          ))}
          <div className="tm-head">{tr('Werkzeuge', 'Tools')}</div>
          {tools.map((t) => (
            <button key={t.key} role="menuitem" className={t.on ? 'on' : ''} onClick={() => { t.run(); setOpen(false); }}>
              <span className="tm-mark">{t.on ? '✓' : ''}</span>
              <span>{t.name}{t.badge ? <span className="badge">{t.badge}</span> : null}</span>
              {t.kbd && <kbd>{t.kbd}</kbd>}
            </button>
          ))}
          <div className="tm-head">Sprache · Language</div>
          {([['de', 'Deutsch'], ['en', 'English']] as const).map(([k, name]) => (
            <button key={k} role="menuitemradio" aria-checked={lang === k} className={lang === k ? 'on' : ''} lang={k}
              onClick={() => { setOpen(false); if (lang !== k) setLang(k); }}>
              <span className="tm-mark">{lang === k ? '●' : ''}</span>
              <span>{name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
