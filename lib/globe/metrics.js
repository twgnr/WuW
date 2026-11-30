// Kennzahlen für die Länderfarben. Jede Kennzahl sagt, woher ihre Werte kommen (load), wie sie
// in Stufen eingeteilt wird (breaks, aufsteigend) und welche Farbreihe gilt.
// Wird auch von der React-Oberfläche geladen, bevor Cesium da ist – deshalb nichts aus util.js.
import { tr, LOCALE } from '../i18n.js';

async function api(path) {
  const res = await fetch(path, { cache: 'no-store' });
  let body = null;
  try { body = await res.json(); } catch { /* leer */ }
  if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
  return body;
}

// Farbreihen mit sechs Stufen (ColorBrewer), von wenig nach viel
export const PALETTES = {
  heat: ['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#f03b20', '#bd0026'],
  blue: ['#eff3ff', '#c6dbef', '#9ecae1', '#6baed6', '#3182bd', '#08519c'],
  green: ['#edf8e9', '#c7e9c0', '#a1d99b', '#74c476', '#31a354', '#006d2c'],
  purple: ['#f2f0f7', '#dadaeb', '#bcbddc', '#9e9ac8', '#756bb1', '#54278f'],
  diverge: ['#d73027', '#fc8d59', '#fee08b', '#d9ef8b', '#91cf60', '#1a9850'], // schlecht → gut
};

const num = (v, d = 1) => v.toLocaleString(LOCALE, { maximumFractionDigits: d });
// Englisch: „$1.2 tn“, Minus vor dem Dollarzeichen
const usdEn = (v, d, unit) => `${v < 0 ? '-' : ''}$${num(Math.abs(v), d)}${unit}`;
export const fmtUsd = (v) => {
  const a = Math.abs(v);
  if (a >= 1e12) return tr(`${num(v / 1e12, 2)} Bio. $`, usdEn(v / 1e12, 2, ' tn'));
  if (a >= 1e9) return tr(`${num(v / 1e9, 1)} Mrd. $`, usdEn(v / 1e9, 1, ' bn'));
  if (a >= 1e6) return tr(`${num(v / 1e6, 0)} Mio. $`, usdEn(v / 1e6, 0, ' m'));
  return tr(`${num(v, 0)} $`, usdEn(v, 0, ''));
};
const fmtPct = (v) => tr(`${num(v, 1)} %`, `${num(v, 1)}%`);
const fmtCount = (v) => (v >= 1e6 ? tr(`${num(v / 1e6, 2)} Mio.`, `${num(v / 1e6, 2)} m`) : v >= 1e3 ? tr(`${num(v / 1e3, 0)} Tsd.`, `${num(v / 1e3, 0)}k`) : num(v, 0));

// Gemeinsame Abrufe, damit mehrere Kennzahlen derselben Quelle nur einmal laden
const loads = new Map();
const once = (key, fn) => { if (!loads.has(key)) loads.set(key, fn().catch((err) => { loads.delete(key); throw err; })); return loads.get(key); };

// Weltbank-Reihe → { iso: { value, year, series } } mit dem neuesten Wert
// Werte, die älter als sechs Jahre sind, bleiben weg (sonst stünde etwa Eritrea 2003 oben).
async function worldBank(field) {
  const d = await once('milspending', () => api('/api/milspending'));
  const out = {};
  const oldest = new Date().getFullYear() - 6;
  for (const [iso, c] of Object.entries(d.countries)) {
    const s = c[field];
    if (!s?.length) continue;
    const [year, value] = s.at(-1);
    if (year < oldest) continue;
    out[iso] = { value, year, series: s };
  }
  return out;
}

// Factbook-Kennzahl je Land (ISO) aus /api/economy
async function factbook(pick, yearOf = () => null) {
  const d = await once('economy', () => api('/api/economy'));
  const out = {};
  for (const c of Object.values(d)) {
    if (!c.iso) continue;
    const r = pick(c, d);
    if (r == null) continue;
    const v = typeof r === 'object' ? r : { value: r };
    if (v.value == null || !Number.isFinite(v.value)) continue;
    out[c.iso] = { year: yearOf(c), ...v };
  }
  return out;
}
// Anteil eines Partners am Export/Import (Factbook, fünf größte Partner). Nicht genannt heißt:
// kleiner als der fünftgrößte – gezählt als 0 mit Hinweis.
const partnerShare = (list, code) => (c) => {
  const ps = c[list];
  if (!ps?.length) return null;
  const p = ps.find((x) => x.code === code);
  if (p) return { value: p.pct, extra: [[tr('Rang unter den Partnern', 'Rank among partners'), String(ps.indexOf(p) + 1)]] };
  return { value: 0, extra: [[tr('Hinweis', 'Note'), tr(`nicht unter den fünf größten Partnern (kleiner als ${ps.at(-1).pct} %)`, `not among the five largest partners (less than ${ps.at(-1).pct}%)`)]] };
};
const top1 = (list) => (c) => (c[list]?.[0] ? { value: c[list][0].pct, extra: [[tr('Größter Partner', 'Largest partner'), c[list][0].name]] } : null);

// Tageswerte: nach `ms` neu laden statt für die ganze Sitzung
const stamps = new Map();
const onceFor = (key, ms, fn) => {
  if (Date.now() - (stamps.get(key) ?? 0) > ms) { loads.delete(key); stamps.set(key, Date.now()); }
  return once(key, fn);
};
const dayDe = (d) => (d ? tr(`${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`, `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`) : '?');
const eur = (v) => `${num(v, 1)} €/MWh`;
const pp = (v) => `${v > 0 ? '+' : ''}${num(v, 1)} ${tr('%-Punkte', 'pp')}`;

// Day-Ahead-Strompreise je Land aus /api/power/prices (Mittel des heutigen Tages)
async function powerPrices() {
  const d = await onceFor('powerprices', 3600_000, () => api('/api/power/prices'));
  if (d.running) stamps.delete('powerprices'); // noch im Aufbau: beim nächsten Wählen neu laden
  const out = {};
  for (const [iso, c] of Object.entries(d.countries ?? {})) {
    if (c.avg == null) continue;
    const many = c.zones.length > 1;
    const avgs = c.zones.map((z) => z.avg);
    out[iso] = {
      value: c.avg, year: null, series: c.series,
      extra: [
        [tr('Stand', 'As of'), tr(`Tagesmittel ${dayDe(c.day)}${c.day !== d.day ? ' (für heute noch keine Preise)' : ''}`, `daily mean ${dayDe(c.day)}${c.day !== d.day ? ' (no prices for today yet)' : ''}`)],
        [tr('Tiefstwert', 'Low'), tr(`${eur(c.min)} um ${c.minAt}`, `${eur(c.min)} at ${c.minAt}`) + (c.minZone ? ` (${c.minZone})` : '')],
        [tr('Höchstwert', 'High'), tr(`${eur(c.max)} um ${c.maxAt}`, `${eur(c.max)} at ${c.maxAt}`) + (c.maxZone ? ` (${c.maxZone})` : '')],
        ...(c.tomorrow != null ? [[tr('Morgen (Mittel)', 'Tomorrow (mean)'), eur(c.tomorrow)]] : []),
        ...(many ? [[tr('Gebotszonen', 'Bidding zones'), tr(`${c.zones.length} Zonen, Mittel ${eur(Math.min(...avgs))} – ${eur(Math.max(...avgs))}`, `${c.zones.length} zones, mean ${eur(Math.min(...avgs))} – ${eur(Math.max(...avgs))}`)], ...c.zones.map((z) => [z.bzn, eur(z.avg)])] : []),
        ...(d.running ? [[tr('Hinweis', 'Note'), tr(`Noch im Aufbau: ${d.done} von ${d.total} Gebotszonen geladen – Kennzahl später erneut wählen.`, `Still building: ${d.done} of ${d.total} bidding zones loaded – select the metric again later.`)]] : []),
      ],
    };
  }
  return out;
}

// Füllstand der Gasspeicher je Land aus /api/gas/storage
async function gasStorage() {
  const d = await onceFor('gasstorage', 3 * 3600_000, () => api('/api/gas/storage'));
  const out = {};
  for (const [iso, c] of Object.entries(d.countries ?? {})) {
    if (c.full == null) continue;
    const extra = [[tr('Stand', 'As of'), tr(`Gastag ${dayDe(c.day)}`, `gas day ${dayDe(c.day)}`)]];
    if (c.twh != null && c.wgv != null) extra.push([tr('Gespeichert', 'Stored'), tr(`${num(c.twh, 1)} von ${num(c.wgv, 1)} TWh`, `${num(c.twh, 1)} of ${num(c.wgv, 1)} TWh`)]);
    if (c.change7 != null) {
      const dir = c.change7 < -0.05 ? tr('Ausspeicherung', 'withdrawal') : c.change7 > 0.05 ? tr('Einspeicherung', 'injection') : tr('kaum Bewegung', 'little change');
      extra.push([tr('Trend (7 Tage)', 'Trend (7 days)'), `${dir}, ${pp(c.change7)}${c.net7 != null ? tr(` (netto ${num(c.net7, 0)} GWh/Tag)`, ` (net ${num(c.net7, 0)} GWh/day)`) : ''}`]);
    }
    if (c.inj != null || c.wd != null) extra.push([tr('Letzter Gastag', 'Last gas day'), tr(`${num(c.inj ?? 0, 0)} GWh ein, ${num(c.wd ?? 0, 0)} GWh aus`, `${num(c.inj ?? 0, 0)} GWh in, ${num(c.wd ?? 0, 0)} GWh out`)]);
    if (c.yearAgo?.full != null) extra.push([tr('Vor einem Jahr', 'A year ago'), tr(`${fmtPct(c.yearAgo.full)} (jetzt ${pp(c.full - c.yearAgo.full)})`, `${fmtPct(c.yearAgo.full)} (now ${pp(c.full - c.yearAgo.full)})`)]);
    if (d.eu?.full != null) extra.push([tr('EU gesamt', 'EU total'), fmtPct(d.eu.full)]);
    out[iso] = { value: c.full, year: null, series: c.series, extra };
  }
  return out;
}

const FB = tr('CIA World Factbook (letzte Ausgabe)', 'CIA World Factbook (last edition)');
const FB_NOTE = tr('Das Factbook ist im Februar 2026 eingestellt worden; die Werte stammen meist aus 2023/24.', 'The Factbook was discontinued in February 2026; most values are from 2023/24.');
const WB_SIPRI = tr('Weltbank (Daten von SIPRI)', 'World Bank (SIPRI data)');

// Anzeigenamen der Gruppen – `group` selbst bleibt als Schlüssel deutsch
export const GROUP_NAMES = {
  Militär: tr('Militär', 'Military'), Wirtschaft: tr('Wirtschaft', 'Economy'), Abhängigkeit: tr('Abhängigkeit', 'Dependency'),
  Sanktionen: tr('Sanktionen', 'Sanctions'), Energie: tr('Energie', 'Energy'), Internet: 'Internet',
};
export const groupName = (g) => GROUP_NAMES[g] ?? g;

export const METRICS = {
  milGdp: {
    group: 'Militär', name: tr('Militärausgaben in % des BIP', 'Military spending as % of GDP'), short: tr('% des BIP', '% of GDP'), source: WB_SIPRI,
    breaks: [1, 1.5, 2, 3, 5], palette: 'heat', fmt: fmtPct, load: () => worldBank('gdp'),
  },
  milUsd: {
    group: 'Militär', name: tr('Militärausgaben in US-Dollar', 'Military spending in US dollars'), short: tr('US-$', 'US$'), source: WB_SIPRI,
    breaks: [5e8, 2e9, 1e10, 3e10, 1e11], palette: 'heat', fmt: fmtUsd, load: () => worldBank('usd'),
  },
  milGov: {
    group: 'Militär', name: tr('Militärausgaben in % der Staatsausgaben', 'Military spending as % of government spending'), short: tr('% Staatsausg.', '% gov. spending'), source: WB_SIPRI,
    breaks: [3, 5, 8, 12, 20], palette: 'heat', fmt: fmtPct, load: () => worldBank('gov'),
  },
  milPers: {
    group: 'Militär', name: tr('Streitkräfte (Soldaten)', 'Armed forces (personnel)'), short: tr('Soldaten', 'Personnel'), source: tr('Weltbank (Daten des IISS)', 'World Bank (IISS data)'),
    breaks: [1e4, 5e4, 1e5, 3e5, 1e6], palette: 'purple', fmt: fmtCount, load: () => worldBank('pers'),
  },

  // ── Wirtschaft (Factbook) ──
  gdp: {
    group: 'Wirtschaft', name: tr('Bruttoinlandsprodukt', 'Gross domestic product'), short: tr('BIP', 'GDP'), source: FB, note: FB_NOTE,
    breaks: [1e10, 5e10, 2e11, 1e12, 4e12], palette: 'blue', fmt: fmtUsd, load: () => factbook((c) => c.gdp, (c) => c.gdpYear),
  },
  gdpPc: {
    group: 'Wirtschaft', name: tr('BIP pro Kopf (Kaufkraft)', 'GDP per capita (PPP)'), short: tr('pro Kopf', 'per capita'), source: FB, note: FB_NOTE,
    breaks: [3000, 8000, 15000, 30000, 50000], palette: 'blue', fmt: (v) => tr(`${num(v, 0)} $`, `$${num(v, 0)}`), load: () => factbook((c) => c.gdpPc),
  },
  growth: {
    group: 'Wirtschaft', name: tr('Wirtschaftswachstum', 'Economic growth'), short: tr('Wachstum', 'Growth'), source: FB, note: FB_NOTE,
    breaks: [-2, 0, 1.5, 3, 5], palette: 'diverge', fmt: fmtPct, load: () => factbook((c) => c.growth),
  },
  inflation: {
    group: 'Wirtschaft', name: 'Inflation', short: 'Inflation', source: FB, note: FB_NOTE,
    breaks: [2, 4, 7, 12, 25], palette: 'heat', fmt: fmtPct, load: () => factbook((c) => c.inflation),
  },
  unemployment: {
    group: 'Wirtschaft', name: tr('Arbeitslosigkeit', 'Unemployment'), short: tr('Arbeitslos', 'Unemployed'), source: FB, note: FB_NOTE,
    breaks: [3, 5, 8, 12, 20], palette: 'heat', fmt: fmtPct, load: () => factbook((c) => c.unemployment),
  },
  openness: {
    group: 'Wirtschaft', name: tr('Exporte in % des BIP', 'Exports as % of GDP'), short: tr('Exportquote', 'Export ratio'), source: FB,
    note: `${tr('Wie stark ein Land vom Außenhandel lebt.', 'How much a country lives off foreign trade.')} ${FB_NOTE}`,
    breaks: [10, 20, 35, 50, 80], palette: 'green', fmt: fmtPct, load: () => factbook((c) => (c.gdp && c.exports ? Math.round((c.exports / c.gdp) * 1000) / 10 : null)),
  },

  // ── Abhängigkeiten (Factbook, Anteil am Export/Import) ──
  topExp: {
    group: 'Abhängigkeit', name: tr('Anteil des größten Abnehmers am Export', 'Share of the largest buyer in exports'), short: tr('größter Abnehmer', 'largest buyer'), source: FB,
    note: `${tr('Hoch heißt: abhängig von einem einzigen Kunden.', 'High means: dependent on a single customer.')} ${FB_NOTE}`,
    breaks: [15, 20, 30, 40, 55], palette: 'purple', fmt: fmtPct, load: () => factbook(top1('expPartners')),
  },
  topImp: {
    group: 'Abhängigkeit', name: tr('Anteil des größten Lieferanten am Import', 'Share of the largest supplier in imports'), short: tr('größter Lieferant', 'largest supplier'), source: FB,
    note: `${tr('Hoch heißt: abhängig von einem einzigen Lieferanten.', 'High means: dependent on a single supplier.')} ${FB_NOTE}`,
    breaks: [15, 20, 30, 40, 55], palette: 'purple', fmt: fmtPct, load: () => factbook(top1('impPartners')),
  },
  impCn: {
    group: 'Abhängigkeit', name: tr('Anteil Chinas am Import', "China's share of imports"), short: tr('China (Import)', 'China (imports)'), source: FB, note: FB_NOTE,
    breaks: [1, 10, 15, 20, 30], palette: 'heat', fmt: fmtPct, load: () => factbook(partnerShare('impPartners', 'ch')),
  },
  expCn: {
    group: 'Abhängigkeit', name: tr('Anteil Chinas am Export', "China's share of exports"), short: tr('China (Export)', 'China (exports)'), source: FB, note: FB_NOTE,
    breaks: [1, 10, 15, 25, 40], palette: 'heat', fmt: fmtPct, load: () => factbook(partnerShare('expPartners', 'ch')),
  },
  impUs: {
    group: 'Abhängigkeit', name: tr('Anteil der USA am Import', 'US share of imports'), short: tr('USA (Import)', 'USA (imports)'), source: FB, note: FB_NOTE,
    breaks: [1, 10, 15, 20, 30], palette: 'blue', fmt: fmtPct, load: () => factbook(partnerShare('impPartners', 'us')),
  },
  expUs: {
    group: 'Abhängigkeit', name: tr('Anteil der USA am Export', 'US share of exports'), short: tr('USA (Export)', 'USA (exports)'), source: FB, note: FB_NOTE,
    breaks: [1, 10, 15, 25, 40], palette: 'blue', fmt: fmtPct, load: () => factbook(partnerShare('expPartners', 'us')),
  },
  impRu: {
    group: 'Abhängigkeit', name: tr('Anteil Russlands am Import', "Russia's share of imports"), short: tr('Russland (Import)', 'Russia (imports)'), source: FB, note: FB_NOTE,
    breaks: [1, 5, 10, 20, 30], palette: 'heat', fmt: fmtPct, load: () => factbook(partnerShare('impPartners', 'rs')),
  },
  impDe: {
    group: 'Abhängigkeit', name: tr('Anteil Deutschlands am Import', "Germany's share of imports"), short: tr('Deutschland (Import)', 'Germany (imports)'), source: FB, note: FB_NOTE,
    breaks: [1, 5, 10, 20, 30], palette: 'green', fmt: fmtPct, load: () => factbook(partnerShare('impPartners', 'gm')),
  },

  // ── Sanktionen ──
  sanctions: {
    group: 'Sanktionen', name: tr('Sanktionierte Personen, Firmen, Schiffe je Land', 'Sanctioned people, companies, ships per country'), short: tr('Sanktionen', 'Sanctions'),
    source: tr('OpenSanctions (nicht-kommerziell, CC BY-NC 4.0)', 'OpenSanctions (non-commercial, CC BY-NC 4.0)'),
    note: tr('Zahl der Einträge aus über 90 Sanktionslisten (UN, EU, USA, Großbritannien, …), deren Land dieses Land ist – Staatsangehörigkeit, Sitz oder Flagge. Viele Einträge heißen nicht, dass das Land selbst sanktioniert ist.',
      'Number of entries from over 90 sanctions lists (UN, EU, USA, UK, …) linked to this country – by nationality, seat or flag. Many entries do not mean the country itself is sanctioned.'),
    breaks: [10, 50, 200, 1000, 5000], palette: 'heat', fmt: (v) => num(v, 0),
    load: async () => {
      const d = await once('sanctions', () => api('/api/sanctions'));
      return Object.fromEntries(Object.entries(d.countries).map(([iso, n]) => [iso, { value: n, year: null }]));
    },
  },

  // ── Energie ──
  powerPrice: {
    group: 'Energie', name: tr('Strompreis (Day-Ahead, heute)', 'Electricity price (day-ahead, today)'), short: tr('Strompreis', 'Power price'),
    source: tr('Energy-Charts (Fraunhofer ISE), Day-Ahead-Börse', 'Energy-Charts (Fraunhofer ISE), day-ahead market'),
    note: tr('Tagesmittel des Großhandelspreises am Day-Ahead-Markt, ohne Steuern und Netzentgelte. Länder mit mehreren Gebotszonen (Italien, Norwegen, Schweden, Dänemark): einfaches Mittel der Zonen. Die Zonen werden nacheinander geladen (die Quelle erlaubt 2 Abrufe pro Minute) – beim ersten Start dauert es gut 20 Minuten, bis alle da sind. Für die meisten Zonen nur zur privaten Nutzung freigegeben.',
      'Daily mean wholesale price on the day-ahead market, excluding taxes and grid fees. Countries with several bidding zones (Italy, Norway, Sweden, Denmark): simple mean of the zones. Zones are loaded one after another (the source allows 2 requests per minute) – on first start it takes a good 20 minutes until all are in. Most zones are licensed for private use only.'),
    breaks: [100, 150, 200, 250, 300], palette: 'heat', fmt: (v) => `${num(v, 0)} €/MWh`, load: powerPrices,
  },
  gasFull: {
    group: 'Energie', name: tr('Füllstand der Gasspeicher', 'Gas storage level'), short: tr('Gasspeicher', 'Gas storage'), source: 'GIE AGSI+',
    note: tr('Anteil des Arbeitsgasvolumens, der gefüllt ist (Stand Ende des letzten gemeldeten Gastags, täglich gegen 19:30 Uhr). Verlauf im Wochenabstand. Braucht einen kostenlosen GIE-Schlüssel.',
      'Share of the working gas volume that is filled (as of the end of the last reported gas day, published daily around 19:30). History in weekly steps. Needs a free GIE key.'),
    breaks: [40, 55, 65, 75, 85], palette: 'diverge', fmt: fmtPct, load: gasStorage,
  },

  // ── Internet ── (live, deshalb ohne once())
  internet: {
    group: 'Internet', name: tr('Internet-Störung (stärkster Rückgang, letzte 24 h)', 'Internet disruption (largest drop, last 24 h)'), short: tr('Rückgang', 'Drop'), source: 'IODA (Georgia Tech)',
    note: tr('Stärkster mittlerer Rückgang einer IODA-Messreihe (BGP, Active Probing, Telescope) gegenüber dem üblichen Verlauf, für Störungen der letzten 24 Stunden. Länder ohne Störung bleiben ungefärbt.',
      'Largest mean drop of an IODA signal (BGP, active probing, telescope) compared with its usual pattern, for disruptions in the last 24 hours. Countries without a disruption stay uncolored.'),
    breaks: [5, 10, 25, 50, 75], palette: 'heat', fmt: fmtPct,
    load: async () => {
      const d = await api('/api/internet');
      return Object.fromEntries(d.countries.filter((c) => c.d24 != null).map((c) => [c.iso, {
        value: c.d24, year: null,
        extra: [['Status', c.ongoing ? tr('dauert an', 'ongoing') : tr('beendet', 'ended')], ...(c.cf?.[0] ? [[tr('Ursache (Cloudflare)', 'Cause (Cloudflare)'), c.cf[0].cause]] : [])],
      }]));
    },
  },
};

export const metricGroups = () => {
  const out = new Map();
  for (const [key, m] of Object.entries(METRICS)) {
    if (!out.has(m.group)) out.set(m.group, []);
    out.get(m.group).push({ key, name: m.name });
  }
  return [...out].map(([group, list]) => ({ group, name: groupName(group), list }));
};

/** Stufe 0–5 für einen Wert */
export function stepOf(m, v) {
  let i = 0;
  while (i < m.breaks.length && v >= m.breaks[i]) i++;
  return i;
}

/** Legende: [{ color, label }] */
export function legendOf(m) {
  const colors = PALETTES[m.palette];
  const b = m.breaks;
  return colors.map((color, i) => ({
    color,
    label: i === 0 ? tr(`unter ${m.fmt(b[0])}`, `under ${m.fmt(b[0])}`) : i === b.length ? tr(`ab ${m.fmt(b[i - 1])}`, `${m.fmt(b[i - 1])} and up`) : `${m.fmt(b[i - 1])} – ${m.fmt(b[i])}`,
  }));
}
