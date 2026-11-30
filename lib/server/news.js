// Nachrichtentisch: aktuelle Meldungen großer Nachrichtenangebote, verortet und zu Geschichten gebündelt.
// Quellen: tagesschau-API und frei abrufbare RSS-Feeds (DW, SPIEGEL, BBC, Al Jazeera, France 24, NPR,
// The Guardian). Übernommen werden nur Überschrift, ein kurzer Anriss und der Link – nie der Volltext.
//
// Verortung ohne Schlüssel und ohne Geodienst: Die Feeds tragen keine Koordinaten (auch die Geotags der
// tagesschau sind leer). Orte werden deshalb in Überschrift, Dachzeile/Rubrik/Schlagwörtern und Anriss
// gesucht – mit einem lokalen Ortsverzeichnis aus Ländern (Namen deutsch und englisch, Mittelpunkt aus
// dem CIA World Factbook), Regionen, Meeren und Städten (GeoNames cities15000, CC BY 4.0, einmal geladen
// und unter data/cache gespeichert). Mehrdeutige Namen ohne Hinweis im Text bleiben unberücksichtigt –
// dann lieber der Landesmittelpunkt als ein falscher Ort. Meldungen ohne erkennbaren Ort fallen weg.
import { inflateRawSync } from 'node:zlib';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { cached, fetchWithTimeout, mark, shared } from './sources.js';
import { economy } from './economy.js';
import { regionEn } from './countries.js';
import { L } from '../i18n-core.js';

const WINDOW = 36 * 3600_000; // nur Meldungen der letzten 36 Stunden
const TTL = 10 * 60_000;
const FEED_TTL = 9 * 60_000; // knapp unter der Gesamtlaufzeit: eine Erneuerung holt frische Feeds
const MAX_STORIES = 250;
const TEASER_MAX = 260;

// ───────────────────────── Quellen ─────────────────────────
// tagesschau: höchstens 60 Abrufe pro Stunde (Nutzungsbedingungen der API) – hier 4 je 9 Minuten.
const TS = 'https://www.tagesschau.de/api2u/news';
const FEEDS = [
  { key: 'dw', name: 'DW', lang: 'de', url: 'https://rss.dw.com/xml/rss-de-all' },
  { key: 'spiegel', name: 'DER SPIEGEL', lang: 'de', url: 'https://www.spiegel.de/ausland/index.rss' },
  { key: 'bbc', name: 'BBC News', lang: 'en', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
  { key: 'aljazeera', name: 'Al Jazeera', lang: 'en', url: 'https://www.aljazeera.com/xml/rss/all.xml' },
  { key: 'france24', name: 'France 24', lang: 'en', url: 'https://www.france24.com/en/rss' },
  { key: 'npr', name: 'NPR', lang: 'en', url: 'https://feeds.npr.org/1004/rss.xml' },
  { key: 'guardian', name: 'The Guardian', lang: 'en', url: 'https://www.theguardian.com/world/rss' },
];
export const NEWS_SOURCES = { tagesschau: 'tagesschau', ...Object.fromEntries(FEEDS.map((f) => [f.key, f.name])) };

// tagesschau-Regionen (regionId) → Bundesland
const TS_REGIONS = {
  1: 'Baden-Württemberg', 2: 'Bayern', 3: 'Berlin', 4: 'Brandenburg', 5: 'Bremen', 6: 'Hamburg', 7: 'Hessen', 8: 'Mecklenburg-Vorpommern',
  9: 'Niedersachsen', 10: 'Nordrhein-Westfalen', 11: 'Rheinland-Pfalz', 12: 'Saarland', 13: 'Sachsen', 14: 'Sachsen-Anhalt', 15: 'Schleswig-Holstein', 16: 'Thüringen',
};

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', eacute: 'é', egrave: 'è', aacute: 'á', oacute: 'ó', iacute: 'í', ntilde: 'ñ', ccedil: 'ç', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»' };
const decode = (s) => String(s ?? '').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
  return ENT[e] ?? m;
});
const clean = (s) => decode(String(s ?? '').replace(/<!\[CDATA\[|\]\]>/g, '')).replace(/<[^>]+>/g, ' ').replace(/&(?:amp;)?[a-z]+;/gi, ' ').replace(/\s+/g, ' ').trim();

// Anriss: höchstens drei Sätze und TEASER_MAX Zeichen.
function teaser(s) {
  const t = clean(s);
  if (t.length <= TEASER_MAX) return t;
  const sentences = t.match(/[^.!?]+[.!?]+["“”»]?\s*/g) ?? [];
  let out = '';
  for (const x of sentences.slice(0, 3)) { if ((out + x).length > TEASER_MAX) break; out += x; }
  if (out.trim().length >= 60) return out.trim();
  return `${t.slice(0, TEASER_MAX).replace(/\s+\S*$/, '')} …`;
}

const SPORT_URL = /\/(sport|sports|sportschau|fussball|football)\//i;
const SPORT_TAG = /^(sport|sports|fußball|football|soccer|cricket|tennis|golf|rugby|afl|nrl|nba|nfl|nhl|formel 1|formula one|boxing|boxen|bundesliga|champions league|olympi|ski alpin|biathlon|handball)/i;

function rssItems(xml) {
  const out = [];
  const parts = xml.split(/<item[\s>]|<entry[\s>]/).slice(1);
  const get = (it, n) => { const m = new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`).exec(it); return m ? m[1] : ''; };
  for (const it of parts) {
    const title = clean(get(it, 'title'));
    let link = clean(get(it, 'link')) || /<link[^>]*href="([^"]+)"/.exec(it)?.[1] || '';
    link = decode(link).trim();
    const t = Date.parse(clean(get(it, 'pubDate') || get(it, 'dc:date') || get(it, 'published') || get(it, 'updated')));
    // Guardian: Anriss ist der erste Absatz der Beschreibung
    const rawDesc = get(it, 'description') || get(it, 'summary');
    const firstP = /<p>([\s\S]*?)<\/p>/i.exec(decode(rawDesc.replace(/<!\[CDATA\[|\]\]>/g, '')))?.[1];
    const cats = [...it.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/g)].map((m) => clean(m[1])).filter(Boolean);
    const geo = /<georss:point>\s*(-?[\d.]+)\s+(-?[\d.]+)\s*<\/georss:point>/.exec(it);
    if (!title || !/^https?:\/\//.test(link) || !Number.isFinite(t)) continue;
    out.push({ title, url: link, t, desc: teaser(firstP ?? rawDesc), cats, geo: geo ? [Number(geo[1]), Number(geo[2])] : null });
  }
  return out;
}

async function loadRss(f) {
  return cached(`news:feed:${f.key}`, FEED_TTL, async () => {
    try {
      const xml = await fetchWithTimeout(f.url, { as: 'text', timeout: 20000, headers: { Accept: 'application/rss+xml, application/xml, text/xml, */*' } });
      const all = rssItems(xml);
      if (!all.length && !/<rss|<feed/i.test(xml)) throw new Error(L('kein RSS in der Antwort', 'no RSS in the response'));
      const since = Date.now() - WINDOW;
      const list = all.filter((x) => x.t >= since && x.t <= Date.now() + 3600_000)
        .filter((x) => !SPORT_URL.test(x.url) && !x.cats.some((c) => SPORT_TAG.test(c)))
        .slice(0, 80)
        .map((x) => ({ src: f.key, lang: f.lang, title: x.title, teaser: x.desc, url: x.url, t: x.t, lead: x.cats.join(' · '), geo: x.geo }));
      mark(`news/${f.key}`, true, L(`${list.length} Meldungen (36 h) von ${all.length}`, `${list.length} reports (36 h) of ${all.length}`));
      return list;
    } catch (err) {
      mark(`news/${f.key}`, false, err.message);
      throw err;
    }
  });
}

function loadTagesschau() {
  return cached('news:feed:tagesschau', FEED_TTL, async () => {
    try {
      const urls = [TS, `${TS}?ressort=ausland`, `${TS}?ressort=inland`, `${TS}?ressort=wirtschaft`];
      const res = await Promise.allSettled(urls.map((u) => fetchWithTimeout(u, { timeout: 20000 })));
      if (res.every((r) => r.status === 'rejected')) throw res[0].reason;
      const seen = new Map();
      res.forEach((r, i) => {
        if (r.status !== 'fulfilled') return;
        const ressort = ['', 'ausland', 'inland', 'wirtschaft'][i];
        for (const n of r.value?.news ?? []) {
          const id = n.externalId ?? n.sophoraId;
          const prev = seen.get(id);
          if (prev) { if (!prev.ressort && (ressort || n.ressort)) prev.ressort = ressort || n.ressort; continue; }
          seen.set(id, { n, ressort: n.ressort ?? (ressort || null) });
        }
      });
      const since = Date.now() - WINDOW;
      const list = [];
      for (const { n, ressort } of seen.values()) {
        const url = n.shareURL ?? n.detailsweb;
        const t = Date.parse(n.date);
        if (!url || !n.title || !Number.isFinite(t) || t < since) continue;
        if (n.type !== 'story' && n.type !== 'webview') continue; // Kurzvideos „schnell informiert“ ohne Text
        if (SPORT_URL.test(url) || /sportschau\.de/.test(url)) continue;
        const tags = (n.tags ?? []).map((x) => x.tag).filter(Boolean);
        if (tags.some((x) => SPORT_TAG.test(x))) continue;
        const region = n.regionIds?.length === 1 ? TS_REGIONS[n.regionIds[0]] ?? null : null;
        list.push({
          src: 'tagesschau', lang: 'de', title: clean(n.title), teaser: teaser(n.firstSentence ?? ''), url, t,
          lead: [n.topline, ...tags.filter((x) => !/^(schnell informiert|eilmeldung|liveblog|faq)$/i.test(x))].filter(Boolean).map(clean).join(' · '),
          ressort, region, breaking: Boolean(n.breakingNews) || tags.some((x) => /^eilmeldung$/i.test(x)),
          // Regionalangebote der ARD: Sender nennen (NDR, WDR …)
          via: /tagesschau\.de/.test(url) ? null : (n.brandingImage?.copyright ?? new URL(url).hostname.replace(/^www\./, '').split('.')[0].toUpperCase()),
        });
      }
      mark('news/tagesschau', true, L(`${list.length} Meldungen (36 h)`, `${list.length} reports (36 h)`));
      return list;
    } catch (err) {
      mark('news/tagesschau', false, err.message);
      throw err;
    }
  });
}

// ───────────────────────── Ortsverzeichnis ─────────────────────────
const GEONAMES = 'https://download.geonames.org/export/dump/cities15000.zip';
const PLACES_FILE = 'geonames-places.json';
const PLACES_VERSION = 1;
// Länder mit Krieg oder Krise: dort auch kleinere Orte (Frontorte, Lager), sonst nur größere Städte
const CRISIS = new Set(['UA', 'IL', 'PS', 'LB', 'SY', 'SD', 'SS', 'SO', 'YE', 'CD', 'ML', 'BF', 'NE', 'MM', 'AF', 'HT', 'IQ', 'LY', 'ET', 'HT']);
const DACH = new Set(['DE', 'AT', 'CH']);

function unzipFirst(buf) {
  if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error(L('kein ZIP', 'not a ZIP file'));
  let size = buf.readUInt32LE(18);
  const method = buf.readUInt16LE(8);
  const start = 30 + buf.readUInt16LE(26) + buf.readUInt16LE(28);
  if (!size) {
    const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) throw new Error(L('ZIP ohne Verzeichnis', 'ZIP without directory'));
    size = buf.readUInt32LE(buf.readUInt32LE(eocd + 16) + 20);
  }
  const data = buf.subarray(start, start + size);
  return (method === 8 ? inflateRawSync(data) : data).toString('utf8');
}

const LATIN = /^[\p{Script=Latin}\p{M}][\p{Script=Latin}\p{M}\s'’.\-]*$/u;
// Wörter, die als Ortsnamen (oder Nebenformen) vorkommen, im Text aber fast immer etwas anderes meinen.
const NOT_PLACES = new Set([
  'Essen', 'Halle', 'Mobile', 'Reading', 'Nice', 'Split', 'Bath', 'Hope', 'Male', 'Sale', 'Most', 'Roma', 'Mosca', 'Gap', 'Bar', 'Goes', 'Marl',
  'Hof', 'Weil', 'Lauf', 'Brand', 'Mark', 'Kuna', 'Union', 'Independence', 'Providence', 'Paradise', 'Temple', 'Normal', 'Surprise', 'Enterprise',
  'Orange', 'Aurora', 'Phoenix', 'Mission', 'Victoria', 'Florence', 'Charlotte', 'Jackson', 'Lincoln', 'Austin', 'Columbia', 'Concord',
  'Leader', 'Nation', 'State', 'City', 'Center', 'Centre', 'Sankt', 'Saint', 'Santa', 'San', 'Nord', 'North', 'South', 'East', 'West', 'Neu', 'New',
  'Kurz', 'Mitte', 'Ost', 'Süd', 'Sur', 'Bad', 'Stadt', 'Land', 'Berg', 'Wald', 'Hafen', 'Burg', 'Dorf', 'Platz', 'Park', 'Port', 'Fort', 'Mont',
  'Rom', 'Ober', 'Unter', 'Alt', 'Groß', 'Klein', 'Mittel', 'Kampf', 'Krieg', 'Wahl', 'Angriff', 'Präsident', 'President', 'Minister', 'Police',
  'Polizei', 'Gaza City', 'Mali', 'Bergen', 'Winter', 'Sommer', 'Mai', 'March', 'August', 'Monday', 'Sunday', 'Friday', 'Black', 'White', 'Green',
  'Red', 'Blue', 'Golden', 'Mercedes', 'Mainz 05', 'Lima', 'Guinea', 'Congo', 'Kongo', 'Georgia', 'Jordan', 'Chad', 'Niger', 'Turkey', 'China',
  'Asia', 'Europa', 'Europe', 'Africa', 'Afrika', 'America', 'Amerika', 'Bundes', 'Royal', 'Hamas', 'Taliban', 'Kreml', 'Boulder', 'Eagle',
  'Cork', 'Derby', 'Wigan', 'Dover', 'Deal', 'March', 'Hull', 'Bolton', 'Mandal', 'Kota', 'Marino', 'Valle', 'Mar', 'Colon', 'Colón', 'Linden',
  'Aden', 'Basel', 'Liberty', 'Hampton', 'Pasadena', 'Jesus', 'Allah', 'Salem', 'Bethlehem', 'Nazareth', 'Mosul',
  // Vor- und Familiennamen, die zugleich Ortsnamen sind
  'Wolodymyr', 'Volodymyr', 'Vladimir', 'Wladimir', 'Duran', 'Jining', 'Mohammed', 'Muhammad', 'Ali', 'Hassan', 'Khan', 'Kumar', 'Singh', 'Lee', 'Kim',
  'Chen', 'Wang', 'Zhang', 'Rama', 'Sharif', 'Abbas', 'Gandhi', 'Bush', 'Carter', 'Johnson', 'Taylor', 'Martin', 'Thomas', 'Murray', 'Barrie', 'Nelson',
  'Gary', 'Laval', 'Kent', 'Morris', 'Harris', 'Grant', 'Jefferson', 'Franklin', 'Clinton', 'Dayton', 'Warren', 'Sterling', 'Bristol Bay',
  'Florida', 'Santa Clara', 'Trinidad', 'Concepción',
]);
// Kleinere, aber oft genannte Orte, die der GeoNames-Auszug nicht enthält: [Namen, Breite, Länge, Land, Einwohner, Hauptstadt]
const EXTRA_CITIES = [
  [['Venedig', 'Venice', 'Venezia'], 45.438, 12.327, 'it', 260_000, 0], [['Huljajpole', 'Huliaipole', 'Hulyaipole'], 47.66, 36.26, 'ua', 13_000, 0],
  [['Davos'], 46.80, 9.84, 'ch', 11_000, 0], [['Scharm el-Scheich', 'Sharm el-Sheikh', 'Sharm El-Sheikh'], 27.92, 34.33, 'eg', 70_000, 0],
  [['Cannes'], 43.55, 7.01, 'fr', 74_000, 0], [['Walldorf'], 49.30, 8.64, 'de', 15_000, 0], [['Starbase'], 25.99, -97.18, 'us', 500, 0],
  [['Cape Canaveral', 'Cap Canaveral'], 28.39, -80.60, 'us', 10_000, 0], [['Baikonur', 'Baikonur Cosmodrome', 'Kosmodrom Baikonur'], 45.92, 63.34, 'kz', 36_000, 0],
  [['Fukushima'], 37.75, 140.47, 'jp', 290_000, 0], [['Lampedusa'], 35.5, 12.6, 'it', 6_000, 0], [['Calais'], 50.95, 1.86, 'fr', 72_000, 0],
];
// Für die Stadt sind einige der gesperrten Namen trotzdem richtig, wenn der Zusammenhang stimmt
// (Land genannt oder Präposition davor: „in Essen“, nicht „Geld für Essen“)
const UNBLOCK =new Set(['Aden', 'Basel', 'Mosul', 'Bethlehem', 'Nazareth', 'Bergen', 'Lima', 'Rom', 'Florence', 'Victoria', 'Phoenix', 'Austin', 'Charlotte', 'Jackson', 'Lincoln', 'Aurora', 'Essen', 'Halle', 'Split', 'Nice', 'Reading']);
// Namen, die oft Personen meinen (Paris Hilton, Denzel Washington, Michael Jordan): nur ohne
// großgeschriebenes Nachbarwort als Ort werten.
// Im Deutschen sind alle Nomen großgeschrieben – dort nur die häufigsten Vornamen-Orte prüfen.
const PERSONLIKE = new Set(['Paris', 'Florence', 'Victoria', 'Jordan', 'Chad', 'Austin', 'Jackson', 'Lincoln', 'Charlotte', 'Phoenix', 'Sydney', 'Sofia',
  'Regina', 'Adelaide', 'Kingston', 'Hamilton', 'Wellington', 'Orlando', 'Madison', 'Aurora', 'Washington', 'Houston', 'Darwin', 'Georgia',
  'Lima', 'Santiago', 'Dallas', 'Denver', 'Tyler', 'Lafayette', 'Marion', 'Salvador', 'Montana', 'Dakota', 'Virginia', 'Carolina',
  'Columbus', 'Cleveland', 'Milan', 'Nice', 'Essen', 'Halle', 'Reading']);
const PERSONLIKE_DE = new Set(['Paris', 'Jordan', 'Chad', 'Sydney', 'Sofia', 'Victoria', 'Florence', 'Washington', 'Georgia', 'Austin', 'Jackson', 'Lincoln']);

async function loadGeonames(cacheDir) {
  const path = join(cacheDir, PLACES_FILE);
  let old = null;
  try {
    const age = Date.now() - (await stat(path)).mtimeMs;
    const saved = JSON.parse(await readFile(path, 'utf8'));
    if (saved.version === PLACES_VERSION) old = saved;
    if (old && age < 90 * 86400_000) { mark('geonames', true, L(`${old.rows.length} Orte (gespeichert)`, `${old.rows.length} places (cached)`)); return old; }
  } catch { /* noch nicht gespeichert */ }
  try {
    const txt = unzipFirst(await fetchWithTimeout(GEONAMES, { as: 'buffer', timeout: 120000 }));
    const rows = [];
    for (const line of txt.split('\n')) {
      const f = line.split('\t');
      if (f.length < 15) continue;
      const pop = Number(f[14]) || 0, cc = f[8], code = f[7];
      const keep = pop >= 150_000 || code === 'PPLC' || (code === 'PPLA' && pop >= 80_000) || (DACH.has(cc) && pop >= 40_000) || (CRISIS.has(cc) && pop >= 15_000);
      if (!keep) continue;
      const names = new Set([f[1], f[2]].filter((n) => n && n.length >= 3 && LATIN.test(n)));
      // Nebenformen (z. B. deutsche Namen: Moskau, Mailand, Kyjiw) für größere Städte und Krisengebiete
      if (pop >= 250_000 || code === 'PPLC' || CRISIS.has(cc) || DACH.has(cc)) {
        for (const a of f[3].split(',')) {
          if (a.length >= 4 && a.length <= 30 && LATIN.test(a) && /^\p{Lu}/u.test(a) && !/^\p{Lu}+$/u.test(a) && a.split(' ').length <= 4) names.add(a);
        }
      }
      rows.push([[...names], Math.round(Number(f[4]) * 1000) / 1000, Math.round(Number(f[5]) * 1000) / 1000, cc.toLowerCase(), pop, code === 'PPLC' ? 1 : 0]);
    }
    if (rows.length < 3000) throw new Error(L('zu wenige Orte', 'too few places'));
    const data = { version: PLACES_VERSION, rows };
    await mkdir(cacheDir, { recursive: true });
    await writeFile(path, JSON.stringify(data));
    mark('geonames', true, L(`${rows.length} Orte`, `${rows.length} places`));
    return data;
  } catch (err) {
    mark('geonames', false, err.message);
    if (old) return old;
    throw err;
  }
}

// Regionen, Inseln, Meere: [Namen, Breite, Länge, Land]
const REGIONS = [
  // Bundesländer
  [['Baden-Württemberg'], 48.66, 9.35, 'de'], [['Bayern', 'Bavaria', 'Freistaat Bayern'], 48.95, 11.4, 'de'], [['Brandenburg'], 52.45, 13.2, 'de'],
  [['Hessen', 'Hesse'], 50.6, 9.0, 'de'], [['Mecklenburg-Vorpommern'], 53.75, 12.5, 'de'], [['Niedersachsen', 'Lower Saxony'], 52.8, 9.3, 'de'],
  [['Nordrhein-Westfalen', 'NRW', 'North Rhine-Westphalia'], 51.45, 7.6, 'de'], [['Rheinland-Pfalz', 'Rhineland-Palatinate'], 49.9, 7.4, 'de'],
  [['Saarland'], 49.4, 6.95, 'de'], [['Sachsen', 'Saxony', 'Freistaat Sachsen'], 51.05, 13.35, 'de'], [['Sachsen-Anhalt', 'Saxony-Anhalt'], 51.95, 11.7, 'de'],
  [['Schleswig-Holstein'], 54.2, 9.8, 'de'], [['Thüringen', 'Thuringia'], 50.9, 11.0, 'de'], [['Oberbayern', 'Upper Bavaria'], 47.95, 11.6, 'de'],
  [['Ruhrgebiet', 'Ruhr'], 51.5, 7.2, 'de'], [['Zugspitze'], 47.421, 10.985, 'de'], [['Allgäu'], 47.7, 10.3, 'de'], [['Harz'], 51.75, 10.6, 'de'],
  [['Tirol', 'Tyrol'], 47.25, 11.4, 'at'], [['Südtirol', 'South Tyrol'], 46.65, 11.35, 'it'],
  // USA
  [['Alabama'], 32.8, -86.8, 'us'], [['Alaska'], 64.2, -152.5, 'us'], [['Arizona'], 34.3, -111.7, 'us'], [['Arkansas'], 34.9, -92.4, 'us'],
  [['Kalifornien', 'California'], 37.2, -119.5, 'us'], [['Colorado'], 39.0, -105.5, 'us'], [['Connecticut'], 41.6, -72.7, 'us'], [['Delaware'], 39.0, -75.5, 'us'],
  [['Florida'], 28.6, -82.4, 'us'], [['Georgia'], 32.7, -83.4, 'us', true], [['Hawaii'], 20.8, -156.3, 'us'], [['Idaho'], 44.4, -114.6, 'us'],
  [['Illinois'], 40.0, -89.2, 'us'], [['Indiana'], 39.9, -86.3, 'us'], [['Iowa'], 42.1, -93.5, 'us'], [['Kansas'], 38.5, -98.4, 'us'],
  [['Kentucky'], 37.5, -85.3, 'us'], [['Louisiana'], 31.1, -92.0, 'us'], [['Maine'], 45.4, -69.2, 'us'], [['Maryland'], 39.0, -76.8, 'us'],
  [['Massachusetts'], 42.3, -71.8, 'us'], [['Michigan'], 44.3, -85.4, 'us'], [['Minnesota'], 46.3, -94.3, 'us'], [['Mississippi'], 32.7, -89.7, 'us'],
  [['Missouri'], 38.4, -92.5, 'us'], [['Montana'], 47.0, -109.6, 'us'], [['Nebraska'], 41.5, -99.8, 'us'], [['Nevada'], 39.3, -116.6, 'us'],
  [['New Hampshire'], 43.7, -71.6, 'us'], [['New Jersey'], 40.2, -74.7, 'us'], [['New Mexico', 'New Mexiko', 'Neumexiko'], 34.4, -106.1, 'us'],
  [['New York State', 'Bundesstaat New York'], 42.9, -75.5, 'us'], [['North Carolina', 'Nord-Carolina', 'Nord-Karolina'], 35.6, -79.4, 'us'],
  [['North Dakota', 'Nord-Dakota'], 47.5, -100.5, 'us'], [['Ohio'], 40.3, -82.8, 'us'], [['Oklahoma'], 35.6, -97.5, 'us'], [['Oregon'], 43.9, -120.6, 'us'],
  [['Pennsylvania', 'Pennsylvanien'], 40.9, -77.8, 'us'], [['Rhode Island'], 41.7, -71.5, 'us'], [['South Carolina', 'Süd-Carolina', 'Süd-Karolina'], 33.9, -80.9, 'us'],
  [['South Dakota', 'Süd-Dakota'], 44.4, -100.2, 'us'], [['Tennessee'], 35.9, -86.4, 'us'], [['Texas'], 31.5, -99.3, 'us'], [['Utah'], 39.3, -111.7, 'us'],
  [['Vermont'], 44.1, -72.7, 'us'], [['Virginia'], 37.5, -78.8, 'us'], [['Washington State', 'Bundesstaat Washington'], 47.4, -120.5, 'us'],
  [['West Virginia'], 38.6, -80.6, 'us'], [['Wisconsin'], 44.6, -89.9, 'us'], [['Wyoming'], 43.0, -107.5, 'us'],
  [['Silicon Valley'], 37.39, -122.06, 'us'], [['Hollywood'], 34.09, -118.33, 'us'],
  // Kanada, Australien
  [['Quebec', 'Québec'], 52.0, -72.0, 'ca'], [['Ontario'], 50.0, -85.0, 'ca'], [['British Columbia', 'Britisch-Kolumbien'], 54.0, -125.0, 'ca'],
  [['Alberta'], 55.0, -115.0, 'ca'], [['Queensland'], -22.0, 145.0, 'au'], [['New South Wales', 'Neusüdwales'], -32.0, 147.0, 'au'],
  [['Tasmanien', 'Tasmania'], -42.0, 146.6, 'au'], [['Westaustralien', 'Western Australia'], -25.0, 122.0, 'au'], [['Northern Territory'], -19.5, 133.0, 'au'],
  // Nahost, Ukraine, Kaukasus
  [['Gaza', 'Gazastreifen', 'Gaza-Streifen', 'Gaza Strip', 'Gaza City', 'Gaza-Stadt'], 31.42, 34.36, 'ps'],
  [['Westjordanland', 'West Bank', 'Westbank'], 31.95, 35.25, 'ps'], [['Golan', 'Golanhöhen', 'Golan Heights'], 33.0, 35.75, 'sy'],
  [['Krim', 'Crimea', 'Halbinsel Krim'], 45.3, 34.4, 'ua'], [['Donbas', 'Donbass'], 48.2, 38.3, 'ua'],
  [['Kurdistan', 'Iraqi Kurdistan', 'Kurdistan Region', 'Nordirak'], 36.2, 44.0, 'iq'], [['Sinai', 'Sinai-Halbinsel'], 29.5, 33.8, 'eg'],
  [['Tschetschenien', 'Chechnya'], 43.4, 45.7, 'ru'], [['Dagestan'], 42.9, 47.1, 'ru'], [['Sibirien', 'Siberia'], 60.0, 100.0, 'ru'],
  [['Kamtschatka', 'Kamchatka'], 56.0, 159.0, 'ru'], [['Jakutien', 'Yakutia'], 66.0, 129.0, 'ru'], [['Kurilen', 'Kuril Islands'], 46.0, 151.0, 'ru'],
  [['Transnistrien', 'Transnistria'], 47.2, 29.4, 'md'], [['Abchasien', 'Abkhazia'], 43.0, 41.0, 'ge'], [['Südossetien', 'South Ossetia'], 42.3, 44.0, 'ge'],
  [['Bergkarabach', 'Berg-Karabach', 'Nagorno-Karabakh', 'Karabach', 'Karabakh'], 39.8, 46.7, 'az'],
  // Afrika
  [['Darfur'], 13.5, 24.0, 'sd'], [['Kordofan'], 12.5, 30.0, 'sd'], [['Tigray', 'Tigrai'], 14.0, 38.9, 'et'], [['Amhara'], 11.6, 38.0, 'et'],
  [['Nord-Kivu', 'North Kivu', 'Nordkivu'], -0.5, 28.8, 'cd'], [['Süd-Kivu', 'South Kivu', 'Südkivu'], -3.0, 28.3, 'cd'], [['Ituri'], 1.6, 29.9, 'cd'],
  [['Sansibar', 'Zanzibar'], -6.1, 39.3, 'tz'], [['Cabo Delgado'], -12.3, 39.3, 'mz'],
  // Asien
  [['Kaschmir', 'Kashmir'], 34.1, 74.8, 'in'], [['Belutschistan', 'Balochistan', 'Baluchistan'], 28.5, 65.5, 'pk'], [['Khyber Pakhtunkhwa'], 34.5, 72.0, 'pk'],
  [['Sindh'], 26.0, 68.8, 'pk'], [['Rakhine', 'Rakhaing'], 20.0, 93.9, 'mm'], [['Mindanao'], 7.6, 124.8, 'ph'], [['Luzon'], 16.0, 121.0, 'ph'],
  [['Bali'], -8.4, 115.2, 'id'], [['Java'], -7.3, 110.0, 'id'], [['Sumatra'], 0.0, 102.0, 'id'], [['Sulawesi'], -2.0, 120.5, 'id'],
  [['Okinawa'], 26.5, 128.0, 'jp'], [['Hokkaido'], 43.2, 142.8, 'jp'], [['Kyushu'], 32.6, 130.8, 'jp'], [['Xinjiang'], 41.1, 85.2, 'cn'],
  [['Tibet'], 31.5, 88.0, 'cn'], [['Gujarat'], 22.3, 71.2, 'in'], [['Kerala'], 10.4, 76.3, 'in'], [['Manipur'], 24.7, 93.9, 'in'], [['Assam'], 26.2, 92.9, 'in'],
  [['Bihar'], 25.6, 85.6, 'in'], [['Uttar Pradesh'], 27.0, 80.9, 'in'], [['Maharashtra'], 19.5, 75.7, 'in'], [['Tamil Nadu'], 11.1, 78.6, 'in'],
  [['Himachal Pradesh'], 31.9, 77.2, 'in'], [['Uttarakhand'], 30.1, 79.2, 'in'],
  // Europa
  [['Schottland', 'Scotland'], 56.8, -4.2, 'gb'], [['Wales'], 52.3, -3.7, 'gb'], [['England'], 52.5, -1.5, 'gb'], [['Nordirland', 'Northern Ireland'], 54.6, -6.7, 'gb'],
  [['Katalonien', 'Catalonia', 'Catalunya'], 41.8, 1.5, 'es'], [['Baskenland', 'Basque Country'], 43.0, -2.6, 'es'], [['Andalusien', 'Andalusia'], 37.4, -4.6, 'es'],
  [['Bretagne', 'Brittany'], 48.2, -3.0, 'fr'], [['Normandie', 'Normandy'], 49.1, -0.4, 'fr'], [['Elsass', 'Alsace'], 48.3, 7.5, 'fr'], [['Provence'], 43.9, 6.0, 'fr'],
  [['Korsika', 'Corsica'], 42.15, 9.1, 'fr'], [['Lombardei', 'Lombardy'], 45.6, 9.8, 'it'], [['Toskana', 'Tuscany'], 43.4, 11.1, 'it'], [['Venetien', 'Veneto'], 45.6, 11.9, 'it'],
  [['Kalabrien', 'Calabria'], 38.9, 16.4, 'it'], [['Apulien', 'Apulia', 'Puglia'], 41.0, 16.5, 'it'], [['Sizilien', 'Sicily'], 37.5, 14.1, 'it'],
  [['Sardinien', 'Sardinia'], 40.1, 9.0, 'it'], [['Kreta', 'Crete'], 35.24, 24.9, 'gr'], [['Rhodos', 'Rhodes'], 36.2, 28.0, 'gr'], [['Lesbos'], 39.2, 26.3, 'gr'],
  [['Mallorca', 'Majorca'], 39.6, 2.95, 'es'], [['Ibiza'], 38.98, 1.43, 'es'], [['Balearen', 'Balearic Islands'], 39.5, 2.9, 'es'],
  [['Kanaren', 'Kanarische Inseln', 'Canary Islands', 'Canaries'], 28.3, -15.6, 'es'], [['Teneriffa', 'Tenerife'], 28.29, -16.6, 'es'],
  [['Lampedusa'], 35.5, 12.6, 'it'], [['Madeira'], 32.75, -16.95, 'pt'], [['Azoren', 'Azores'], 38.5, -28.0, 'pt'],
  [['Ätna', 'Etna', 'Mount Etna'], 37.75, 14.99, 'it'], [['Vesuv', 'Vesuvius'], 40.82, 14.43, 'it'], [['Tschernobyl', 'Chernobyl', 'Tschornobyl'], 51.39, 30.1, 'ua'],
  [['Mount Everest', 'Everest'], 27.99, 86.93, 'np'], [['Kilauea'], 19.41, -155.28, 'us'], [['Patagonien', 'Patagonia'], -45.0, -69.0, 'ar'],
  [['Amazonas-Gebiet', 'Amazonasgebiet', 'Amazon rainforest', 'Amazonas-Regenwald'], -3.5, -62.0, 'br'],
  // Meere und Meerengen (kein Land)
  [['Straße von Hormus', 'Strait of Hormuz', 'Hormus', 'Hormuz'], 26.57, 56.25, null], [['Rotes Meer', 'Roten Meer', 'Red Sea'], 20.0, 38.5, null],
  [['Golf von Aden', 'Gulf of Aden'], 12.5, 47.5, null], [['Bab al-Mandab', 'Bab el-Mandeb'], 12.6, 43.3, null], [['Suezkanal', 'Suez Canal', 'Suez-Kanal'], 30.5, 32.35, 'eg'],
  [['Panamakanal', 'Panama Canal', 'Panama-Kanal'], 9.1, -79.7, 'pa'], [['Schwarzes Meer', 'Schwarzen Meer', 'Black Sea'], 43.4, 34.0, null],
  [['Ostsee', 'Baltic Sea'], 58.0, 20.0, null], [['Nordsee', 'North Sea'], 56.0, 3.0, null], [['Ärmelkanal', 'English Channel'], 50.2, -1.0, null],
  [['Ägäis', 'Aegean', 'Aegean Sea'], 38.5, 25.0, null], [['Südchinesisches Meer', 'Südchinesischen Meer', 'South China Sea'], 12.0, 114.0, null],
  [['Taiwanstraße', 'Taiwan Strait', 'Straße von Taiwan'], 24.5, 119.5, null], [['Ostchinesisches Meer', 'East China Sea'], 29.0, 125.0, null],
  [['Mittelmeer', 'Mediterranean', 'Mittelmeeres'], 35.5, 18.0, null], [['Golf von Mexiko', 'Gulf of Mexico', 'Gulf of America'], 25.0, -90.0, null],
  [['Karibik', 'Caribbean'], 15.0, -75.0, null], [['Persischer Golf', 'Persischen Golf', 'Persian Gulf'], 27.0, 51.5, null],
  [['Kaspisches Meer', 'Caspian Sea'], 41.5, 50.5, null], [['Arktis', 'Arctic'], 80.0, 0.0, null], [['Antarktis', 'Antarctica'], -80.0, 0.0, null],
];

// Einrichtungen und Organisationen mit festem Sitz (schwächer als ein Ortsname)
const ORGS = [
  [['Kreml', 'Kremlin'], 55.752, 37.617, 'ru', 'Moskau'], [['Weißes Haus', 'Weißen Haus', 'White House', 'Pentagon', 'Capitol Hill', 'Kapitol'], 38.897, -77.036, 'us', 'Washington'],
  [['Bundestag', 'Bundesrat', 'Kanzleramt', 'Bundesregierung', 'Bundeskanzler'], 52.518, 13.376, 'de', 'Berlin'], [['Downing Street', 'Westminster'], 51.503, -0.128, 'gb', 'London'],
  [['Élysée', 'Elysée', 'Élysée-Palast'], 48.870, 2.317, 'fr', 'Paris'], [['Vatikan', 'Vatican', 'Papst', 'Pope'], 41.902, 12.453, 'va', 'Vatikan'],
  [['EU', 'EU-Kommission', 'European Commission', 'Europäische Union', 'European Union', 'NATO', 'Nato'], 50.843, 4.383, 'eu', 'Brüssel'],
  [['UN-Sicherheitsrat', 'UN Security Council', 'UN-Vollversammlung', 'Vereinte Nationen', 'Vereinten Nationen', 'United Nations', 'UN'], 40.749, -73.968, 'un', 'New York'],
  [['EZB', 'ECB', 'Europäische Zentralbank', 'European Central Bank', 'DAX', 'Frankfurter Börse'], 50.110, 8.702, 'de', 'Frankfurt am Main'],
  [['Wall Street', 'Dow Jones', 'Nasdaq'], 40.706, -74.009, 'us', 'New York'], [['Federal Reserve', 'US-Notenbank', 'Fed'], 38.893, -77.046, 'us', 'Washington'],
  [['IAEA', 'IAEO'], 48.235, 16.416, 'at', 'Wien'], [['WHO', 'Weltgesundheitsorganisation', 'World Health Organization'], 46.233, 6.134, 'ch', 'Genf'],
  [['Hamas'], 31.42, 34.36, 'ps', 'Gaza'], [['Hisbollah', 'Hezbollah'], 33.85, 35.5, 'lb', 'Libanon'], [['Taliban'], 34.53, 69.17, 'af', 'Afghanistan'],
  [['Huthi', 'Houthi', 'Houthis', 'Huthis', 'Huthi-Miliz'], 15.37, 44.19, 'ye', 'Jemen'],
  // Gerichte und internationale Einrichtungen
  [['BGH', 'Bundesgerichtshof', 'Bundesverfassungsgericht', 'BVerfG', 'Verfassungsgericht in Karlsruhe'], 49.012, 8.400, 'de', 'Karlsruhe'],
  [['Bundesverwaltungsgericht'], 51.340, 12.372, 'de', 'Leipzig'], [['Bundesarbeitsgericht'], 50.981, 11.029, 'de', 'Erfurt'],
  [['EuGH', 'Europäischer Gerichtshof', 'European Court of Justice'], 49.621, 6.140, 'lu', 'Luxemburg'],
  [['IGH', 'Internationaler Gerichtshof', 'ICJ', 'International Court of Justice', 'IStGH', 'Internationaler Strafgerichtshof', 'ICC', 'International Criminal Court'], 52.087, 4.296, 'nl', 'Den Haag'],
  [['Welternährungsprogramm', 'World Food Programme', 'WFP', 'FAO'], 41.883, 12.489, 'it', 'Rom'], [['OPEC', 'Opec'], 48.211, 16.364, 'at', 'Wien'],
  [['IWF', 'IMF', 'Internationaler Währungsfonds', 'International Monetary Fund', 'Weltbank', 'World Bank'], 38.899, -77.043, 'us', 'Washington'],
  [['Europäisches Parlament', 'EU-Parlament', 'European Parliament', 'Europaparlament'], 48.597, 7.768, 'fr', 'Straßburg'],
  // Große Unternehmen am Sitz (schwach – Wirtschaftsmeldungen nennen oft keinen Ort)
  [['SAP'], 49.30, 8.64, 'de', 'Walldorf'], [['Siemens', 'BMW', 'Allianz', 'Munich Re'], 48.137, 11.575, 'de', 'München'],
  [['Volkswagen', 'VW', 'VW-Konzern'], 52.427, 10.787, 'de', 'Wolfsburg'], [['Mercedes-Benz', 'Daimler Truck', 'Porsche', 'Bosch'], 48.776, 9.183, 'de', 'Stuttgart'],
  [['Deutsche Bank', 'Commerzbank', 'Lufthansa', 'Fraport'], 50.110, 8.682, 'de', 'Frankfurt am Main'], [['BASF'], 49.481, 8.435, 'de', 'Ludwigshafen'],
  [['Bayer'], 51.032, 6.988, 'de', 'Leverkusen'], [['Rheinmetall', 'Henkel'], 51.227, 6.773, 'de', 'Düsseldorf'], [['Thyssenkrupp', 'ThyssenKrupp', 'RWE'], 51.457, 7.012, 'de', 'Essen'],
  [['Deutsche Telekom', 'Telekom', 'Deutsche Post', 'DHL'], 50.737, 7.098, 'de', 'Bonn'], [['Deutsche Bahn'], 52.510, 13.375, 'de', 'Berlin'],
  [['Airbus'], 43.629, 1.364, 'fr', 'Toulouse'], [['Boeing', 'Amazon', 'Microsoft'], 47.606, -122.332, 'us', 'Seattle'],
  [['Apple', 'Google', 'Alphabet', 'Meta', 'Nvidia', 'OpenAI', 'Intel'], 37.387, -122.057, 'us', 'Silicon Valley'], [['Tesla'], 30.222, -97.617, 'us', 'Austin'], [['SpaceX'], 25.99, -97.18, 'us', 'Starbase'],
  [['UniCredit'], 45.464, 9.190, 'it', 'Mailand'], [['Toyota'], 35.083, 137.156, 'jp', 'Toyota'], [['Samsung'], 37.567, 126.978, 'kr', 'Seoul'], [['TSMC'], 24.774, 121.019, 'tw', 'Hsinchu'],
];

// Personen → Land (schwach: Staatschefs reisen und äußern sich zu allem)
const PERSONS = {
  us: ['Trump', 'Vance', 'Rubio', 'Hegseth'], ru: ['Putin', 'Lawrow', 'Lavrov', 'Peskow', 'Peskov'], ua: ['Selenskyj', 'Zelensky', 'Zelenskyy', 'Selensky'],
  il: ['Netanyahu', 'Netanjahu', 'Eisenkot'], cn: ['Xi Jinping', 'Xi'], de: ['Merz', 'Klingbeil', 'Pistorius', 'Wadephul'], fr: ['Macron'], gb: ['Starmer'],
  tr: ['Erdogan', 'Erdoğan'], in: ['Modi'], kp: ['Kim Jong Un', 'Kim Jong-un', 'Kim Jong-Un'], it: ['Meloni'], br: ['Lula'], ar: ['Milei'], hu: ['Orbán', 'Orban'],
  ir: ['Khamenei', 'Chamenei', 'Pezeshkian', 'Peseschkian'], by: ['Lukaschenko', 'Lukashenko'], ve: ['Maduro'], mx: ['Sheinbaum'], jp: ['Takaichi'],
  za: ['Ramaphosa'], ng: ['Tinubu'], eg: ['al-Sisi', 'Sisi'], es: ['Sánchez'], ps: ['Abbas'], sy: ['al-Sharaa', 'al-Scharaa'], pl: ['Tusk', 'Nawrocki'],
};

// Herkunftswörter → Land: englisch (fertig) und deutsch (Stamm, Endungen werden ergänzt), dazu Einwohner (deutsch)
const ADJ = [
  ['us', ['American', 'Americans'], ['amerikanisch', 'us-amerikanisch'], ['Amerikaner']], ['ru', ['Russian', 'Russians'], ['russisch'], ['Russen']],
  ['ua', ['Ukrainian', 'Ukrainians'], ['ukrainisch'], ['Ukrainer']], ['il', ['Israeli', 'Israelis'], ['israelisch'], ['Israelis']],
  ['ps', ['Palestinian', 'Palestinians'], ['palästinensisch'], ['Palästinenser']], ['ir', ['Iranian', 'Iranians'], ['iranisch'], ['Iraner']],
  ['iq', ['Iraqi', 'Iraqis'], ['irakisch'], ['Iraker']], ['sy', ['Syrian', 'Syrians'], ['syrisch'], ['Syrer']], ['lb', ['Lebanese'], ['libanesisch'], ['Libanesen']],
  ['cn', ['Chinese'], ['chinesisch'], ['Chinesen']], ['jp', ['Japanese'], ['japanisch'], ['Japaner']], ['kr', ['South Korean', 'South Koreans'], ['südkoreanisch'], ['Südkoreaner']],
  ['kp', ['North Korean', 'North Koreans'], ['nordkoreanisch'], ['Nordkoreaner']], ['in', ['Indian', 'Indians'], ['indisch'], ['Inder']],
  ['pk', ['Pakistani', 'Pakistanis'], ['pakistanisch'], ['Pakistaner']], ['af', ['Afghan', 'Afghans'], ['afghanisch'], ['Afghanen', 'Afghaninnen']],
  ['tr', ['Turkish'], ['türkisch'], ['Türken']], ['gb', ['British', 'Briton', 'Britons'], ['britisch'], ['Briten']], ['fr', ['French'], ['französisch'], ['Franzosen']],
  ['de', ['German', 'Germans'], ['deutsch'], ['Deutsche']], ['it', ['Italian', 'Italians'], ['italienisch'], ['Italiener']], ['es', ['Spanish'], ['spanisch'], ['Spanier']],
  ['pl', ['Polish'], ['polnisch'], []], ['nl', ['Dutch'], ['niederländisch'], ['Niederländer']], ['gr', ['Greek'], ['griechisch'], ['Griechen']],
  ['at', ['Austrian'], ['österreichisch'], ['Österreicher']], ['ch', ['Swiss'], ['schweizerisch'], ['Schweizer']], ['eg', ['Egyptian', 'Egyptians'], ['ägyptisch'], ['Ägypter']],
  ['sa', ['Saudi'], ['saudisch', 'saudi-arabisch'], ['Saudis']], ['sd', ['Sudanese'], ['sudanesisch'], []], ['ng', ['Nigerian', 'Nigerians'], ['nigerianisch'], []],
  ['et', ['Ethiopian'], ['äthiopisch'], ['Äthiopier']], ['so', ['Somali'], ['somalisch'], []], ['ye', ['Yemeni'], ['jemenitisch'], []],
  ['cd', ['Congolese'], ['kongolesisch'], []], ['ht', ['Haitian'], ['haitianisch'], []], ['cu', ['Cuban'], ['kubanisch'], []], ['ve', ['Venezuelan'], ['venezolanisch'], []],
  ['co', ['Colombian'], ['kolumbianisch'], []], ['mx', ['Mexican'], ['mexikanisch'], []], ['br', ['Brazilian'], ['brasilianisch'], []],
  ['ar', ['Argentine', 'Argentinian'], ['argentinisch'], []], ['ca', ['Canadian', 'Canadians'], ['kanadisch'], ['Kanadier']], ['au', ['Australian', 'Australians'], ['australisch'], ['Australier']],
  ['nz', [], ['neuseeländisch'], []], ['th', ['Thai'], ['thailändisch'], []], ['vn', ['Vietnamese'], ['vietnamesisch'], []], ['ph', ['Filipino', 'Philippine'], ['philippinisch'], []],
  ['id', ['Indonesian'], ['indonesisch'], []], ['my', ['Malaysian'], ['malaysisch'], []], ['bd', ['Bangladeshi'], ['bangladeschisch'], []],
  ['tw', ['Taiwanese'], ['taiwanisch'], []], ['by', ['Belarusian'], ['belarussisch'], []], ['hu', ['Hungarian'], ['ungarisch'], ['Ungarn']],
  ['ro', ['Romanian'], ['rumänisch'], []], ['rs', ['Serbian'], ['serbisch'], []], ['se', ['Swedish'], ['schwedisch'], []], ['no', ['Norwegian'], ['norwegisch'], []],
  ['fi', ['Finnish'], ['finnisch'], []], ['dk', ['Danish'], ['dänisch'], []], ['cz', ['Czech'], ['tschechisch'], []], ['za', ['South African'], ['südafrikanisch'], []],
  ['ke', ['Kenyan'], ['kenianisch'], []], ['ma', ['Moroccan'], ['marokkanisch'], []], ['dz', ['Algerian'], ['algerisch'], []], ['ly', ['Libyan'], ['libysch'], []],
  ['tn', ['Tunisian'], ['tunesisch'], []], ['ml', ['Malian'], ['malisch'], []], ['qa', ['Qatari'], ['katarisch'], []], ['ae', ['Emirati'], ['emiratisch'], []],
  ['kw', ['Kuwaiti'], ['kuwaitisch'], []], ['jo', ['Jordanian'], ['jordanisch'], []], ['ge', ['Georgian'], ['georgisch'], []], ['am', ['Armenian'], ['armenisch'], []],
  ['az', ['Azerbaijani'], ['aserbaidschanisch'], []], ['kz', ['Kazakh'], ['kasachisch'], []], ['rs', [], [], ['Serben']], ['ba', ['Bosnian'], ['bosnisch'], []],
];

// Ländernamen, die Intl.DisplayNames nicht liefert
const COUNTRY_ALIASES = {
  us: ['USA', 'US', 'Vereinigte Staaten', 'Vereinigten Staaten', 'United States', 'Amerika'], gb: ['UK', 'Großbritannien', 'Britain', 'Great Britain', 'Vereinigtes Königreich', 'United Kingdom'],
  ru: ['Russland', 'Russia', 'Russische Föderation'], kr: ['Südkorea', 'South Korea'], kp: ['Nordkorea', 'North Korea'],
  cd: ['DR Kongo', 'Demokratische Republik Kongo', 'Kongo', 'Congo', 'DRC', 'DR Congo', 'Ostkongo'], cg: ['Republik Kongo', 'Congo-Brazzaville'],
  ci: ['Elfenbeinküste', 'Ivory Coast', 'Côte d’Ivoire', "Côte d'Ivoire"], cz: ['Tschechien', 'Czechia', 'Czech Republic'], tr: ['Türkei', 'Turkey', 'Türkiye'],
  nl: ['Niederlande', 'Netherlands', 'Holland'], mm: ['Myanmar', 'Burma'], ps: ['Palästina', 'Palestine', 'Palästinensergebiete', 'Palestinian territories', 'Palästinensische Gebiete'],
  ae: ['VAE', 'UAE', 'Emirate', 'Vereinigte Arabische Emirate', 'Vereinigten Arabischen Emirate', 'United Arab Emirates'], sa: ['Saudi-Arabien', 'Saudi Arabia', 'Saudiarabien'],
  va: ['Vatikanstadt'], tw: ['Taiwan'], hk: ['Hongkong', 'Hong Kong'], mo: ['Macau', 'Macao'], xk: ['Kosovo'], ba: ['Bosnien', 'Bosnien und Herzegowina', 'Bosnien-Herzegowina', 'Bosnia', 'Bosnia and Herzegovina', 'Bosnien und Herzogowina'],
  mk: ['Nordmazedonien', 'North Macedonia'], tl: ['Osttimor', 'East Timor', 'Timor-Leste'], cv: ['Kap Verde', 'Cape Verde'], de: ['Deutschland', 'Germany', 'Bundesrepublik'],
  gl: ['Grönland', 'Greenland'], ir: ['Iran'], sy: ['Syrien', 'Syria'], ss: ['Südsudan', 'South Sudan'], cf: ['Zentralafrikanische Republik', 'Central African Republic'],
  do: ['Dominikanische Republik', 'Dominican Republic'], ge: ['Georgien', 'Georgia'], md: ['Moldau', 'Moldawien', 'Moldova'], by: ['Belarus', 'Weißrussland'],
  la: ['Laos'], vn: ['Vietnam'], bn: ['Brunei'], sz: ['Eswatini', 'Swasiland'], ls: ['Lesotho'], fm: ['Mikronesien', 'Micronesia'],
};
// Kurze deutsche Anzeigenamen statt der amtlichen Langform
const SHORT_DE = { us: 'USA', hk: 'Hongkong', mo: 'Macau', ps: 'Palästinensische Gebiete', cd: 'DR Kongo', cg: 'Republik Kongo', mm: 'Myanmar', ci: 'Elfenbeinküste', kr: 'Südkorea', kp: 'Nordkorea', tw: 'Taiwan', xk: 'Kosovo', gb: 'Großbritannien', va: 'Vatikan' };
// … und englische (nur Anzeige)
// (übrige über regionEn aus countries.js, wie bei den Länderfarben)
const SHORT_EN = { us: 'US', ci: 'Ivory Coast', kr: 'South Korea', kp: 'North Korea', tw: 'Taiwan', xk: 'Kosovo', gb: 'UK', va: 'Vatican' };
// Englische Anzeige für deutsch benannte Regionen, Meere, Sitze und Zusatzorte (Schlüssel: erster Name oben).
// Nur für die Anzeige – die Erkennung nutzt die Namenslisten.
const PLACE_EN = {
  Bayern: 'Bavaria', Hessen: 'Hesse', 'Mecklenburg-Vorpommern': 'Mecklenburg-Western Pomerania', Niedersachsen: 'Lower Saxony',
  'Nordrhein-Westfalen': 'North Rhine-Westphalia', 'Rheinland-Pfalz': 'Rhineland-Palatinate', Sachsen: 'Saxony', 'Sachsen-Anhalt': 'Saxony-Anhalt',
  Thüringen: 'Thuringia', Oberbayern: 'Upper Bavaria', Ruhrgebiet: 'Ruhr', Tirol: 'Tyrol', Südtirol: 'South Tyrol',
  Kalifornien: 'California', Tasmanien: 'Tasmania', Westaustralien: 'Western Australia',
  Westjordanland: 'West Bank', Golan: 'Golan Heights', Krim: 'Crimea', Tschetschenien: 'Chechnya', Sibirien: 'Siberia', Kamtschatka: 'Kamchatka',
  Jakutien: 'Yakutia', Kurilen: 'Kuril Islands', Transnistrien: 'Transnistria', Abchasien: 'Abkhazia', Südossetien: 'South Ossetia',
  Bergkarabach: 'Nagorno-Karabakh', 'Nord-Kivu': 'North Kivu', 'Süd-Kivu': 'South Kivu', Sansibar: 'Zanzibar', Kaschmir: 'Kashmir',
  Belutschistan: 'Balochistan', Schottland: 'Scotland', Nordirland: 'Northern Ireland', Katalonien: 'Catalonia', Baskenland: 'Basque Country',
  Andalusien: 'Andalusia', Bretagne: 'Brittany', Normandie: 'Normandy', Elsass: 'Alsace', Korsika: 'Corsica', Lombardei: 'Lombardy',
  Toskana: 'Tuscany', Venetien: 'Veneto', Kalabrien: 'Calabria', Apulien: 'Apulia', Sizilien: 'Sicily', Sardinien: 'Sardinia', Kreta: 'Crete',
  Rhodos: 'Rhodes', Balearen: 'Balearic Islands', Kanaren: 'Canary Islands', Teneriffa: 'Tenerife', Azoren: 'Azores', Ätna: 'Mount Etna',
  Vesuv: 'Vesuvius', Tschernobyl: 'Chernobyl', Patagonien: 'Patagonia', 'Amazonas-Gebiet': 'Amazon rainforest',
  'Straße von Hormus': 'Strait of Hormuz', 'Rotes Meer': 'Red Sea', 'Golf von Aden': 'Gulf of Aden', 'Bab al-Mandab': 'Bab el-Mandeb',
  Suezkanal: 'Suez Canal', Panamakanal: 'Panama Canal', 'Schwarzes Meer': 'Black Sea', Ostsee: 'Baltic Sea', Nordsee: 'North Sea',
  Ärmelkanal: 'English Channel', Ägäis: 'Aegean Sea', 'Südchinesisches Meer': 'South China Sea', Taiwanstraße: 'Taiwan Strait',
  'Ostchinesisches Meer': 'East China Sea', Mittelmeer: 'Mediterranean', 'Golf von Mexiko': 'Gulf of Mexico', Karibik: 'Caribbean',
  'Persischer Golf': 'Persian Gulf', 'Kaspisches Meer': 'Caspian Sea', Arktis: 'Arctic', Antarktis: 'Antarctica',
  Moskau: 'Moscow', Vatikan: 'Vatican', Brüssel: 'Brussels', 'Frankfurt am Main': 'Frankfurt', Wien: 'Vienna', Genf: 'Geneva',
  Libanon: 'Lebanon', Jemen: 'Yemen', Luxemburg: 'Luxembourg', 'Den Haag': 'The Hague', Rom: 'Rome', Straßburg: 'Strasbourg',
  München: 'Munich', Mailand: 'Milan', Venedig: 'Venice', Huljajpole: 'Huliaipole', 'Scharm el-Scheich': 'Sharm el-Sheikh',
};
const COUNTRY_CENTER = { us: [39.8, -98.6], ru: [61.5, 99.0], ca: [56.1, -106.3], au: [-25.3, 133.8], cn: [35.9, 104.2], br: [-10.3, -53.2], fr: [46.6, 2.4], no: [61.4, 9.0], gb: [53.5, -1.9], nl: [52.2, 5.5], dk: [56.0, 10.0], ps: [31.9, 35.2], eu: [50.843, 4.383] };

const tokenize = (s) => {
  const out = [];
  const re = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}]+)*|[-–]|[.!?:;,"“”„«»()]/gu;
  let m;
  while ((m = re.exec(s))) out.push({ w: m[0].replace(/['’]s$/, ''), at: m.index });
  return out;
};
const keyOf = (name) => tokenize(name).map((t) => t.w).join(' ');

// Verzeichnis einmal je Prozess bauen (an `shared`, damit Next es beim Neuladen der Module behält).
// Ohne Städte (GeoNames nicht erreichbar, nichts gespeichert) geht es mit Ländern und Regionen weiter;
// dann nach zehn Minuten neu versuchen.
function gazetteer(cacheDir) {
  const g = (shared.newsGaz ??= { promise: null, partialT: 0 });
  if (g.promise && g.partialT && Date.now() - g.partialT > 10 * 60_000) g.promise = null;
  return (g.promise ??= build(cacheDir).catch((err) => { g.promise = null; throw err; }));

  async function build(dir) {
    const [geo, eco] = await Promise.all([
      loadGeonames(dir).catch(() => ({ rows: [] })),
      economy(dir).then((r) => r.data).catch(() => null),
    ]);
    g.partialT = geo.rows.length && eco ? 0 : Date.now();
    const index = new Map(); // Schlüssel → [Eintrag]
    let maxN = 1;
    const add = (name, e) => {
      const k = keyOf(name);
      if (!k) return;
      maxN = Math.max(maxN, k.split(' ').length);
      const list = index.get(k) ?? [];
      if (!list.includes(e)) list.push(e);
      index.set(k, list);
    };
    const ents = new Map();
    const ent = (id, o) => { if (!ents.has(id)) ents.set(id, { id, ...o }); return ents.get(id); };

    // Länder
    const dnDe = new Intl.DisplayNames(['de'], { type: 'region' }), dnEn = new Intl.DisplayNames(['en'], { type: 'region' });
    const centers = new Map();
    for (const c of Object.values(eco ?? {})) if (c.iso) centers.set(c.iso, [c.lat, c.lon]);
    const capitals = new Map();
    for (const r of geo.rows) if (r[5]) capitals.set(r[3], [r[1], r[2]]);
    const codes = new Set([...capitals.keys(), ...centers.keys(), ...Object.keys(COUNTRY_ALIASES)]);
    const countryName = (cc) => { if (SHORT_DE[cc]) return SHORT_DE[cc]; try { const n = dnDe.of(cc.toUpperCase()); return n && n !== cc.toUpperCase() ? n : cc.toUpperCase(); } catch { return cc.toUpperCase(); } };
    const countryNameEn = (cc) => SHORT_EN[cc] ?? regionEn(cc, cc.toUpperCase());
    for (const cc of codes) {
      const pos = COUNTRY_CENTER[cc] ?? centers.get(cc) ?? capitals.get(cc);
      if (!pos) continue;
      // en: englischer Anzeigename (nur für placeLabel)
      const e = ent(`c:${cc}`, { kind: 'country', cc, name: countryName(cc), en: countryNameEn(cc), lat: pos[0], lon: pos[1], cap: capitals.get(cc) ?? null });
      const names = new Set(COUNTRY_ALIASES[cc] ?? []);
      for (const dn of [dnDe, dnEn]) { try { const n = dn.of(cc.toUpperCase()); if (n && n !== cc.toUpperCase()) names.add(n); } catch { /* unbekannt */ } }
      for (const n of names) {
        add(n, e);
        // „Vereinigte Staaten“ → „den Vereinigten Staaten“ ist abgedeckt; Kurzformen ohne Zusatz
        const short = n.replace(/\s*\(.*\)$/, '');
        if (short !== n) add(short, e);
      }
    }
    const countryKeys = new Set(index.keys());
    ent('c:eu', { kind: 'country', cc: 'eu', name: 'EU', lat: 50.843, lon: 4.383 });
    ent('c:un', { kind: 'country', cc: 'un', name: 'UN', lat: 40.749, lon: -73.968 });

    // Regionen, Meere
    for (const [names, lat, lon, cc, ambig] of REGIONS) {
      const e = ent(`r:${names[0]}`, { kind: cc ? 'region' : 'sea', cc, name: names[0], lat, lon });
      for (const n of names) if (ambig || !countryKeys.has(keyOf(n))) add(n, e);
    }
    // Städte
    for (const [names, lat, lon, cc, pop, cap] of [...geo.rows, ...EXTRA_CITIES]) {
      const e = { id: `p:${names[0]}:${cc}`, kind: 'city', cc, name: names[0], lat, lon, pop, cap: Boolean(cap) };
      for (const n of names) {
        const k = keyOf(n);
        if (countryKeys.has(k) || (NOT_PLACES.has(n) && !UNBLOCK.has(n))) continue;
        add(n, e);
      }
    }
    // Deutsche Exonyme, die GeoNames nicht sicher führt
    const city = (k) => (index.get(keyOf(k)) ?? []).filter((e) => e.kind === 'city').sort((a, b) => b.pop - a.pop)[0];
    // erster Name = deutsche Anzeige
    const alias = (target, ...names) => { const e = city(target); if (!e) return; e.de ??= names[0]; for (const n of names) add(n, e); };
    alias('Kyiv', 'Kiew', 'Kyjiw', 'Kiev'); alias('Kharkiv', 'Charkiw', 'Charkow'); alias('Zaporizhzhia', 'Saporischschja', 'Zaporizhzhia', 'Saporoschje');
    alias('Kherson', 'Cherson'); alias('Lviv', 'Lwiw', 'Lemberg'); alias('Mykolaiv', 'Mykolajiw'); alias('Odesa', 'Odessa');
    alias('Moscow', 'Moskau'); alias('Saint Petersburg', 'Sankt Petersburg', 'St. Petersburg', 'St Petersburg', 'Petersburg');
    alias('Beijing', 'Peking'); alias('New Delhi', 'Neu-Delhi'); alias('Tehran', 'Teheran'); alias('Cairo', 'Kairo'); alias('Damascus', 'Damaskus');
    alias('Baghdad', 'Bagdad'); alias('Rome', 'Rom'); alias('Milan', 'Mailand'); alias('Naples', 'Neapel'); alias('Venice', 'Venedig'); alias('Florence', 'Florenz');
    alias('Lisbon', 'Lissabon'); alias('Brussels', 'Brüssel'); alias('Copenhagen', 'Kopenhagen'); alias('Prague', 'Prag'); alias('Vienna', 'Wien');
    alias('Warsaw', 'Warschau'); alias('Belgrade', 'Belgrad'); alias('Bucharest', 'Bukarest'); alias('Athens', 'Athen'); alias('Tokyo', 'Tokio');
    alias('Pyongyang', 'Pjöngjang'); alias('Munich', 'München'); alias('Cologne', 'Köln'); alias('Nuremberg', 'Nürnberg'); alias('Hanover', 'Hannover');
    alias('Frankfurt am Main', 'Frankfurt', 'Frankfurt/Main'); alias('Geneva', 'Genf'); alias('Zurich', 'Zürich'); alias('Jerusalem', 'Jerusalem', 'Ost-Jerusalem', 'East Jerusalem');
    alias('Khan Yunis', 'Chan Junis', 'Khan Younis'); alias('Rafah', 'Rafah'); alias('Beirut', 'Beirut'); alias('Mexico City', 'Mexiko-Stadt'); alias('Washington', 'Washington', 'Washington D.C.', 'Washington DC');
    alias('New York City', 'New York', 'New Yorker'); alias('Pokrovsk', 'Pokrowsk'); alias('Kostiantynivka', 'Kostjantyniwka', 'Kostiantynivka');
    alias('Kupiansk', 'Kupjansk'); alias('Huliaipole', 'Huljajpole'); alias('Sumy', 'Sumy'); alias('Dnipro', 'Dnipro'); alias('Kramatorsk', 'Kramatorsk'); alias('Sloviansk', 'Slowjansk');
    alias('Belgorod', 'Belgorod'); alias('Kursk', 'Kursk'); alias('Goma', 'Goma'); alias('El Fasher', 'Al-Faschir', 'El Fasher', 'al-Fashir', 'El-Fasher');
    alias('Khartoum', 'Khartum'); alias('Mecca', 'Mekka', 'Mecca', 'Makkah'); alias('Port-au-Prince', 'Port-au-Prince'); alias('Mogadishu', 'Mogadischu'); alias('Kabul', 'Kabul'); alias('Sanaa', "Sana'a", 'Sanaa');

    // Organisationen, Personen, Herkunftswörter
    for (const [names, lat, lon, cc, label] of ORGS) {
      const e = ent(`o:${names[0]}`, { kind: 'org', cc, name: label, lat, lon });
      for (const n of names) add(n, e);
    }
    for (const [cc, names] of Object.entries(PERSONS)) {
      const e = ent(`w:${cc}`, { kind: 'weak', cc });
      for (const n of names) add(n, e);
    }
    for (const [cc, en, deStems, people] of ADJ) {
      const e = ent(`w:${cc}`, { kind: 'weak', cc });
      for (const n of [...en, ...people]) add(n, e);
      for (const s of deStems) for (const end of ['e', 'en', 'er', 'es', 'em']) { add(s + end, e); add(s[0].toUpperCase() + s.slice(1) + end, e); }
    }
    const countries = new Map([...ents.values()].filter((e) => e.kind === 'country').map((e) => [e.cc, e]));
    const regionByName = new Map(REGIONS.map(([names]) => [names[0], ents.get(`r:${names[0]}`)]));
    return { index, maxN, countries, regionByName, cities: geo.rows.length };
  }
}

// ───────────────────────── Verortung ─────────────────────────
const PREP = new Set(['in', 'im', 'bei', 'nahe', 'vor', 'nach', 'near', 'off', 'at', 'outside', 'across', 'inside', 'across', 'nördlich', 'südlich', 'östlich', 'westlich', 'von']);
const FIELD_W = { title: 3, top: 2.5, lead: 2, body: 1 };
const PREP_W = { title: 2, top: 2, lead: 1.5, body: 1 };
const KIND_W = { country: 1, region: 1, sea: 1, city: 1, org: 0.7, weak: 0.33 };
const isCap = (w) => /^\p{Lu}/u.test(w);
// Wörter, die nach oder vor einem Ortsnamen stehen, ohne ihn zur Person zu machen
const PLACE_WORDS = new Set(['City', 'Airport', 'International', 'Province', 'Region', 'State', 'Oblast', 'Governorate', 'District', 'Bay', 'Harbour', 'Port',
  'Valley', 'Mountains', 'Island', 'Islands', 'River', 'Coast', 'Strip', 'Flughafen', 'Hafen', 'Hauptbahnhof', 'Innenstadt', 'Bad', 'Sankt', 'St', 'Mount', 'Lake', 'Cape']);
const SENT_END = new Set(['.', '!', '?', ':', '"', '“', '„', '«', '»', '(', '–', '-']);

function mentions(gz, text, field, lang) {
  const personlike = lang === 'de' ? PERSONLIKE_DE : PERSONLIKE;
  const toks = tokenize(text.replace(/\bU\.S\.(?=\W|$)/g, 'US').replace(/\bU\.K\.(?=\W|$)/g, 'UK').replace(/\bD\.C\./g, 'DC'));
  const out = [];
  for (let i = 0; i < toks.length;) {
    let hit = null;
    if (/^[\p{L}\p{N}]/u.test(toks[i].w)) {
      for (let n = Math.min(gz.maxN, toks.length - i); n >= 1 && !hit; n--) {
        const words = toks.slice(i, i + n).map((t) => t.w);
        if (/^[-–]$/.test(words.at(-1))) continue;
        let k = words.join(' ');
        let cands = gz.index.get(k);
        // deutscher Genitiv: Spaniens, Irans, Russlands
        if (!cands && words.at(-1).length >= 5 && words.at(-1).endsWith('s')) { k = k.slice(0, -1); cands = gz.index.get(k); }
        if (cands) hit = { n, cands, surface: text.slice(toks[i].at, toks[i + n - 1].at + toks[i + n - 1].w.length) };
      }
    }
    if (!hit) { i++; continue; }
    const prev = toks[i - 1]?.w, next = toks[i + hit.n]?.w;
    const sentenceStart = i === 0 || SENT_END.has(prev);
    // Personennamen (Paris Hilton, Michael Jordan) überspringen
    const capNext = Boolean(next && isCap(next) && !PREP.has(next.toLowerCase()) && !gz.index.has(next) && !PLACE_WORDS.has(next));
    const capPrev = Boolean(prev && isCap(prev) && !sentenceStart && !PREP.has(prev.toLowerCase()) && !gz.index.has(prev) && !PLACE_WORDS.has(prev));
    let personish = personlike.has(hit.surface) && (capNext || capPrev);
    // Kleinere Städte direkt hinter oder (englisch) vor einem großgeschriebenen Wort: meist ein Name (Chen Jining, Duran Duran)
    if (!personish && hit.n === 1 && hit.cands.every((c) => c.kind === 'city' && !c.cap && (c.pop ?? 0) < 1_000_000)) {
      personish = capPrev || (lang !== 'de' && capNext);
    }
    if (!personish) out.push({ ...hit, field, pos: i, prep: Boolean(prev && PREP.has(prev.toLowerCase())) });
    i += hit.n;
  }
  return out;
}

// Ort einer Meldung: { ent, surface, score } oder null
function locate(gz, item) {
  // Dachzeile bzw. erste Rubrik (vor dem ersten „·“) zählt fast wie die Überschrift
  const [top, ...rest] = (item.lead ?? '').split(' · ');
  const fields = [['title', item.title], ['top', top ?? ''], ['lead', rest.join(' · ')], ['body', item.teaser ?? '']];
  let order = 0;
  const all = [];
  for (const [f, text] of fields) for (const m of mentions(gz, text, f, item.lang)) all.push({ ...m, order: order++ });
  // Zusammenhang: Länder aus eindeutigen Treffern
  const ctx = new Set();
  for (const m of all) if (m.cands.length === 1 && m.cands[0].cc) ctx.add(m.cands[0].cc);
  // Länder, die ausdrücklich genannt sind (für die mehrdeutigen Stadtnamen wie Essen, Halle)
  const named = new Set(all.filter((m) => m.cands.length === 1 && ['country', 'region'].includes(m.cands[0].kind)).map((m) => m.cands[0].cc));
  if (item.region || item.ressort === 'inland') ctx.add('de');
  const picked = [];
  for (const m of all) {
    let e = null;
    if (m.cands.length === 1) e = m.cands[0];
    else {
      const inCtx = m.cands.filter((c) => c.cc && ctx.has(c.cc));
      const country = m.cands.find((c) => c.kind === 'country');
      if (inCtx.length) e = inCtx.sort((a, b) => (b.kind === 'country') - (a.kind === 'country') || (b.pop ?? 0) - (a.pop ?? 0))[0];
      else if (country) e = country;
      else {
        const s = [...m.cands].sort((a, b) => (b.pop ?? 0) - (a.pop ?? 0));
        if ((s[0].pop ?? 0) >= 3 * (s[1].pop ?? 0)) e = s[0]; // sonst zu unsicher
      }
    }
    if (e && e.kind === 'city' && UNBLOCK.has(m.surface) && !m.prep && !named.has(e.cc)) e = null;
    // „in Dresden“ in Überschrift oder Dachzeile zählt mehr als im Anriss
    if (e) picked.push({ ...m, e, w: FIELD_W[m.field] * KIND_W[e.kind] + (m.prep && e.kind !== 'weak' && e.kind !== 'org' ? PREP_W[m.field] : 0) });
  }
  // Das erste Land/der erste Ort der Überschrift ist meist ihr Gegenstand („Zelensky criticises … Trump-Putin …“)
  const firstTitle = picked.find((p) => p.field === 'title');
  if (firstTitle) firstTitle.w += 1;
  // Punkte je Ort und je Land
  const spec = new Map(), land = new Map();
  const bump = (map, key, w, order, extra) => { const x = map.get(key) ?? { score: 0, noun: 0, order, ...extra }; x.score += w; x.order = Math.min(x.order, order); map.set(key, x); return x; };
  const ents = new Set(); // alle erkannten Länder und Orte (zum Bündeln)
  for (const p of picked) {
    if (p.e.cc) ents.add(p.e.cc);
    if (p.e.kind === 'country') {
      const x = bump(land, p.e.cc, p.w, p.order);
      x.noun += p.w;
      if (p.field !== 'body') x.top = true;
    } else if (p.e.kind === 'weak') bump(land, p.e.cc, p.w, p.order);
    else {
      ents.add(p.e.id);
      const s = bump(spec, p.e.id, p.w, p.order, { e: p.e, surface: p.surface });
      if (p.field === 'title' && !s.titleSurface) s.titleSurface = p.surface;
      if (p.field !== 'body') s.top = true;
      if (p.e.cc) bump(land, p.e.cc, p.w * 0.5, p.order);
    }
  }
  // Hinweise der Quelle: tagesschau-Inland → Deutschland, Regionalangebot → Bundesland
  if (item.ressort === 'inland' || item.region) bump(land, 'de', 1.5, 999).noun += 1.5;
  if (item.region) { const r = gz.regionByName.get(item.region) ?? (gz.index.get(keyOf(item.region)) ?? []).find((e) => e.kind === 'city' && e.cc === 'de'); if (r) bump(spec, r.id, 2, 999, { e: r, surface: r.name }); }
  for (const s of spec.values()) if (s.e.cc && (land.get(s.e.cc)?.noun ?? 0) > 0) s.score += 1.5;
  const fine = { city: 3, org: 2, region: 1, sea: 0 };
  const best = (map) => [...map.entries()].sort((a, b) => b[1].score - a[1].score || (fine[b[1].e?.kind] ?? 0) - (fine[a[1].e?.kind] ?? 0) || a[1].order - b[1].order)[0];
  const bs = best(spec), bl = best(land);
  if (bs) {
    const [, s] = bs;
    const compatible = !bl || !s.e.cc || s.e.cc === bl[0] || s.score >= bl[1].score * 0.75;
    // Ein Ort nur im Anriss gilt nicht, wenn die Überschrift schon ein Land nennt („Stürme in den USA“ … „Pennsylvania“)
    const buried = !s.top && bl?.[1].top;
    if (s.score >= 2 && compatible && !buried) return { ent: s.e, surface: s.titleSurface ?? s.surface, score: s.score, ents };
  }
  // Nur Herkunftswörter oder Personen: genügt, wenn sie in der Überschrift stehen und auf genau ein Land zeigen
  // („Egyptian authorities arrest …“, „Netanyahu’s corruption trial“)
  const single = land.size === 1 && picked.some((p) => p.field === 'title');
  if (bl && (bl[1].noun > 0 || bl[1].score >= 2 || (single && bl[1].score >= 0.99))) {
    const c = gz.countries.get(bl[0]);
    if (c) return { ent: c, surface: c.name, score: bl[1].score, ents };
  }
  return null;
}

// ───────────────────────── Themen ─────────────────────────
export const NEWS_TOPICS = {
  quake: { name: L('Erdbeben / Vulkan', 'Earthquake / volcano'), color: '#ffd43b' },
  disaster: { name: L('Katastrophe / Unwetter', 'Disaster / severe weather'), color: '#ff922b' },
  conflict: { name: L('Konflikt / Militär', 'Conflict / military'), color: '#ff4d4f' },
  transport: { name: L('Luftfahrt / Verkehr', 'Aviation / transport'), color: '#4dabf7' },
  economy: { name: L('Wirtschaft', 'Economy'), color: '#38d9a9' },
  politics: { name: L('Politik', 'Politics'), color: '#b197fc' },
  other: { name: L('Sonstiges', 'Other'), color: '#ced4da' },
};
// Englische Wörter mit Wortgrenze (sonst trifft „ship“ in „friendship“, „port“ in „report“);
// deutsche Stämme auch mitten im Wort (Zusammensetzungen: Lkw-Unfall, Hochwasserlage, Vulkanausbruch).
const TOPIC_RX = {
  quake: /erdbeben|nachbeben|\bbeben\b|\bearthquakes?\b|\bquakes?\b|\btremors?\b|tsunami|vulkan|\bvolcan|\beruptions?\b|\blava\b|seismi|\bmagnitude\b/i,
  disaster: /\bsturm|stürm|sturmflut|\bstorms?\b|hurrikan|\bhurricanes?\b|taifun|\btyphoons?\b|zyklon|\bcyclones?\b|tornado|unwetter|überschwemm|hochwasser|\bflut|\bfloods?\b|\bflooding\b|\bmonsoon|waldbr|\bwildfires?\b|\bbushfires?\b|\bfeuer(?!pause|wehrfest)|großbrand|\bfires?\b|\bblaze\b|\bbrand\b|brände|lawine|\bavalanches?\b|erdrutsch|\blandslides?\b|\bmudslides?\b|dürre|\bdroughts?\b|hitzewelle|\bheatwaves?\b|\bheat wave|schneefall|schneechaos|\bsnow(storm|fall)?\b|\bblizzards?\b|glatteis|katastroph|\bdisasters?\b|evakuier|\bevacuat|stromausfall|\bpower cuts?\b|\bblackouts?\b|\bwithout power\b|ohne strom|\bexplosions?\b|explodiert|einsturz|eingestürzt|\bcollaps|\bebola\b|\bcholera\b|\bmpox\b|epidemi|pandemi|\boutbreaks?\b|seuche|vogelgrippe|\bbird flu\b|\brescuers?\b|\bdeath toll\b|todesopfer|\bstranded\b|verschüttet|\bking tides?\b/i,
  conflict: /krieg|\bwar\b|\bwartime\b|angriff|\battacks?\b|\battacked\b|drohne|\bdrones?\b|rakete|\bmissiles?\b|luftangriff|\bairstrikes?\b|\bair strikes?\b|\b(drone|missile|air|military|deadly|israeli|russian|ukrainian|us) strikes?\b|\bstrikes? (on|in|kill|hit)|\bbombard|beschuss|\bshelling\b|militär|\bmilitary\b|\barmee\b|\barmy\b|soldat|\bsoldiers?\b|truppen|\btroops\b|gefecht|\bfighting\b|\bclashes\b|kämpfe|\brebels?\b|miliz|\bmilitias?\b|terror|anschlag|anschläge|\bbomb|geisel|\bhostages?\b|waffenruhe|feuerpause|\bceasefire|\bcease-fire|\bnato\b|bundeswehr|\bhamas\b|hisbollah|\bhezbollah\b|\bhuthi|\bhouthis?\b|\btaliban\b|\bfront\b|frontline|\binvasion\b|kampfjet|\bfighter jets?\b|kriegsschiff|\bwarships?\b|\bnavy\b|\bnuclear weapons?\b|atomwaff|massaker|\bmassacres?\b|\bgunmen\b|bewaffnet|\barmed\b|rüstung|\bair defen[cs]e|verteidigungsminist|\bdefen[cs]e minist|sabotage|spionage|\bspy\b|\bspies\b/i,
  transport: /\bflug|flugzeug|flughafen|fluggesellschaft|flugverkehr|\bflights?\b|\bairlines?\b|\bairports?\b|\bplanes?\b|\baircraft\b|\bjets?\b|notlandung|\bemergency landing|absturz|abgestürzt|\bcrash(es|ed)?\b|\bpilots?\b|luftraum|\bairspace\b|\bbahn\b|bahnhof|s-bahn|u-bahn|deutsche bahn|\btrains?\b|\bzug\b|\bzüge\b|zugverkehr|zugausf|\brailways?\b|\brail\b|autobahn|\bhighways?\b|\bmotorways?\b|straßenverkehr|\btraffic\b|unfall|\baccidents?\b|schiff|\bships?\b|\btankers?\b|fähre|\bferry\b|\bferries\b|gekentert|kentert|\bcapsiz|frachter|\bcargo\b|containerschiff|vollsperrung|\bstau\b|\blkw\b|lkw-|\btrucks?\b|\bbus(es)?\b/i,
  economy: /wirtschaft|\beconom|börse|\bstocks?\b|\bshares\b|aktie|\bdax\b|\bdow jones\b|\bnasdaq\b|\bmarkets?\b|finanzmarkt|arbeitsmarkt|inflation|\bzins|leitzins|\binterest rates?\b|\bezb\b|\becb\b|\bfed\b|notenbank|zentralbank|\bcentral bank|(?<!west )\bbanks?\b|tarifabschluss|tarifstreit|\blöhne|\bwages?\b|unternehmen|konzern|\bcompan(y|ies)\b|\bfirms?\b|stellenabbau|\bjobs?\b|arbeitslos|\bunemploy|außenhandel|\btrade\b|\btariffs?\b|\bzoll|\bzölle|(?<!\p{L})öl(?!\p{L})|ölpreis|erdöl|\boil\b|gaspreis|energiepreis|\bexports?\b|\bimports?\b|\bbip\b|\bgdp\b|insolvenz|\bbankrupt|haushalt|\bbudget\b|schulden|\bdebts?\b|milliarden|\bbillions?\b|investi|black friday|umsatz|\brevenue\b|\bprofits?\b|streik|\bstrikes? by\b|\bconsumers?\b|verbraucher|\bprices\b|preise\b/i,
  politics: /\bwahl|wahlkampf|\belections?\b|\bvot(e|es|ers|ing)\b|regierung|\bgovernment\b|parlament|\bparliament|präsident|\bpresident|minister|kanzler|\bchancellor\b|\bpremier\b|gipfel|\bsummit\b|koalition|\bcoalition\b|\bpartei|\bpart(y|ies)\b|opposition|\bprotest|demonstr|gericht|\bcourts?\b|\burteil|\bverdict\b|\bgesetz|\blaws?\b|\bbill\b|sanktion|\bsanctions?\b|diplomat|verhandl|\bnegotiat|\btalks\b|abkommen|\bagreement\b|\bdeal\b|\breform|referendum|\bsenat|\bcongress\b|bundestag|abgeordnet|\blawmakers?\b|politik|\bpolitic|\bregime\b|putsch|\bcoup\b|\basyl|\basylum\b|\bmigration\b|\bmigrants?\b|\brefugees?\b|flüchtling|korruption|\bcorruption\b/i,
};
const TOPIC_ORDER = ['quake', 'disaster', 'conflict', 'transport', 'economy', 'politics'];

function topicOf(item) {
  const score = {};
  for (const k of TOPIC_ORDER) {
    const rx = new RegExp(TOPIC_RX[k].source, 'giu');
    score[k] = (item.title.match(rx)?.length ?? 0) * 2 + ((item.lead ?? '').match(rx)?.length ?? 0) * 1.5 + ((item.teaser ?? '').match(rx)?.length ?? 0);
  }
  if (item.ressort === 'wirtschaft') score.economy += 1.5;
  // Erdbeben ist eindeutig; sonst das stärkste Thema, bei Gleichstand das dringlichere
  if (score.quake >= 2) return 'quake';
  let best = 'other', b = 0;
  for (const k of TOPIC_ORDER) if (score[k] > b) { b = score[k]; best = k; }
  return best;
}

// ───────────────────────── Bündeln ─────────────────────────
const STOP = new Set(('der die das den dem des ein eine einer eines einem einen und oder aber nicht mit von vom zum zur für auf aus bei nach vor über unter durch gegen ohne um bis seit wie als auch noch nur schon mehr sehr nach wird werden wurde wurden worden sind ist war waren hat haben hatte sein soll sollen kann können will wollen muss müssen sich sie ihr ihre ihren wir uns man dass wenn weil denn doch beim ins im am an in zu so es er hier dort jetzt heute neue neuen neuer erste ersten zwei drei viele nach '
  + 'the a an and or but not with from for on of to in at by as is are was were be been being has have had will would can could should may might this that these those it its their they them he she his her we our you after before over under into than then also just more most new first two three says said say amid about against what why how who when where').split(' '));
const stem = (w) => w.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').slice(0, 5);
// Begriffe, die in deutschen und englischen Meldungen dasselbe meinen (zum sprachübergreifenden Bündeln)
const CONCEPTS = {
  election: /\bwahl|wahlen\b|wähler|\belection|\bvot(e|ers|ing)\b|\bpolls?\b/i, storm: /sturm|stürm|unwetter|\bstorms?\b|severe weather|hurrikan|hurricane|taifun|typhoon/i,
  flood: /flut|hochwasser|überschwemm|\bflood/i, quake: /beben|\bquake|earthquake/i, fire: /\bbrand|brände|feuer|\bfires?\b|\bblaze/i, power: /stromausf|ohne strom|\bpower\b|blackout/i,
  attack: /angriff|anschlag|\battack|\bstrikes?\b/i, drone: /drohne|\bdrones?\b/i, missile: /rakete|\bmissiles?\b/i, killed: /getötet|\btote\b|\btoten\b|ums leben|\bkilled\b|\bdead\b|\bdies\b|\bdeaths?\b/i,
  budget: /haushalt|\bbudget/i, summit: /gipfel|\bsummit/i, coalition: /koalition|\bcoalition/i, trial: /prozess|\btrial\b|anklage|\bcharged\b/i, verdict: /urteil|verurteilt|\bverdict|\bsentenced|\bconvicted/i,
  arrest: /festgenommen|festnahme|\barrest/i, tanker: /tanker/i, ship: /schiff|\bships?\b|\bvessel/i, capsize: /kenter|\bcapsiz/i, plane: /flugzeug|\bplanes?\b|\baircraft\b|\bjet\b/i,
  crash: /absturz|abgestürzt|\bcrash/i, explosion: /explosion|explodiert|\bexplo/i, ebola: /ebola/i, tariff: /zoll|zölle|\btariff/i, sanction: /sanktion|\bsanction/i, protest: /protest|demonstr/i,
  ceasefire: /waffenruhe|feuerpause|\bceasefire|\btruce/i, hostage: /geisel|\bhostage/i, peace: /frieden|\bpeace\b/i, nuclear: /atom|nuklear|\bnuclear/i, refugee: /flüchtling|\brefugee|\bmigrant/i,
  strike: /streik|\bstrike by|\bwalkout/i, cyber: /cyber|hacker/i, resign: /rücktritt|zurückgetreten|\bresign/i, ecb: /\bezb\b|\becb\b/i, rates: /zins|\binterest rate/i,
  death_penalty: /todesstrafe|zum tode|\bdeath penalty|\bdeath row|\bexecut/i, weapons: /waffen|\bweapons?\b|\barms\b/i, tower: /hochhaus|\btower\b|high-rise/i, mine: /goldmine|bergwerk|\bmine\b/i,
};
const conceptsOf = (text) => { const out = new Set(); for (const [k, rx] of Object.entries(CONCEPTS)) if (rx.test(text)) out.add(k); return out; };
// Wortstämme, Eigennamen und Zahlen einer Meldung. Orts- und Ländernamen zählen nicht mit –
// der Ort wird getrennt verglichen, sonst sähen alle Ukraine-Meldungen gleich aus.
function wordsOf(gz, it) {
  const titleToks = it.title.match(/[\p{L}\p{N}]+/gu) ?? [];
  const toks = [...titleToks, ...((it.teaser ?? '').match(/[\p{L}\p{N}]+/gu) ?? [])];
  const stems = new Set(), proper = new Set(), names = new Set(), nums = new Set(), title = new Set();
  toks.forEach((w, i) => {
    if (/^\d[\d.,]*$/.test(w)) { const n = w.replace(/[.,]/g, ''); if (n.length >= 2 && !/^(19|20)\d\d$/.test(n)) nums.add(n); return; }
    if (w.length < 4 || STOP.has(w.toLowerCase())) return;
    if (gz.index.has(w) || (w.endsWith('s') && gz.index.has(w.slice(0, -1)))) return;
    stems.add(stem(w));
    if (i < titleToks.length) title.add(stem(w));
    // Eigennamen nur im Englischen erkennbar (im Deutschen sind alle Nomen groß) – dort nur Abkürzungen (SAP, BVG, IISS)
    if (i > 0 && it.lang !== 'de' && isCap(w)) proper.add(w);
    else if (it.lang === 'de' && /^[A-Z].*[A-Z]/.test(w)) proper.add(w);
    // Für den Vergleich Deutsch ↔ Englisch: Wörter, die wie Namen aussehen (Rheinmetall, Thanksgiving, Eisenkot)
    if (isCap(w) && (it.lang !== 'de' ? i > 0 : !/[äöüß]/.test(w) && FOREIGNISH.test(w))) names.add(w);
  });
  return { stems, proper, names, nums, title, concepts: conceptsOf(`${it.title} ${it.teaser ?? ''}`) };
}
// Grobe Probe auf Namen statt deutscher Nomen: keine typisch deutschen Endungen
const FOREIGNISH = /^(?!.*(ung|heit|keit|schaft|lich|isch|chen|tion|ität|nis|tum|ern|en|er|el|e)$)\p{Lu}\p{Ll}+$/u;
const kmBetween = (a, b) => {
  const r = Math.PI / 180;
  const s = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(s)));
};
const overlap = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n++; return n; };

function samePlace(a, b) {
  if (a.place.id === b.place.id) return true;
  if (a.place.cc && a.place.cc === b.place.cc && (a.place.kind === 'country' || b.place.kind === 'country')) return true;
  return kmBetween(a.place, b.place) <= 300;
}

// Gleiche Geschichte? Gleicher Ort (oder Land) im Zeitfenster und
// - gleiche Sprache: ähnliche Wortwahl (Jaccard der Wortstämme ohne Ortsnamen),
// - Deutsch ↔ Englisch: gleiches Thema und gemeinsame Namen, Zahlen oder (an ruhigen Orten) weitere beteiligte Länder.
function similar(a, b, busy) {
  if (Math.abs(a.t - b.t) > WINDOW || !samePlace(a, b)) return false;
  const shared = overlap(a.w.stems, b.w.stems);
  const jac = shared / (a.w.stems.size + b.w.stems.size - shared || 1);
  const props = overlap(a.w.proper, b.w.proper), nums = overlap(a.w.nums, b.w.nums);
  const main = new Set([a.place.cc, b.place.cc, a.place.id, b.place.id]);
  let extra = 0;
  for (const e of a.ents) if (!main.has(e) && b.ents.has(e)) extra++;
  const quiet = !busy(a) && !busy(b);
  const tShared = overlap(a.w.title, b.w.title);
  const tJac = tShared / (a.w.title.size + b.w.title.size - tShared || 1);
  const concepts = overlap(a.w.concepts, b.w.concepts);
  const sameTopic = a.topic === b.topic;
  // Genauer Ort (Stadt, Region) – nicht nur dasselbe Land
  const point = (p) => p.kind === 'city' || p.kind === 'org';
  const specific = a.place.kind !== 'country' && b.place.kind !== 'country' && (a.place.id === b.place.id || (point(a.place) && point(b.place) && kmBetween(a.place, b.place) <= 60));
  // Stadt: gleiches Thema genügt an ruhigen Orten; Region: gemeinsame Begriffe oder Wörter nötig
  const exact = specific && point(a.place) && point(b.place);
  if (specific && sameTopic) {
    if (exact && (quiet || concepts >= 1 || shared >= 2 || props >= 1 || nums >= 1)) return true;
    if (!exact && ((shared >= 2 && concepts >= 1) || props >= 1 || nums >= 1)) return true;
  }
  if (a.lang === b.lang) {
    if ((jac >= 0.3 && shared >= 3) || (tJac >= 0.3 && tShared >= 2)) return true;
    if (sameTopic && tShared >= 2 && (concepts >= 1 || props >= 1)) return true;
    if (sameTopic && quiet && concepts >= 2 && (extra >= 1 || tShared >= 1)) return true;
    if (jac >= 0.2 && shared >= 2 && sameTopic && (props >= 1 || nums >= 1 || (quiet && extra >= 1))) return true;
    return sameTopic && props >= 2 && shared >= 2;
  }
  // Deutsch ↔ Englisch: gemeinsame Namen, Zahlen und Begriffe; nur Landesebene verlangt mehr
  if (!sameTopic) return false;
  const nm = overlap(a.w.names, b.w.names);
  if (a.place.kind === 'country' || b.place.kind === 'country') {
    return nums >= 1 || nm >= 2 || (concepts >= 2 && (nm >= 1 || quiet));
  }
  return nums >= 1 || nm >= 2 || (concepts >= 1 && (nm >= 1 || quiet)) || concepts >= 3;
}

const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
const r3 = (v) => Math.round(v * 1000) / 1000;
const RANK = { city: 3, org: 2, region: 2, sea: 1, country: 0 };

function cluster(items) {
  // Orte mit vielen Meldungen (Ukraine, Gaza, USA): dort strenger bündeln
  const perPlace = new Map();
  for (const it of items) perPlace.set(it.place.cc ?? it.place.id, (perPlace.get(it.place.cc ?? it.place.id) ?? 0) + 1);
  const busy = (it) => (perPlace.get(it.place.cc ?? it.place.id) ?? 0) >= 6;
  // Paarweise vergleichen und zusammenhängende Gruppen bilden (Union-Find); höchstens 12 Meldungen je Gruppe
  const sorted = [...items].sort((a, b) => a.t - b.t);
  const parent = sorted.map((_, i) => i), size = sorted.map(() => 1);
  const root = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = root(i), b = root(j);
      if (a === b || size[a] + size[b] > 12) continue;
      if (sorted[i].url === sorted[j].url) { parent[b] = a; size[a] += size[b]; continue; }
      if (similar(sorted[i], sorted[j], busy)) { parent[b] = a; size[a] += size[b]; }
    }
  }
  const groups = new Map();
  sorted.forEach((it, i) => { const r = root(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(it); });
  return [...groups.values()].map((group) => {
    // dieselbe Adresse aus zwei tagesschau-Ressorts nur einmal
    const list = [...new Map(group.map((x) => [x.url, x])).values()];
    // gleiche Überschrift derselben Quelle (Video und Artikel) nur einmal verlinken
    const linkList = [...new Map([...list].sort((a, b) => b.t - a.t).map((x) => [`${x.src}|${x.title}`, x])).values()];
    // Überschrift: in der Sprache der Oberfläche bevorzugt, sonst die neueste (beide Fassungen per L())
    const newestItem = [...list].sort((a, b) => b.t - a.t)[0];
    const leadIn = (l) => list.filter((x) => x.lang === l).sort((a, b) => b.t - a.t)[0] ?? newestItem;
    const leadDe = leadIn('de');
    const leadEn = leadIn('en');
    const teaserOf = (x) => x.teaser || list.find((y) => y.lang === x.lang && y.teaser)?.teaser || list.find((y) => y.teaser)?.teaser || '';
    // Ort: der von den meisten Meldungen genannte (nach Punkten), bei Gleichstand der genauere
    const votes = new Map();
    for (const x of list) {
      const v = votes.get(x.place.id) ?? { x, w: 0 };
      v.w += Math.min(x.placeScore, 6);
      votes.set(x.place.id, v);
    }
    const at = [...votes.values()].sort((a, b) => b.w - a.w || RANK[b.x.place.kind] - RANK[a.x.place.kind])[0].x;
    const topics = new Map();
    for (const x of list) topics.set(x.topic, (topics.get(x.topic) ?? 0) + 1);
    const topic = [...topics.entries()].sort((a, b) => b[1] - a[1] || TOPIC_ORDER.indexOf(a[0]) - TOPIC_ORDER.indexOf(b[0]))[0][0];
    const newest = Math.max(...list.map((x) => x.t));
    const p = at.place;
    // Nur Land bekannt: politische Meldungen in die Hauptstadt (dort handelt die Regierung), sonst Landesmitte
    const pos = p.kind === 'country' && topic === 'politics' && p.cap ? { lat: p.cap[0], lon: p.cap[1] } : p;
    return {
      id: hash(list[0].url), title: L(leadDe.title, leadEn.title), teaser: L(teaserOf(leadDe), teaserOf(leadEn)),
      t: newest, first: Math.min(...list.map((x) => x.t)), topic, breaking: list.some((x) => x.breaking),
      place: at.placeLabel, kind: p.kind === 'country' && pos !== p ? 'capital' : p.kind, cc: p.cc ?? null, lat: r3(pos.lat), lon: r3(pos.lon),
      links: linkList.sort((a, b) => b.t - a.t).slice(0, 6).map((x) => ({ src: x.src, name: NEWS_SOURCES[x.src] + (x.via ? ` (${x.via})` : ''), title: x.title, url: x.url, t: x.t, lang: x.lang })),
      n: new Set(list.map((x) => x.src)).size,
    };
  });
}

function importance(s, now) {
  const ageH = (now - s.t) / 3600_000;
  return s.n * 2 + (s.breaking ? 3 : 0) + (['quake', 'disaster', 'conflict'].includes(s.topic) ? 1 : 0) + Math.max(0, 3 - ageH / 4) + (s.kind === 'country' ? 0 : 0.5);
}

// Anzeige des Ortes: deutscher Name, wo bekannt – dazu die englische Fassung (beide als L())
function placeLabel(gz, e, surface, lang) {
  let label;
  if (e.kind === 'org' || e.kind === 'region' || e.kind === 'sea' || e.kind === 'country') label = e.name;
  else label = e.de ?? (lang === 'de' && surface ? surface : e.name);
  const en = e.en ?? PLACE_EN[e.name] ?? e.name;
  const c = e.cc && e.kind !== 'country' && e.kind !== 'sea' ? gz.countries.get(e.cc) : null;
  const country = c?.name ?? null, countryEn = c ? (c.en ?? c.name) : null;
  return L(
    country && country !== label ? `${label}, ${country}` : label,
    countryEn && countryEn !== en ? `${en}, ${countryEn}` : en,
  );
}

/**
 * Nachrichten der letzten 36 Stunden, verortet und gebündelt.
 * [{ id, title, teaser, t, first, topic, breaking, place, kind, cc, lat, lon, links: [{ src, name, title, url, t, lang }], n, rank }]
 * kind: city | region | sea | org (Sitz einer Einrichtung) | country (Landesmitte) | capital (nur Land bekannt, Hauptstadt)
 * @param {string} cacheDir
 */
export function news(cacheDir) {
  return cached('news', TTL, async () => {
    const [gz, ...res] = await Promise.allSettled([gazetteer(cacheDir), loadTagesschau(), ...FEEDS.map(loadRss)]);
    if (gz.status === 'rejected') throw new Error(`${L('Ortsverzeichnis', 'Gazetteer')}: ${gz.reason?.message ?? L('Fehler', 'Error')}`);
    const raw = res.flatMap((r) => (r.status === 'fulfilled' ? r.value.data : []));
    if (!raw.length) throw res.find((r) => r.status === 'rejected')?.reason ?? new Error(L('keine Meldungen', 'no reports'));
    const items = [];
    let unplaced = 0, local = 0;
    const unplacedList = []; // nur zur Kontrolle (shared.newsStats)
    for (const it of raw) {
      const topic = topicOf(it);
      // Regionalmeldungen der ARD-Sender nur bei Unglücken und Unwettern
      if (it.region && !it.ressort && topic !== 'quake' && topic !== 'disaster') { local++; continue; }
      let loc = null;
      if (it.geo) loc = { ent: { id: `g:${it.geo.join(',')}`, kind: 'city', cc: null, name: '', lat: it.geo[0], lon: it.geo[1] }, surface: '', score: 9, ents: new Set() };
      else loc = locate(gz.value, it);
      if (!loc) { unplaced++; if (unplacedList.length < 60) unplacedList.push(it.title); continue; }
      items.push({ ...it, topic, place: loc.ent, placeScore: loc.score, ents: loc.ents, placeLabel: placeLabel(gz.value, loc.ent, loc.surface, it.lang), w: wordsOf(gz.value, it) });
    }
    const now = Date.now();
    const stories = cluster(items).map((s) => ({ ...s, rank: Math.round(importance(s, now) * 10) / 10 }))
      .sort((a, b) => b.rank - a.rank || b.t - a.t).slice(0, MAX_STORIES);
    shared.newsStats = { raw: raw.length, local, placed: items.length, unplaced, stories: stories.length, unplacedList };
    return stories;
  }, { swr: true });
}

/** Nur für Tests: Verortung einer einzelnen Meldung ({ title, lead, teaser }). */
export async function locateText(cacheDir, item) {
  const gz = await gazetteer(cacheDir);
  const r = locate(gz, item);
  return r ? { name: r.surface || r.ent.name, kind: r.ent.kind, cc: r.ent.cc, lat: r.ent.lat, lon: r.ent.lon, score: r.score } : null;
}
