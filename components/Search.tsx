'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { SearchResult } from './types';
import { tr } from '@/lib/i18n';

function parseCoords(q: string) {
  let m = q.match(/^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/i);
  if (!m) m = q.match(/^\s*(-?\d{1,2}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)\s*$/);
  if (!m) return null;
  const lat = parseFloat(m[1].replace(',', '.')), lon = parseFloat(m[2].replace(',', '.'));
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

type Place = { name: string; lat: number; lon: number; bbox?: number[] };

// Suche nach Koordinaten, geladenen Objekten (Flug, Satellit, …) und Orten (OpenStreetMap).
export function Search({ engine, inputRef }: { engine: any; inputRef: RefObject<HTMLInputElement | null> }) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<SearchResult[]>([]);
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const q = query.trim();
    const mine = ++seq.current;
    const show = (list: SearchResult[]) => { setItems(list); setActive(list.length ? 0 : -1); setOpen(list.length > 0); };
    if (!engine || q.length < 2) { show([]); return; }
    const timer = setTimeout(async () => {
      const coords = parseCoords(q);
      const local: SearchResult[] = coords ? [{ label: `${coords.lat}, ${coords.lon}`, sub: tr('Koordinaten', 'Coordinates'), ...coords }] : [];
      local.push(...engine.searchLocal(q));
      show(local.slice(0, 12));
      if (coords || q.length < 3) return;
      try {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`, { cache: 'no-store' });
        if (!res.ok) return;
        const places: Place[] = await res.json();
        if (mine !== seq.current) return;
        show([
          ...local.slice(0, 8),
          ...places.map((p) => ({ ...p, label: p.name.split(',').slice(0, 3).join(','), sub: tr('Ort · OpenStreetMap', 'Place · OpenStreetMap') })),
        ]);
      } catch { /* Ortssuche nicht verfügbar – lokale Treffer bleiben */ }
    }, 350);
    return () => clearTimeout(timer);
  }, [query, engine]);

  function choose(r: SearchResult) {
    setOpen(false);
    inputRef.current?.blur();
    engine?.goTo(r);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
    } else if (e.key === 'Enter') {
      if (items[active]) choose(items[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      inputRef.current?.blur();
    }
  }

  return (
    <div className="search">
      <input
        id="search" ref={inputRef} type="search" value={query}
        placeholder={tr('Ort, Koordinaten, Flug, Satellit …', 'Place, coordinates, flight, satellite …')} autoComplete="off" spellCheck={false} aria-label={tr('Suche', 'Search')}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => setOpen(items.length > 0)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      <ul id="search-results" className={open ? '' : 'hidden'} role="listbox">
        {items.map((r, i) => (
          <li
            key={`${r.layer ?? 'ort'}:${r.id ?? r.label}:${i}`} role="option" aria-selected={i === active}
            className={i === active ? 'active' : ''}
            onMouseDown={(e) => { e.preventDefault(); choose(r); }}
          >
            {r.label}<small>{r.sub ?? ''}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}
