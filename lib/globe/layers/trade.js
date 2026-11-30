// Handelsverflechtung nach dem CIA World Factbook (letzte Ausgabe, Handelspartner 2023).
// Jedes Land ist ein Punkt (Größe nach Exportvolumen). Ein ausgewähltes Land zeigt Bögen zu
// seinen fünf größten Abnehmern (grün, Pfeil zum Partner) und Lieferanten (blau, Pfeil zum Land);
// auf Wunsch auch die Länder, für die es selbst ein Haupthandelspartner ist. Das „Weltnetz“
// verbindet jedes Land mit seinem wichtigsten Exportmarkt.
// Für das ausgewählte Land kommen die Partner bevorzugt aus UN Comtrade (aktuelle Dollarwerte, bis zu
// zwölf Partner); meldet ein Land dort nicht, gilt das Factbook.
import { C, api } from '../util.js';
import { tr, EN, LOCALE } from '../../i18n.js';

export const TRADE_COLORS = { export: '#3ddc84', import: '#4dabff', depends: '#ffa94d', marker: '#f2c14e' };
// Farben für die großen Drehkreuze im Weltnetz, alle anderen grau
const HUB_COLORS = { ch: '#ff4d4d', us: '#4dabff', gm: '#ffd43b', in: '#ff922b', ja: '#e599f7', fr: '#74c0fc', nl: '#ff8787', ae: '#69db7c', sp: '#ffa8a8', it: '#63e6be', sf: '#a9e34b', rs: '#adb5bd' };

const fmtUsd = (v) => {
  if (v == null) return '–';
  const a = Math.abs(v);
  // Englisch ohne Vorzeichen in der Zahl – das Minus steht vor „US$“
  const n = (x, d) => (EN ? Math.abs(x) : x).toLocaleString(LOCALE, { maximumFractionDigits: d });
  const s = a >= 1e12 ? `${n(v / 1e12, 2)} ${tr('Bio.', 'tn')}`
    : a >= 1e9 ? `${n(v / 1e9, 1)} ${tr('Mrd.', 'bn')}`
      : a >= 1e6 ? `${n(v / 1e6, 0)} ${tr('Mio.', 'm')}`
        : n(v);
  return tr(`${s} US-$`, `${v < 0 ? '-' : ''}US$${s}`);
};
const fmtPct = (v) => (v == null ? '–' : tr(`${v.toLocaleString(LOCALE, { maximumFractionDigits: 1 })} %`, `${v.toLocaleString(LOCALE, { maximumFractionDigits: 1 })}%`));
export { fmtUsd, fmtPct };

// Bogen über der Erde: Großkreis mit Höhe, die zur Mitte hin ansteigt.
function arc(a, b, scale = 1) {
  const g = new C.EllipsoidGeodesic(C.Cartographic.fromDegrees(a.lon, a.lat), C.Cartographic.fromDegrees(b.lon, b.lat));
  const dist = g.surfaceDistance;
  const top = Math.min(2.6e6, dist * 0.17) * scale + 40_000;
  const n = Math.max(12, Math.ceil(dist / 150_000));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const c = g.interpolateUsingFraction(f);
    out.push(C.Cartesian3.fromRadians(c.longitude, c.latitude, Math.sin(Math.PI * f) * top));
  }
  return out;
}

export function createTrade(viewer) {
  const scene = viewer.scene;
  const points = scene.primitives.add(new C.PointPrimitiveCollection());
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const selLines = scene.primitives.add(new C.PolylineCollection());
  const selLabels = scene.primitives.add(new C.LabelCollection({ scene }));
  const netLines = scene.primitives.add(new C.PolylineCollection());
  const countries = new Map(); // Kennung → Land
  const marks = new Map(); // Kennung → { pt, lb, pos }
  // cmd: Warengruppe (HS) für UN Comtrade, 'TOTAL' = alle Waren
  const state = { on: false, loaded: false, error: null, network: false, deps: false, selected: null, year: null, source: 'comtrade', cmd: 'TOTAL', commodities: null };
  let loading = null;
  const ct = new Map(); // "ISO:Warengruppe" → Comtrade-Antwort | { loading } | { failed }
  const byIso = new Map(); // ISO → Factbook-Kennung
  const waiting = new Map(); // "ISO:Warengruppe" → Promise

  function fetchTrade(iso, cmd = state.cmd) {
    const key = `${iso}:${cmd}`;
    if (waiting.has(key)) return waiting.get(key);
    if (ct.has(key) && !ct.get(key).loading) return Promise.resolve(ct.get(key));
    ct.set(key, { loading: true });
    const job = api(`/api/trade?iso=${iso}&cmd=${cmd}`)
      .then((d) => { ct.set(key, d); return d; })
      .catch((err) => { ct.set(key, { failed: err.message }); return ct.get(key); })
      .finally(() => waiting.delete(key));
    waiting.set(key, job);
    return job;
  }
  function loadTrade(c) {
    if (!c?.iso || ct.has(`${c.iso}:${state.cmd}`)) return;
    fetchTrade(c.iso).then(() => { if (state.selected === c.code) drawSelection(c.code); });
  }

  /** Partner des Landes aus der gewählten Quelle: { source, year, exports, imports, exp, imp, status, reason } */
  function partnersOf(c) {
    const fb = { source: 'CIA World Factbook', year: c.partnerYear, exports: c.exports, imports: c.imports, exp: c.expPartners, imp: c.impPartners };
    const goods = state.cmd !== 'TOTAL';
    if (state.source !== 'comtrade' && !goods) return { ...fb, status: 'factbook' };
    const d = c.iso ? ct.get(`${c.iso}:${state.cmd}`) : null;
    // Für einzelne Warengruppen gibt es keinen Rückfall aufs Factbook – dort stehen nur Gesamtwerte.
    const none = { source: 'UN Comtrade', year: null, exports: null, imports: null, exp: [], imp: [] };
    if (!d || d.loading) return goods ? { ...none, status: 'loading' } : { ...fb, status: 'loading' };
    if (d.failed || !d.year) return { ...(goods ? none : fb), status: 'fallback', reason: d.failed ?? d.reason ?? tr('keine Daten', 'no data') };
    const map = (ps) => ps.map((p) => ({ code: byIso.get(p.iso) ?? null, en: p.iso, name: (byIso.get(p.iso) && countries.get(byIso.get(p.iso))?.name) || p.name, pct: p.pct, value: p.value }));
    return { source: 'UN Comtrade', year: d.year, exports: d.exports, imports: d.imports, exp: map(d.expPartners), imp: map(d.impPartners), status: 'ok' };
  }

  async function load() {
    if (state.loaded || loading) return loading;
    loading = (async () => {
      try {
        const data = await api('/api/economy');
        api('/api/trade/commodities').then((list) => { state.commodityList = list; state.commodities = Object.fromEntries(list); }).catch(() => {});
        for (const c of Object.values(data)) { countries.set(c.code, c); if (c.iso && !byIso.has(c.iso)) byIso.set(c.iso, c.code); }
        state.year = Object.values(data).find((c) => c.partnerYear)?.partnerYear ?? null;
        const gold = C.Color.fromCssColorString(TRADE_COLORS.marker);
        for (const c of countries.values()) {
          if (!c.expPartners.length && !c.impPartners.length) continue;
          const pos = C.Cartesian3.fromDegrees(c.lon, c.lat, 0);
          const size = 5 + 3 * Math.log10(1 + (c.exports ?? 0) / 1e9);
          const pt = points.add({
            position: pos, pixelSize: Math.min(18, size), color: gold.withAlpha(0.85), outlineColor: C.Color.BLACK.withAlpha(0.8), outlineWidth: 1.5,
            scaleByDistance: new C.NearFarScalar(1e6, 1.2, 2e7, 0.7), id: { layer: 'trade', id: c.code },
          });
          // Namen der großen Exporteure schon aus der Ferne, die übrigen erst beim Heranzoomen
          const lb = labels.add({
            position: pos, text: c.name, font: '11px "Cascadia Mono", Consolas, monospace', fillColor: gold,
            outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new C.Cartesian2(10, -6), horizontalOrigin: C.HorizontalOrigin.LEFT,
            distanceDisplayCondition: new C.DistanceDisplayCondition(0, (c.exports ?? 0) > 2e11 ? 1.6e7 : 4.5e6), id: { layer: 'trade', id: c.code },
          });
          pt.want = lb.want = state.on;
          marks.set(c.code, { pt, lb, pos });
        }
        state.loaded = true;
        state.error = null;
        if (state.network) drawNetwork();
        if (state.selected) drawSelection(state.selected);
      } catch (err) {
        state.error = err.message;
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  /** Länder, für die `code` einer der fünf größten Abnehmer oder Lieferanten ist. */
  function dependents(code) {
    const out = [];
    for (const c of countries.values()) {
      if (c.code === code) continue;
      const ex = c.expPartners.find((p) => p.code === code);
      const im = c.impPartners.find((p) => p.code === code);
      if (ex || im) out.push({ code: c.code, iso: c.iso, name: c.name, exp: ex?.pct ?? null, imp: im?.pct ?? null });
    }
    return out.sort((a, b) => Math.max(b.exp ?? 0, b.imp ?? 0) - Math.max(a.exp ?? 0, a.imp ?? 0));
  }

  function drawSelection(code) {
    selLines.removeAll();
    selLabels.removeAll();
    const c = countries.get(code);
    if (!c || !state.on) return;
    loadTrade(c);
    const pt = partnersOf(c);
    const at = new Map(); // Partner → { exp, imp }
    const line = (from, to, color, pct, scale, arrow) => {
      selLines.add({
        positions: arc(from, to, scale),
        width: arrow ? Math.min(16, 6 + pct * 0.45) : 1.5,
        material: arrow
          ? C.Material.fromType('PolylineArrow', { color: C.Color.fromCssColorString(color).withAlpha(0.9) })
          : C.Material.fromType('PolylineDash', { color: C.Color.fromCssColorString(color).withAlpha(0.55), dashLength: 10 }),
      });
    };
    for (const p of pt.exp.slice(0, 8)) {
      const q = p.code && countries.get(p.code);
      if (!q) continue;
      line(c, q, TRADE_COLORS.export, p.pct, 1, true);
      at.set(q.code, { ...(at.get(q.code) ?? {}), exp: p.pct });
    }
    for (const p of pt.imp.slice(0, 8)) {
      const q = p.code && countries.get(p.code);
      if (!q) continue;
      line(q, c, TRADE_COLORS.import, p.pct, 0.65, true);
      at.set(q.code, { ...(at.get(q.code) ?? {}), imp: p.pct });
    }
    if (state.deps) {
      for (const d of dependents(code)) {
        if (at.has(d.code)) continue;
        line(countries.get(d.code), c, TRADE_COLORS.depends, 0, 0.45, false);
      }
    }
    for (const [pc, v] of at) {
      const q = countries.get(pc);
      const parts = [v.exp != null ? tr(`Export ${fmtPct(v.exp)}`, `Exports ${fmtPct(v.exp)}`) : null, v.imp != null ? tr(`Import ${fmtPct(v.imp)}`, `Imports ${fmtPct(v.imp)}`) : null].filter(Boolean);
      selLabels.add({
        position: C.Cartesian3.fromDegrees(q.lon, q.lat, 0), text: `${q.name}\n${parts.join(' · ')}`,
        font: 'bold 12px "Cascadia Mono", Consolas, monospace', fillColor: C.Color.WHITE, outlineColor: C.Color.BLACK, outlineWidth: 3,
        style: C.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new C.Cartesian2(10, 10), horizontalOrigin: C.HorizontalOrigin.LEFT,
        verticalOrigin: C.VerticalOrigin.TOP,
      });
    }
    for (let i = 0; i < selLabels.length; i++) selLabels.get(i).want = true;
  }

  function drawNetwork() {
    netLines.removeAll();
    if (!state.network || !state.on) return;
    for (const c of countries.values()) {
      const p = c.expPartners[0];
      const q = p?.code && countries.get(p.code);
      if (!q) continue;
      const color = C.Color.fromCssColorString(HUB_COLORS[q.code] ?? '#8c99a6');
      netLines.add({
        positions: arc(c, q, 0.8), width: Math.min(4, 1 + p.pct / 15),
        material: C.Material.fromType('Color', { color: color.withAlpha(HUB_COLORS[q.code] ? 0.6 : 0.35) }),
      });
    }
  }

  function applyVisibility() {
    for (const m of marks.values()) m.pt.want = m.lb.want = state.on;
    selLines.show = netLines.show = state.on;
    for (let i = 0; i < selLabels.length; i++) selLabels.get(i).want = state.on;
  }

  /** Wie oft ein Land in den Top-5-Listen der anderen vorkommt – die Drehkreuze des Welthandels. */
  function hubs() {
    const n = new Map();
    for (const c of countries.values()) {
      for (const [list, key] of [[c.expPartners, 'buyer'], [c.impPartners, 'supplier']]) {
        list.forEach((p, i) => {
          if (!p.code) return;
          const h = n.get(p.code) ?? { code: p.code, iso: countries.get(p.code)?.iso ?? null, name: countries.get(p.code)?.name ?? p.name, buyer: 0, supplier: 0, first: 0 };
          h[key]++;
          if (i === 0 && key === 'buyer') h.first++;
          n.set(p.code, h);
        });
      }
    }
    return [...n.values()].sort((a, b) => b.buyer + b.supplier - (a.buyer + a.supplier)).slice(0, 15);
  }

  const posOf = (code) => marks.get(code)?.pos ?? (countries.has(code) ? C.Cartesian3.fromDegrees(countries.get(code).lon, countries.get(code).lat, 0) : null);

  return {
    key: 'trade',
    cull: [points, labels, selLabels],
    start() {},
    stop() {},
    tick() {},
    get state() { return state; },
    setVisible(on) {
      state.on = on;
      if (on) load();
      applyVisibility();
      if (on) { drawNetwork(); if (state.selected) drawSelection(state.selected); }
    },
    setNetwork(on) { state.network = on; drawNetwork(); },
    setDeps(on) { state.deps = on; if (state.selected) drawSelection(state.selected); },
    /** Quelle der Partner: 'comtrade' (aktuell, Standard) oder 'factbook'. */
    setSource(src) { state.source = src; if (state.selected) drawSelection(state.selected); },
    /** Warengruppe für UN Comtrade (HS-Code oder 'TOTAL'). */
    setCommodity(cmd) {
      state.cmd = String(cmd || 'TOTAL');
      if (state.cmd !== 'TOTAL') state.source = 'comtrade';
      if (state.selected) drawSelection(state.selected);
    },
    /** Partner eines Landes für eine Warengruppe direkt abrufen (Militär-Panel: Waffenhandel). */
    fetchTrade,
    /** Länderdaten laden, ohne die Ebene einzuschalten. */
    ensure: () => load(),
    codeOf: (iso) => byIso.get(iso) ?? null,
    get count() { return state.on ? marks.size : 0; },
    selected(id) { state.selected = id; drawSelection(id); },
    deselect() { state.selected = null; selLines.removeAll(); selLabels.removeAll(); },
    position: posOf,
    country: (code) => countries.get(code) ?? null,
    /** Alles für die Wirtschafts-Übersicht. */
    summary() {
      const sel = state.selected ? countries.get(state.selected) : null;
      return {
        on: state.on, loaded: state.loaded, error: state.error, year: state.year, network: state.network, deps: state.deps, source: state.source,
        cmd: state.cmd, commodities: state.commodities, commodityList: state.commodityList ?? null,
        countries: [...countries.values()].filter((c) => marks.has(c.code)).map((c) => ({ code: c.code, name: c.name })).sort((a, b) => a.name.localeCompare(b.name, LOCALE)),
        selected: sel ? { ...sel, dependents: dependents(sel.code), trade: partnersOf(sel) } : null,
        hubs: state.loaded ? hubs() : [],
      };
    },
    info(id) {
      const c = countries.get(id);
      if (!c) return null;
      const list = (ps) => ps.slice(0, 6).map((p) => `${p.name} ${fmtPct(p.pct)}`).join(', ') || '–';
      const [agr, ind, srv] = c.sectors ?? [];
      const pt = partnersOf(c);
      const goodsName = state.cmd !== 'TOTAL' ? state.commodities?.[state.cmd] ?? `HS ${state.cmd}` : null;
      const tradeYear = pt.status === 'ok' ? pt.year : goodsName ? null : c.tradeYear;
      return {
        kind: tr('WIRTSCHAFT', 'ECONOMY'),
        title: c.name,
        subtitle: `${goodsName ? `${goodsName}: ` : ''}${tr('Exporte', 'Exports')} ${fmtUsd(pt.exports)} · ${tr('Importe', 'Imports')} ${fmtUsd(pt.imports)}${tradeYear ? ` (${tradeYear}${pt.status === 'ok' && !goodsName ? tr(', nur Waren', ', goods only') : ''})` : ''}`,
        rows: [
          [tr('BIP', 'GDP'), `${fmtUsd(c.gdp)}${c.gdpYear ? ` (${c.gdpYear})` : ''}`],
          [tr('BIP pro Kopf', 'GDP per capita'), c.gdpPc != null ? tr(`${c.gdpPc.toLocaleString(LOCALE)} US-$ (KKP)`, `US$${c.gdpPc.toLocaleString(LOCALE)} (PPP)`) : '–'],
          [tr('Wachstum', 'Growth'), fmtPct(c.growth)],
          ['Inflation', fmtPct(c.inflation)],
          [tr('Arbeitslosigkeit', 'Unemployment'), fmtPct(c.unemployment)],
          [tr('Leistungsbilanz', 'Current account'), fmtUsd(c.current)],
          ...(agr != null || ind != null ? [[tr('Landwirtschaft · Industrie · Dienste', 'Agriculture · industry · services'), `${fmtPct(agr)} · ${fmtPct(ind)} · ${fmtPct(srv)}`]] : []),
          [tr('Abnehmer (Export)', 'Buyers (exports)'), list(pt.exp)],
          [tr('Lieferanten (Import)', 'Suppliers (imports)'), list(pt.imp)],
          [tr('Handelsdaten', 'Trade data'), `${pt.source}${pt.year ? ` ${pt.year}` : ''}${pt.status === 'loading' ? tr(' (UN Comtrade wird geladen …)', ' (loading UN Comtrade …)') : pt.status === 'fallback' ? ` (UN Comtrade: ${pt.reason})` : ''}`],
          [tr('Exportgüter', 'Export goods'), c.expGoods.join(', ') || '–'],
          [tr('Importgüter', 'Import goods'), c.impGoods.join(', ') || '–'],
        ],
        note: pt.status === 'ok'
          ? tr(`Handelspartner: UN Comtrade ${pt.year}, Warenhandel in US-Dollar. Kennzahlen und Güter: CIA World Factbook, letzte Ausgabe (eingestellt im Februar 2026).`,
            `Trading partners: UN Comtrade ${pt.year}, trade in goods in US dollars. Indicators and goods: CIA World Factbook, last edition (discontinued in February 2026).`)
          : tr(`CIA World Factbook, letzte Ausgabe (eingestellt im Februar 2026). Handelspartner: Anteil am gesamten Export bzw. Import${c.partnerYear ? ` ${c.partnerYear}` : ''}, jeweils die fünf größten.`,
            `CIA World Factbook, last edition (discontinued in February 2026). Trading partners: share of total exports or imports${c.partnerYear ? ` ${c.partnerYear}` : ''}, the five largest each.`),
        position: posOf(id),
      };
    },
    *objects() {},
    search(q) {
      if (!state.loaded) return [];
      const u = q.trim().toLowerCase();
      if (u.length < 3) return [];
      const out = [];
      for (const c of countries.values()) {
        if (!marks.has(c.code)) continue;
        if (c.name.toLowerCase().startsWith(u) || c.nameEn.toLowerCase().startsWith(u)) {
          out.push({ layer: 'trade', id: c.code, label: c.name, sub: tr('Wirtschaft und Handel', 'Economy and trade') });
          if (out.length >= 3) break;
        }
      }
      return out;
    },
  };
}
