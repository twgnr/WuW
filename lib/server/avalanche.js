// Lawinenwarnungen der europäischen Lawinenwarndienste (EAWS), ohne Schlüssel:
// - Gefahrenstufen und Lawinenprobleme aller teilnehmenden Dienste als Gesamtübersicht je Tag
//   (static.avalanche.report/eaws_bulletins, gesammelt vom Projekt ALBINA/avalanche.report).
//   Je Kleinregion die höchste Stufe, getrennt oberhalb/unterhalb der Höhengrenze und Vor-/Nachmittag.
// - Die Berichte selbst (CAAML v6 als JSON) je Warndienst – erst, wenn eine Region angeklickt wird.
//   Die Schweiz allein sind fast 5 MB; die Übersicht kommt mit gut 100 KB aus.
// - Grenzen der Kleinregionen: EAWS Regions (regions.avalanches.org), vereinfacht auf der Platte.
// Die Berichte erscheinen meist um 17 Uhr für den Folgetag; außerhalb der Saison fehlen sie.
import { cached, fetchWithTimeout, mark } from './sources.js';
import { diskJson } from './military.js';
import { L } from '../i18n-core.js';

const STATIC = 'https://static.avalanche.report/eaws_bulletins';
const REGIONS = 'https://regions.avalanches.org';
const r3 = (v) => Math.round(v * 1000) / 1000;

const LEVEL = { low: 1, moderate: 2, considerable: 3, high: 4, very_high: 5, no_snow: 0, no_rating: -1 };

// Kalendertag in den Alpen (Europe/Vienna) als JJJJ-MM-TT, dazu die Stunde
function alpineDay(offsetDays = 0) {
  const t = Date.now() + offsetDays * 86400_000;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(t).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

// Douglas-Peucker auf Länge/Breite (Länge mit cos(Breite) gestaucht).
function simplify(pts, tol) {
  if (pts.length <= 4) return pts;
  const k = Math.cos((pts[0][1] * Math.PI) / 180);
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a][0] * k, ay = pts[a][1], bx = pts[b][0] * k, by = pts[b][1];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let best = -1, dmax = tol * tol;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] * k - ax, py = pts[i][1] - ay;
      const t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
      const ex = px - t * dx, ey = py - t * dy, d = ex * ex + ey * ey;
      if (d > dmax) { dmax = d; best = i; }
    }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// Fläche eines Rings in Grad² (nur zum Aussortieren winziger Splitter)
function ringArea(ring) {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return Math.abs(s / 2);
}

function cleanRing(ring, tol) {
  const s = simplify(ring.map(([x, y]) => [Number(x), Number(y)]), tol);
  const out = [];
  for (const [x, y] of s) {
    const p = [r3(x), r3(y)];
    const last = out.at(-1);
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  return out.length >= 4 ? out : null;
}

// ───────────────────────── Regionen ─────────────────────────

/** Kleinregionen: [{ id, name, polys: [[ring, …loch], …] }] – nur die heute gültigen Grenzen. */
export function avalancheRegions(cacheDir) {
  return cached('avalanche:regions', 24 * 3600_000, () => diskJson(cacheDir, 'eaws-regions.json', 30 * 86400_000, async () => {
    try {
      const [geo, de, en] = await Promise.all([
        fetchWithTimeout(`${REGIONS}/micro-regions.geojson`, { timeout: 120000 }),
        fetchWithTimeout(`${REGIONS}/micro-regions_names/de.json`, { timeout: 30000 }).catch(() => ({})),
        fetchWithTimeout(`${REGIONS}/micro-regions_names/en.json`, { timeout: 30000 }).catch(() => ({})),
      ]);
      const today = alpineDay().day;
      const by = new Map();
      for (const f of geo.features ?? []) {
        const p = f.properties ?? {};
        if (!p.id || (p.end_date && p.end_date <= today) || (p.start_date && p.start_date > today)) continue;
        const g = f.geometry;
        const polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
        const out = [];
        for (const poly of polys) {
          const [outer, ...holes] = poly;
          if (!outer || ringArea(outer) < 2e-6) continue; // Splitter unter etwa 2 ha
          const o = cleanRing(outer, 0.0025);
          if (!o) continue;
          out.push([o, ...holes.filter((h) => ringArea(h) >= 1e-5).map((h) => cleanRing(h, 0.0025)).filter(Boolean)]);
        }
        if (!out.length) continue;
        // Gibt es eine Region doppelt (neue und alte Grenze ohne Enddatum), gilt die jüngere
        const had = by.get(p.id);
        if (had && (had.start ?? '') > (p.start_date ?? '')) continue;
        by.set(p.id, { id: p.id, name: L(de[p.id] ?? en[p.id] ?? p.id, en[p.id] ?? de[p.id] ?? p.id), start: p.start_date ?? null, polys: out });
      }
      if (!by.size) throw new Error(L('keine Regionen', 'no regions'));
      mark('eaws-regions', true, L(`${by.size} Kleinregionen`, `${by.size} micro-regions`));
      return [...by.values()].map(({ start, ...r }) => r);
    } catch (err) {
      mark('eaws-regions', false, err.message);
      throw err;
    }
  }));
}

// ───────────────────────── Gefahrenstufen (Übersicht) ─────────────────────────

async function dayFiles(day) {
  try {
    const [ratings, problems] = await Promise.all([
      fetchWithTimeout(`${STATIC}/${day}/${day}.ratings.json`, { timeout: 30000 }),
      fetchWithTimeout(`${STATIC}/${day}/${day}.problems.json`, { timeout: 30000 }).catch(() => null),
    ]);
    return { day, ratings: ratings?.maxDangerRatings ?? {}, problems: problems?.avalancheProblems ?? {} };
  } catch (err) {
    if (/HTTP 404/.test(err.message)) return { day, ratings: {}, problems: {} }; // für diesen Tag (noch) nichts
    throw err;
  }
}

/**
 * Stufen je Kleinregion: { day, days, regions: [[id, max, oben, unten, vormittag, nachmittag, tag, probleme[]], …] }
 * Stufe 1–5, 0 = kein Schnee, -1 = keine Einstufung. Nach 17 Uhr gilt für Regionen, deren Dienst
 * schon den Folgetag veröffentlicht hat, dieser; sonst der laufende Tag.
 */
export function avalanche() {
  return cached('avalanche', 30 * 60_000, async () => {
    try {
      const now = alpineDay();
      const days = [now.day];
      if (now.hour >= 17) days.push(alpineDay(1).day);
      const files = await Promise.all(days.map(dayFiles));
      const by = new Map();
      for (const f of files) { // spätere Tage überschreiben frühere
        for (const [key, v] of Object.entries(f.ratings)) {
          if (key.includes(':')) continue;
          const val = (k) => (Number.isFinite(f.ratings[`${key}:${k}`]) ? f.ratings[`${key}:${k}`] : null);
          const am = val('am'), pm = val('pm');
          by.set(key, [key, v, val('high'), val('low'), am, pm, f.day, f.problems[key] ?? []]);
        }
      }
      const regions = [...by.values()];
      const rated = regions.filter((r) => r[1] >= 1).length;
      const top = regions.reduce((m, r) => Math.max(m, r[1]), 0);
      mark('eaws', true, rated ? L(`${rated} Regionen eingestuft, höchste Stufe ${top}`, `${rated} regions rated, highest level ${top}`) : L('keine Lawinenberichte (außerhalb der Saison?)', 'no avalanche bulletins (out of season?)'));
      return { day: files.at(-1).day, days, regions };
    } catch (err) {
      mark('eaws', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── Bericht einer Region (CAAML) ─────────────────────────

// Welche Warndienste haben für den Tag einen Bericht? (Verzeichnisliste des Servers)
function providers(day) {
  return cached(`avalanche:providers:${day}`, 30 * 60_000, async () => {
    const html = await fetchWithTimeout(`${STATIC}/${day}/`, { as: 'text', timeout: 30000 });
    const files = new Set([...html.matchAll(/href="\.\/([^"]+\.json)"/g)].map((m) => m[1]));
    const list = [];
    for (const f of files) {
      const m = f.match(new RegExp(`^${day}-([A-Za-z0-9-]+)\\.json$`));
      if (m) list.push({ id: m[1], de: files.has(`${day}-${m[1]}.de.json`) });
    }
    return list;
  });
}

const plainText = (s, max) => {
  const t = String(s ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()} …` : t;
};
const bound = (e) => ({ lo: e?.lowerBound ?? null, hi: e?.upperBound ?? null });

function parseProvider(j) {
  const out = new Map();
  for (const b of j?.bulletins ?? []) {
    const detail = {
      provider: { name: b.source?.provider?.name ?? b.source?.person?.name ?? null, website: /^https:\/\//.test(b.source?.provider?.website ?? '') ? b.source.provider.website : null },
      published: Date.parse(b.publicationTime) || null,
      from: Date.parse(b.validTime?.startTime) || null, to: Date.parse(b.validTime?.endTime) || null,
      unscheduled: Boolean(b.unscheduled), lang: b.lang ?? null,
      ratings: (b.dangerRatings ?? []).map((d) => ({ v: LEVEL[d.mainValue] ?? null, ...bound(d.elevation), period: d.validTimePeriod ?? 'all_day' })),
      problems: (b.avalancheProblems ?? []).map((p) => ({
        type: p.problemType, aspects: p.aspects ?? [], ...bound(p.elevation), size: p.avalancheSize ?? null,
        period: p.validTimePeriod ?? 'all_day', v: LEVEL[p.dangerRatingValue] ?? null,
      })),
      highlights: plainText(b.avalancheActivity?.highlights, 400),
      activity: plainText(b.avalancheActivity?.comment, 900),
      snowpack: plainText(b.snowpackStructure?.comment, 600),
      tendency: b.tendency?.[0]?.tendencyType ?? null,
    };
    for (const r of b.regions ?? []) if (r.regionID) out.set(r.regionID, { ...detail, name: r.name ?? null });
  }
  return out;
}

function providerBulletins(day, p) {
  return cached(`avalanche:caaml:${day}:${p.id}`, 30 * 60_000, async () => {
    const j = await fetchWithTimeout(`${STATIC}/${day}/${day}-${p.id}${p.de ? '.de' : ''}.json`, { timeout: 60000 });
    return parseProvider(j);
  });
}

/** Bericht einer Kleinregion für den Tag aus der Übersicht. */
export async function avalancheBulletin(region) {
  const id = String(region ?? '');
  if (!/^[A-Za-z]{2}[A-Za-z0-9-]{0,40}$/.test(id)) throw Object.assign(new Error(L('ungültige Region', 'invalid region')), { status: 400 });
  const over = (await avalanche()).data;
  const row = over.regions.find((r) => r[0] === id);
  const day = row?.[6] ?? over.day;
  const list = (await providers(day)).data;
  // Längster passender Präfix zuerst (IT-32-BZ vor IT-32), danach die übrigen desselben Landes
  const cc = id.slice(0, 2);
  const cand = list.filter((p) => id === p.id || id.startsWith(`${p.id}-`) || (p.id.length === 2 && id.startsWith(p.id)))
    .sort((a, b) => b.id.length - a.id.length);
  for (const p of list) if (!cand.includes(p) && p.id.startsWith(cc)) cand.push(p);
  // Die Euregio (Tirol, Südtirol, Trentino) gibt einen gemeinsamen Bericht heraus
  for (const p of list) if (!cand.includes(p) && p.id === 'AT-07' && /^IT-32/.test(id)) cand.push(p);
  for (const p of cand.slice(0, 4)) {
    try {
      const d = (await providerBulletins(day, p)).data.get(id);
      if (d) return { data: { region: id, day, ...d }, age: 0 };
    } catch { /* nächster Kandidat */ }
  }
  return { data: { region: id, day, missing: true }, age: 0 };
}
