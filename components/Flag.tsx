'use client';

// Kleine Landesflagge (flagcdn.com). Windows zeigt keine Flaggen-Emojis, deshalb Bilder;
// lädt ein Bild nicht, steht der Ländercode da.
import { useState } from 'react';

export function Flag({ cc, title }: { cc: string | null | undefined; title?: string }) {
  const [bad, setBad] = useState(false);
  const code = String(cc ?? '').toLowerCase();
  if (!/^[a-z]{2}$/.test(code) || bad) return <span className="flag flag-txt" title={title}>{code ? code.toUpperCase() : '··'}</span>;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- winziges Fremdbild, keine Optimierung nötig
    <img className="flag" src={`https://flagcdn.com/w40/${code}.png`} alt={code.toUpperCase()} title={title} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} />
  );
}
