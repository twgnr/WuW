'use client';

import { useEffect, useState } from 'react';
import type { HudSnapshot } from './types';

/** Vergleich über den Inhalt – die Schnappschüsse sind klein und werden jedes Mal neu gebaut. */
export const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Teil der HUD-Werte, viermal pro Sekunde aus der Engine gelesen.
 * Jede Komponente fragt selbst und rendert nur neu, wenn sich ihr Teil geändert hat. Läge der
 * Schnappschuss im Zustand der Wurzelkomponente, würde viermal pro Sekunde die ganze Oberfläche
 * neu gerendert. `select` und `same` müssen stabil sein (Funktionen auf Modulebene).
 */
export function useHud<T>(engine: any, select: (s: HudSnapshot) => T, same: (a: T, b: T) => boolean = sameJson): T | null {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    if (!engine) return;
    const tick = () => {
      const next = select(engine.hud.snapshot());
      setValue((prev) => (prev !== null && same(prev, next) ? prev : next));
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [engine, select, same]);
  return value;
}
