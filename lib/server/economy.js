// Wirtschaftsdaten und Handelspartner aller Länder aus dem CIA World Factbook.
// Die CIA hat das Factbook im Februar 2026 eingestellt; die letzte Ausgabe liegt als
// gemeinfreier Abzug auf GitHub (factbook/factbook.json). Sie wird einmal geladen, aufbereitet
// und unter data/cache gespeichert – neue Daten kommen nicht mehr, deshalb nur monatlich prüfen.
import { gunzipSync } from 'node:zlib';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { cached, fetchWithTimeout, mark } from './sources.js';
import { COMMODITIES_DE } from './commodities-de.js';
import { regionEn } from './countries.js';
import { L } from '../i18n-core.js';

const SOURCE = 'https://codeload.github.com/factbook/factbook.json/tar.gz/refs/heads/master';
const FILE = 'factbook-economy.json';
const REFRESH_MS = 30 * 86400_000;
const VERSION = 2; // Aufbau der gespeicherten Datei – bei Änderungen erhöhen, dann wird neu aufbereitet

// Schreibweisen in den Partnerlisten, die nicht dem Kurznamen des Landes entsprechen.
const ALIASES = {
  usa: 'us', us: 'us', 'united states': 'us', uae: 'ae', 'united arab emirates': 'ae', uk: 'uk', 's. korea': 'ks', 'south korea': 'ks',
  'n. korea': 'kn', nz: 'nz', "cote d'ivoire": 'iv', "côte d'ivoire": 'iv', 'bahamas, the': 'bf', 'the bahamas': 'bf', bahamas: 'bf',
  'gambia, the': 'ga', 'the gambia': 'ga', 'dominican republic': 'dr', 'congo, republic of the': 'cf', 'republic of the congo': 'cf',
  'congo, democratic republic of the': 'cg', 'democratic republic of the congo': 'cg', drc: 'cg', myanmar: 'bm', burma: 'bm',
  'czech republic': 'ez', czechia: 'ez', turkiye: 'tu', 'türkiye': 'tu', micronesia: 'fm', 'federated states of micronesia': 'fm',
  'bosnia and herzegovina': 'bk', 'trinidad and tobago': 'td', 'antigua and barbuda': 'ac', 'saint vincent and the grenadines': 'vc',
  'saint lucia': 'st', 'saint kitts and nevis': 'sc', 'hong kong': 'hk', macau: 'mc', macao: 'mc', 'west bank': 'we', gaza: 'gz',
};
const SKIP = new Set(['xx', 'ee']); // Welt, Europäische Union

const strip = (s) => String(s ?? '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&ocirc;/g, 'ô').replace(/&eacute;/g, 'é')
  .replace(/&[a-z]+;/g, '').trim();
const norm = (s) => strip(s).toLowerCase().replace(/&/g, 'and').replace(/^st\.?\s+/, 'saint ').replace(/\s+/g, ' ').trim();

// Neuester Jahreswert aus {"Exports 2024": {text}, "Exports 2023": …} oder direkt {text}.
function latest(field) {
  if (!field) return null;
  if (field.text) return { text: strip(field.text), year: Number(/\((\d{4})/.exec(field.text)?.[1]) || null };
  const years = Object.keys(field).map((k) => [k, Number(/(\d{4})$/.exec(k)?.[1])]).filter(([, y]) => y).sort((a, b) => b[1] - a[1]);
  return years.length ? { text: strip(field[years[0][0]].text), year: years[0][1] } : null;
}
function money(text) {
  const m = /(-?)\$\s?([\d.,]+)\s*(trillion|billion|million)?/i.exec(text ?? '');
  if (!m) return null;
  const v = Math.round(Number(m[2].replace(/,/g, '')) * ({ trillion: 1e12, billion: 1e9, million: 1e6 }[m[3]?.toLowerCase()] ?? 1));
  return Number.isFinite(v) ? (m[1] ? -v : v) : null;
}
const pct = (text) => { const m = /(-?[\d.]+)%/.exec(text ?? ''); return m ? Number(m[1]) : null; };

function coords(text) {
  const m = /(\d+)\s+(\d+)\s*([NS]),\s*(\d+)\s+(\d+)\s*([EW])/.exec(text ?? '');
  if (!m) return null;
  const lat = (Number(m[1]) + Number(m[2]) / 60) * (m[3] === 'S' ? -1 : 1);
  const lon = (Number(m[4]) + Number(m[5]) / 60) * (m[6] === 'W' ? -1 : 1);
  return [lat, lon];
}

let displayNames = null;
const SHORT_DE = { hk: 'Hongkong', mo: 'Macau', ps: 'Palästinensische Gebiete' };
function germanName(iso, fallback) {
  if (!iso) return fallback;
  if (SHORT_DE[iso]) return SHORT_DE[iso];
  try {
    displayNames ??= new Intl.DisplayNames(['de'], { type: 'region' });
    const n = displayNames.of(iso.toUpperCase());
    return n && n !== iso.toUpperCase() ? n : fallback;
  } catch {
    return fallback;
  }
}

function partners(field) {
  const raw = strip(field?.text);
  if (!raw) return { list: [], year: null };
  const year = Number(/\((\d{4})/.exec(raw)?.[1]) || null;
  const list = [];
  for (const piece of raw.replace(/\([^)]*\)/g, '').split(/%\s*,\s*/)) {
    const m = /^(.*?)\s+([\d.]+)\s*%?\s*$/.exec(piece.trim());
    if (m) list.push({ name: m[1].trim(), pct: Number(m[2]) });
  }
  return { list, year };
}
const goods = (field) => strip(field?.text).replace(/\([^)]*\)/g, '').split(',').map((s) => s.trim()).filter((s) => s && s.length < 60)
  .map((s) => COMMODITIES_DE[s.toLowerCase()] ?? s);

// Dateien aus einem tar-Archiv: Name → Inhalt (nur reguläre Dateien).
function* untar(buf) {
  let off = 0;
  while (off + 512 <= buf.length) {
    const head = buf.subarray(off, off + 512);
    if (head.every((b) => b === 0)) break;
    const str = (a, b) => head.subarray(a, b).toString('utf8').replace(/\0.*$/s, '');
    const size = Number.parseInt(str(124, 136).trim() || '0', 8);
    const type = String.fromCharCode(head[156] || 48);
    const name = (str(345, 500) ? `${str(345, 500)}/` : '') + str(0, 100);
    off += 512;
    if (type === '0') yield [name, buf.subarray(off, off + size)];
    off += Math.ceil(size / 512) * 512;
  }
}

function build(tgz) {
  const raw = new Map(); // Kennung → JSON
  for (const [name, data] of untar(gunzipSync(tgz))) {
    const m = /\/([a-z-]+)\/([a-z]{2})\.json$/.exec(name);
    if (!m || ['meta', 'oceans', 'world', 'antarctica'].includes(m[1]) || SKIP.has(m[2])) continue;
    try { raw.set(m[2], JSON.parse(data.toString('utf8'))); } catch { /* defekte Datei */ }
  }
  // Namensverzeichnis für die Partnerlisten
  const index = new Map(Object.entries(ALIASES));
  for (const [code, j] of raw) {
    const cn = j.Government?.['Country name'] ?? {};
    for (const k of ['conventional short form', 'conventional long form']) {
      const n = norm(cn[k]?.text);
      if (n && n !== 'none' && !index.has(n)) index.set(n, code);
    }
  }
  const countries = {};
  for (const [code, j] of raw) {
    const e = j.Economy ?? {};
    const pos = coords(j.Geography?.['Geographic coordinates']?.text);
    if (!pos) continue;
    const cn = j.Government?.['Country name'] ?? {};
    let nameEn = strip(cn['conventional short form']?.text);
    if (!nameEn || nameEn === 'none') nameEn = strip(cn['conventional long form']?.text) || code.toUpperCase();
    let iso = /\.([a-z]{2})\b/.exec(j.Communications?.['Internet country code']?.text ?? '')?.[1] ?? null;
    if (iso === 'uk') iso = 'gb';
    const ex = partners(e['Exports - partners']);
    const im = partners(e['Imports - partners']);
    const resolve = (list) => list.map((p) => ({ code: index.get(norm(p.name)) ?? null, en: p.name, pct: p.pct }));
    const gdp = latest(e['GDP (official exchange rate)']);
    const exp = latest(e.Exports), imp = latest(e.Imports);
    const sec = e['GDP - composition, by sector of origin'] ?? {};
    countries[code] = {
      code, iso, nameEn, name: germanName(iso, nameEn), lat: pos[0], lon: pos[1],
      cap: coords(j.Government?.Capital?.['geographic coordinates']?.text), // Hauptstadt [Breite, Länge]
      gdp: money(gdp?.text), gdpYear: gdp?.year ?? null,
      gdpPc: money(latest(e['Real GDP per capita'])?.text),
      growth: pct(latest(e['Real GDP growth rate'])?.text),
      inflation: pct(latest(e['Inflation rate (consumer prices)'])?.text),
      unemployment: pct(latest(e['Unemployment rate'])?.text),
      exports: money(exp?.text), imports: money(imp?.text), tradeYear: exp?.year ?? imp?.year ?? null,
      current: money(latest(e['Current account balance'])?.text),
      sectors: ['agriculture', 'industry', 'services'].map((k) => pct(sec[k]?.text)),
      expPartners: resolve(ex.list), impPartners: resolve(im.list), partnerYear: ex.year ?? im.year,
      expGoods: goods(e['Exports - commodities']), impGoods: goods(e['Imports - commodities']),
    };
  }
  // Partnernamen auf Deutsch, sobald alle Länder bekannt sind
  for (const c of Object.values(countries)) {
    for (const p of [...c.expPartners, ...c.impPartners]) {
      p.name = (p.code && countries[p.code]?.name) || p.en;
      if (p.code && !countries[p.code]) p.code = null;
    }
  }
  return countries;
}

// Englische Fassung von Länder-, Partner- und Güternamen – erst beim Ausliefern, damit die gespeicherte
// Datei unverändert bleibt (dort stehen die Güter schon auf Deutsch, zurück geht es über COMMODITIES_DE).
const GOODS_EN = {};
for (const [en, de] of Object.entries(COMMODITIES_DE)) GOODS_EN[de] ??= en[0].toUpperCase() + en.slice(1);
const goodsL = (g) => (GOODS_EN[g] ? L(g, GOODS_EN[g]) : g);
function bilingual(countries) {
  const en = (c) => regionEn(c.iso, c.nameEn);
  const out = {};
  for (const [code, c] of Object.entries(countries)) {
    const partner = (p) => ({ ...p, name: L(p.name, p.code && countries[p.code] ? en(countries[p.code]) : p.en) });
    out[code] = {
      ...c, name: L(c.name, en(c)),
      expPartners: c.expPartners.map(partner), impPartners: c.impPartners.map(partner),
      expGoods: c.expGoods.map(goodsL), impGoods: c.impGoods.map(goodsL),
    };
  }
  return out;
}

export function economy(cacheDir) {
  return cached('economy', 24 * 3600_000, async () => {
    const path = join(cacheDir, FILE);
    let old = null;
    try {
      const age = Date.now() - (await stat(path)).mtimeMs;
      const saved = JSON.parse(await readFile(path, 'utf8'));
      if (saved.version === VERSION) old = saved.countries;
      if (old && age < REFRESH_MS) { mark('factbook', true, L(`${Object.keys(old).length} Länder (gespeichert)`, `${Object.keys(old).length} countries (cached)`)); return bilingual(old); }
    } catch { /* noch nicht gespeichert */ }
    try {
      const tgz = await fetchWithTimeout(SOURCE, { as: 'buffer', timeout: 120000 });
      const countries = build(tgz);
      if (Object.keys(countries).length < 150) throw new Error(L('zu wenige Länder im Abzug', 'too few countries in the snapshot'));
      await mkdir(cacheDir, { recursive: true });
      await writeFile(path, JSON.stringify({ version: VERSION, countries }));
      mark('factbook', true, L(`${Object.keys(countries).length} Länder`, `${Object.keys(countries).length} countries`));
      return bilingual(countries);
    } catch (err) {
      if (old) { mark('factbook', true, L(`${Object.keys(old).length} Länder (gespeichert, Erneuerung: ${err.message})`, `${Object.keys(old).length} countries (cached, refresh failed: ${err.message})`)); return bilingual(old); }
      mark('factbook', false, err.message);
      throw err;
    }
  });
}
