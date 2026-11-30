// Amtliche Warnungen für Deutschland, ohne Schlüssel:
// - Deutscher Wetterdienst: Unwetterwarnungen als Flächen aus dem Geoserver (WFS). Die Ebene
//   „Gemeinden vereinigt“ fasst die Gemeinden je Warnung zu wenigen Flächen zusammen (etwa 0,7 MB
//   statt 30 MB). Ortsnamen enthält sie nicht; die Kreisebene ist ein eigenes Produkt mit anderen
//   Kennungen und lässt sich nicht zuordnen.
// - NINA (Bundesamt für Bevölkerungsschutz): Meldungen aus MoWaS, KATWARN, BIWAPP, dem
//   Hochwasserportal (LHP) und der Polizei. Die Liste liefert nur Kennungen; Text und Fläche
//   holt der Server je Meldung einzeln und behält sie, bis sich die Fassung ändert.
import { cached, fetchWithTimeout, mark } from './sources.js';
import { L } from '../i18n-core.js';

const r3 = (v) => Math.round(v * 1000) / 1000;

function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');
}
// <br/> wird Zeilenumbruch, übrige Auszeichnung fällt weg.
const plain = (html) => decodeEntities(String(html ?? '').replace(/<br\s*\/?>/gi, '\n'))
  .replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();

// GeoJSON-Geometrie → Liste von Polygonen, jedes eine Liste von Ringen [[lon, lat], …].
// Auf drei Stellen gerundet (etwa 100 m) und doppelte Punkte entfernt: halbiert die Datenmenge.
function polygons(geo) {
  if (!geo) return [];
  const polys = geo.type === 'Polygon' ? [geo.coordinates]
    : geo.type === 'MultiPolygon' ? geo.coordinates
      : geo.type === 'GeometryCollection' ? geo.geometries.flatMap((g) => polygons(g)) : [];
  if (geo.type === 'GeometryCollection') return polys;
  return polys.map((poly) => poly.map((ring) => {
    const out = [];
    for (const [lon, lat] of ring) {
      const p = [r3(lon), r3(lat)];
      const last = out.at(-1);
      if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
    }
    return out;
  }).filter((ring) => ring.length >= 4)).filter((poly) => poly.length);
}

// ───────────────────────── Deutscher Wetterdienst ─────────────────────────

const DWD_WFS = 'https://maps.dwd.de/geoserver/dwd/ows?service=WFS&version=2.0.0&request=GetFeature&outputFormat=application/json';
const DWD_LEVEL = { Minor: 1, Moderate: 2, Severe: 3, Extreme: 4 };
const DWD_LEVEL_TEXT = {
  1: L('Wetterwarnung', 'Weather warning'), 2: L('Markante Wetterwarnung', 'Significant weather warning'),
  3: L('Unwetterwarnung', 'Severe weather warning'), 4: L('Extreme Unwetterwarnung', 'Extreme weather warning'),
};
// [Ebene im Geoserver, feste Kennung (für Vergleiche), Anzeigename]
const DWD_KINDS = [['Warnungen_Gemeinden_vereinigt', 'land', 'Land'], ['Warnungen_Kueste', 'coast', L('Küste', 'Coast')], ['Warnungen_Binnenseen', 'lake', L('Binnensee', 'Inland lake')]];

const rgb = (s) => {
  const m = String(s ?? '').trim().split(/\s+/).map(Number);
  return m.length === 3 && m.every((v) => Number.isFinite(v) && v >= 0 && v <= 255)
    ? `#${m.map((v) => v.toString(16).padStart(2, '0')).join('')}` : null;
};

export function dwdWarnings() {
  return cached('dwd:warnings', 5 * 60_000, async () => {
    try {
      const kinds = await Promise.allSettled(DWD_KINDS.map(([t]) => fetchWithTimeout(`${DWD_WFS}&typeName=dwd:${t}`, { timeout: 45000 })));
      if (kinds[0].status === 'rejected') throw kinds[0].reason;
      const byId = new Map();
      kinds.forEach((r, k) => {
        if (r.status !== 'fulfilled') return;
        for (const f of r.value.features ?? []) {
          const p = f.properties ?? {};
          const polys = polygons(f.geometry);
          if (!p.IDENTIFIER || !polys.length) continue;
          const had = byId.get(p.IDENTIFIER);
          if (had) { had.polys.push(...polys); continue; }
          const level = DWD_LEVEL[p.SEVERITY] ?? 1;
          byId.set(p.IDENTIFIER, {
            id: p.IDENTIFIER, area: DWD_KINDS[k][1], kind: DWD_KINDS[k][2],
            event: String(p.EVENT ?? '').trim(), group: p.EC_GROUP ?? '', headline: p.HEADLINE ?? '',
            text: plain(p.DESCRIPTION), instruction: plain(p.INSTRUCTION),
            level, levelText: DWD_LEVEL_TEXT[level], color: rgb(p.EC_AREA_COLOR),
            onset: Date.parse(p.ONSET) || null, expires: Date.parse(p.EXPIRES) || null, sent: Date.parse(p.SENT) || null,
            value: p.PARAMETERVALUE ?? null,
            polys,
          });
        }
      });
      // Abgelaufene Warnungen hält der Geoserver manchmal noch einige Minuten vor.
      const now = Date.now();
      const list = [...byId.values()].filter((w) => !w.expires || w.expires > now)
        .sort((a, b) => b.level - a.level || (a.onset ?? 0) - (b.onset ?? 0));
      mark('dwd', true, L(`${list.length} Warnungen`, `${list.length} warnings`));
      return list;
    } catch (err) {
      mark('dwd', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── NINA (Bevölkerungsschutz) ─────────────────────────

const NINA = 'https://warnung.bund.de/api31';
const NINA_SOURCES = { mowas: 'MoWaS', katwarn: 'KATWARN', biwapp: 'BIWAPP', lhp: L('Hochwasserportal', 'Flood portal'), police: L('Polizei', 'Police') };
const NINA_LEVEL = { Minor: 1, Moderate: 2, Severe: 3, Extreme: 4 };
const NINA_COLORS = { 1: '#fb8c00', 2: '#f4511e', 3: '#e53935', 4: '#8e24aa' };
const NINA_MAX = 80; // mehr Meldungen auf einmal gibt es praktisch nie; schützt die Quelle
// „Roding,Michelsneukirchen,…“ ohne Leerzeichen ließe sich in der Infoleiste nicht umbrechen.
// Zahlen wie „1,5 km“ bleiben unberührt.
const commaSpace = (s) => String(s ?? '').replace(/,(?=[^\s\d])/g, ', ').trim();

// Text und Fläche einer Meldung. Je Fassung (version) nur einmal laden.
function ninaDetail(id, version) {
  return cached(`nina:detail:${id}:${version}`, 6 * 60 * 60_000, async () => {
    const enc = encodeURIComponent(id);
    const [detail, geo] = await Promise.all([
      fetchWithTimeout(`${NINA}/warnings/${enc}.json`, { timeout: 20000 }),
      fetchWithTimeout(`${NINA}/warnings/${enc}.geojson`, { timeout: 20000 }).catch(() => null),
    ]);
    const info = detail.info?.find((i) => i.language === 'de') ?? detail.info?.[0] ?? {};
    const param = (name) => info.parameter?.find((p) => p.valueName === name)?.value ?? null;
    const polys = (geo?.features ?? []).flatMap((f) => polygons(f.geometry));
    return {
      event: info.event ?? '', headline: info.headline ?? '', text: plain(info.description).slice(0, 2500),
      instruction: plain(info.instruction).slice(0, 1500), web: /^https?:\/\//.test(info.web ?? '') ? info.web : null,
      sender: param('sender_langname') || plain(info.senderName) || null,
      expires: Date.parse(info.expires) || null,
      areas: (info.area ?? []).map((a) => commaSpace(a.areaDesc)).filter(Boolean),
      polys,
    };
  });
}

export function ninaWarnings() {
  return cached('nina', 3 * 60_000, async () => {
    const keys = Object.keys(NINA_SOURCES);
    const lists = await Promise.allSettled(keys.map((s) => fetchWithTimeout(`${NINA}/${s}/mapData.json`, { timeout: 20000 })));
    if (lists.every((r) => r.status === 'rejected')) {
      mark('nina', false, lists[0].reason?.message);
      throw lists[0].reason;
    }
    const items = [];
    lists.forEach((r, k) => {
      if (r.status !== 'fulfilled' || !Array.isArray(r.value)) return;
      for (const it of r.value) if (it?.id) items.push({ ...it, src: keys[k] });
    });
    const out = [];
    // Nacheinander in kleinen Gruppen, damit die Quelle nicht Dutzende Abrufe auf einmal bekommt.
    const pick = items.slice(0, NINA_MAX);
    for (let i = 0; i < pick.length; i += 6) {
      const part = await Promise.allSettled(pick.slice(i, i + 6).map((it) => ninaDetail(it.id, it.version ?? 0)));
      part.forEach((d, k) => {
        const it = pick[i + k];
        if (d.status !== 'fulfilled') return;
        const det = d.value.data;
        if (!det.polys.length) return;
        const level = NINA_LEVEL[it.severity] ?? 1;
        out.push({
          ...det,
          id: it.id, src: it.src, srcName: NINA_SOURCES[it.src], level, severity: it.severity ?? '',
          color: NINA_COLORS[level], title: L(commaSpace(it.i18nTitle?.de ?? det.headline), it.i18nTitle?.en ? commaSpace(it.i18nTitle.en) : null), start: Date.parse(it.startDate) || null,
          expires: Date.parse(it.expiresDate) || det.expires, update: it.type === 'Update',
        });
      });
    }
    const now = Date.now();
    const live = out.filter((w) => !w.expires || w.expires > now)
      .sort((a, b) => b.level - a.level || (b.start ?? 0) - (a.start ?? 0));
    mark('nina', true, L(`${live.length} Meldungen`, `${live.length} alerts`));
    return live;
  }, { swr: true });
}
