'use client';

// Länderfarben: Auswahl der Kennzahl und Legende unten links.
import { useEffect, useState } from 'react';
import { metricGroups } from '@/lib/globe/metrics';
import type { ChoroSummary } from './types';
import { tr } from '@/lib/i18n';

export function ChoroSelect({ value, onChange, groups }: { value: string; onChange: (v: string) => void; groups?: string[] }) {
  const all = metricGroups().filter((g) => !groups || groups.includes(g.group));
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={tr('Kennzahl für die Länderfarben', 'Metric for the country colors')}>
      <option value="off">{tr('aus', 'off')}</option>
      {all.map((g) => (
        <optgroup key={g.group} label={g.name}>
          {g.list.map((m: { key: string; name: string }) => <option key={m.key} value={m.key}>{m.name}</option>)}
        </optgroup>
      ))}
      {groups && !all.some((g) => g.list.some((m: { key: string }) => m.key === value)) && value !== 'off' && <option value={value}>{tr('andere Kennzahl', 'other metric')}</option>}
    </select>
  );
}

export function useChoro(engine: any) {
  const [s, setS] = useState<ChoroSummary | null>(null);
  useEffect(() => {
    if (!engine) return;
    const draw = () => setS(engine.layers.choro.summary());
    draw();
    const timer = setInterval(draw, 1000);
    return () => clearInterval(timer);
  }, [engine]);
  return s;
}

export function ChoroLegend({ engine, onClose }: { engine: any; onClose: () => void }) {
  const s = useChoro(engine);
  if (!s?.metric) return null;
  return (
    <div id="choro-legend" role="figure" aria-label={tr(`Legende: ${s.name}`, `Legend: ${s.name}`)}>
      <div className="cl-head">
        <b>{s.name}</b>
        <span className="dim">{s.loading ? tr('wird geladen …', 'loading …') : s.error ? tr(`nicht verfügbar: ${s.error}`, `unavailable: ${s.error}`) : tr(`${s.source}${s.year ? `, bis ${s.year}` : ''} · ${s.count ?? 0} Länder`, `${s.source}${s.year ? `, up to ${s.year}` : ''} · ${s.count ?? 0} countries`)}</span>
        <button className="x" onClick={onClose} aria-label={tr('Länderfarben ausschalten', 'Turn off country colors')}>✕</button>
      </div>
      <ol className="cl-steps">
        {s.legend?.map((l) => <li key={l.label}><i style={{ background: l.color }} />{l.label}</li>)}
      </ol>
    </div>
  );
}
