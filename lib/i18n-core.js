// Zweisprachigkeit (Deutsch/Englisch), ohne Abhängigkeiten – gilt für Server, Browser und Skripte.
//
// Server: L(de, en) liefert einen markierten String, der beide Fassungen enthält. So bleiben
// zwischengespeicherte Daten sprachneutral; erst die Antwort (app/api/[...path]/route.ts → json())
// löst die Marken mit resolve() in die Sprache der Anfrage auf. Marken dürfen geschachtelt sein
// (L(`${L('a', 'b')} …`, …)), aber markierte Strings nicht zerschneiden (slice, substring) –
// nur als Ganzes in Texte einsetzen.
// Browser: dort lieber tr() aus lib/i18n.js – die Sprache steht beim Laden der Seite fest.

export const LANGS = ['de', 'en'];
export const COOKIE = 'wb-lang';

const OPEN = '';
const SEP = '';
const CLOSE = '';
const INNER = /([^-]*)([^-]*)/g;

/** Text in beiden Sprachen; ohne englische Fassung bleibt es beim deutschen Text. */
export function L(de, en) {
  const d = String(de ?? '');
  if (en == null) return d;
  const e = String(en);
  return d === e ? d : OPEN + d + SEP + e + CLOSE;
}

/** Marken eines Strings (auch eines ganzen JSON-Texts) in die gewünschte Sprache auflösen. */
export function resolve(s, lang) {
  if (typeof s !== 'string' || !s.includes(OPEN)) return s;
  const pick = lang === 'en' ? '$2' : '$1';
  let prev;
  do {
    prev = s;
    s = s.replace(INNER, pick);
  } while (s !== prev && s.includes(OPEN));
  return s;
}

/** Wie resolve(), aber für ganze Objekte/Arrays (z. B. Kataloge, die direkt in React landen). */
export function resolveDeep(v, lang) {
  if (typeof v === 'string') return resolve(v, lang);
  if (Array.isArray(v)) return v.map((x) => resolveDeep(x, lang));
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = resolveDeep(x, lang);
    return out;
  }
  return v;
}

/** Übersetzer für eine feste Sprache: tr('Deutsch', 'English'). */
export const makeTr = (lang) => (de, en) => (lang === 'en' ? (en ?? de) : de);

/** Sprache aus Cookie-Kopfzeile und Accept-Language (Server). Ohne Angabe: Deutsch. */
export function langFrom(cookieHeader, acceptLanguage) {
  const m = /(?:^|;\s*)wb-lang=(de|en)\b/.exec(cookieHeader ?? '');
  if (m) return m[1];
  const first = String(acceptLanguage ?? '').split(',')[0].trim().toLowerCase();
  if (!first) return 'de';
  return first.startsWith('de') ? 'de' : 'en';
}

export const localeOf = (lang) => (lang === 'en' ? 'en-GB' : 'de-DE');
