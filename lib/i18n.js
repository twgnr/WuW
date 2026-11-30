// Sprache im Browser (Deutsch/Englisch). Steht beim Laden der Seite fest: setLang() merkt die Wahl
// im Cookie (damit auch der Server Antworten in der Sprache liefert) und lädt die Seite neu.
// Keine Cesium-Abhängigkeit – React-Komponenten dürfen das direkt importieren.
//
//   tr('Ebenen', 'Layers')                       – fester Text
//   tr(`vor ${m} min`, `${m} min ago`)           – mit Werten
//   num(1234.5, 1) → „1.234,5“ bzw. „1,234.5“    – Zahlen
//   new Date(t).toLocaleString(LOCALE, …)        – Datum/Uhrzeit
import { COOKIE, L, localeOf, makeTr, resolve } from './i18n-core';

export { L };

function detect() {
  try {
    const m = /(?:^|;\s*)wb-lang=(de|en)\b/.exec(document.cookie);
    if (m) return m[1];
  } catch { /* kein Cookie-Zugriff */ }
  try {
    const l = (navigator.languages?.[0] ?? navigator.language ?? 'de').toLowerCase();
    return l.startsWith('de') ? 'de' : 'en';
  } catch {
    return 'de';
  }
}

function writeCookie(l) {
  try {
    document.cookie = `${COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
  } catch { /* gesperrt */ }
}

/** 'de' | 'en' – auf dem Server immer 'de' (die Oberfläche läuft nur im Browser). */
export const lang = typeof window === 'undefined' ? 'de' : detect();
export const EN = lang === 'en';
/** Für toLocaleString / Intl */
export const LOCALE = localeOf(lang);

if (typeof window !== 'undefined') {
  // Ohne Cookie wüsste der Server nur Accept-Language – gleichziehen, damit Antworten passen.
  if (!/(?:^|;\s*)wb-lang=/.test(document.cookie ?? '')) writeCookie(lang);
  try { document.documentElement.lang = lang; } catch { /* egal */ }
}

export const tr = makeTr(lang);

/** Zahl im Format der Sprache, mit fester Zahl Nachkommastellen. */
export function num(n, digits = 0) {
  const v = Number(n);
  if (!Number.isFinite(v)) return String(n);
  return v.toLocaleString(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Marken aus L() (falls ein Text doch unaufgelöst ankommt) in die aktuelle Sprache auflösen. */
export const res = (s) => resolve(s, lang);

/** Sprache umschalten: Cookie setzen und neu laden (Beschriftungen auf dem Globus inklusive). */
export function setLang(l) {
  if (l !== 'de' && l !== 'en') return;
  writeCookie(l);
  try { localStorage.setItem('wuw:lang', JSON.stringify(l)); } catch { /* privater Modus */ }
  location.reload();
}
