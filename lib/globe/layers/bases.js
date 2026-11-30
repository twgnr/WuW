// Militärstützpunkte nach Wikidata: Militärbasen, Luftwaffen- und Marinestützpunkte, die nicht als
// aufgelöst gekennzeichnet sind. Erst beim Heranzoomen sichtbar, sonst wäre die Weltkarte übersät.
import { C, api } from '../util.js';
import { countryName } from '../icao.js';
import { named } from '../icons.js';
import { tr } from '../../i18n.js';

export const BASE_KINDS = [
  { name: tr('Militärbasis', 'Military base'), color: '#c0eb75' },
  { name: tr('Luftwaffenstützpunkt', 'Air base'), color: '#74c0fc' },
  { name: tr('Marinestützpunkt', 'Naval base'), color: '#4dd4c6' },
];

const icons = new Map();
function baseIcon(kind) {
  if (icons.has(kind)) return icons.get(kind);
  const c = document.createElement('canvas');
  c.width = c.height = 20;
  const g = c.getContext('2d');
  g.translate(10, 10);
  g.beginPath();
  if (kind === 1) { g.moveTo(0, -8); g.lineTo(8, 7); g.lineTo(-8, 7); g.closePath(); } // Dreieck
  else if (kind === 2) { g.moveTo(0, -8); g.lineTo(8, 0); g.lineTo(0, 8); g.lineTo(-8, 0); g.closePath(); } // Raute
  else g.rect(-6.5, -6.5, 13, 13); // Quadrat
  g.fillStyle = BASE_KINDS[kind].color; g.fill();
  g.lineWidth = 1.5; g.strokeStyle = 'rgba(0,0,0,0.85)'; g.stroke();
  icons.set(kind, named(c, `base:${kind}`));
  return c;
}

export function createBases(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  let rows = [];
  const state = { on: false, error: null, loaded: false, loading: false };

  async function load() {
    if (state.loaded || state.loading) return;
    state.loading = true;
    try {
      rows = await api('/api/bases');
      rows.forEach(([id, , kind, lat, lon], i) => {
        const b = bbs.add({
          position: C.Cartesian3.fromDegrees(lon, lat, 0), image: baseIcon(kind),
          scaleByDistance: new C.NearFarScalar(5e4, 1.1, 5e6, 0.55),
          distanceDisplayCondition: new C.DistanceDisplayCondition(0, 4.5e6), id: { layer: 'bases', id: String(i) },
        });
        b.want = state.on;
      });
      state.loaded = true;
      state.error = null;
    } catch (err) {
      state.error = err.message;
    } finally {
      state.loading = false;
    }
  }

  const row = (id) => rows[+id] ?? null;
  const pos = (r) => C.Cartesian3.fromDegrees(r[4], r[3], 0);

  return {
    key: 'bases',
    cull: [bbs],
    start() {},
    stop() {},
    tick() {},
    get state() { return state; },
    setVisible(on) {
      state.on = on;
      if (on) load();
      for (let i = 0; i < bbs.length; i++) bbs.get(i).want = on;
    },
    get count() { return state.on ? rows.length : 0; },
    /** Stützpunkte je Land und Art (Militär-Panel). */
    summary() {
      const by = new Map();
      for (const r of rows) {
        const c = by.get(r[5] ?? '??') ?? { cc: r[5], n: 0, kinds: [0, 0, 0] };
        c.n++; c.kinds[r[2]]++;
        by.set(r[5] ?? '??', c);
      }
      return {
        on: state.on, loaded: state.loaded, loading: state.loading, error: state.error, total: rows.length,
        kinds: BASE_KINDS.map((k, i) => ({ ...k, n: rows.filter((r) => r[2] === i).length })),
        countries: [...by.values()].sort((a, b) => b.n - a.n).slice(0, 12).map((c) => ({ ...c, name: c.cc ? countryName(c.cc) : tr('unbekannt', 'unknown') })),
      };
    },
    position(id) { const r = row(id); return r ? pos(r) : null; },
    info(id) {
      const r = row(id);
      if (!r) return null;
      const [qid, name, kind, lat, lon, cc] = r;
      return {
        kind: tr('STÜTZPUNKT', 'BASE'),
        title: name,
        subtitle: [BASE_KINDS[kind].name, cc ? countryName(cc) : null].filter(Boolean).join(' · '),
        rows: [['Position', `${lat.toFixed(4)}, ${lon.toFixed(4)}`], ['Wikidata', qid]],
        note: tr('Aus Wikidata (gemeinfrei). Die Liste ist unvollständig und nicht immer aktuell – geheime oder neue Anlagen fehlen, manche aufgegebenen sind noch verzeichnet.',
          'From Wikidata (public domain). The list is incomplete and not always up to date – secret or new sites are missing, some abandoned ones are still listed.'),
        link: `https://www.wikidata.org/wiki/${qid}`,
        position: pos(r),
      };
    },
    *objects() {
      if (!state.on) return;
      for (let i = 0; i < bbs.length; i++) {
        const b = bbs.get(i);
        if (b.show) yield { layer: 'bases', id: String(i), label: rows[i][1], sub: BASE_KINDS[rows[i][2]].name, cls: 'event', position: b.position };
      }
    },
    search(q) {
      if (!state.loaded) return [];
      const u = q.trim().toLowerCase();
      if (u.length < 4) return [];
      const out = [];
      for (let i = 0; i < rows.length && out.length < 5; i++) {
        if (rows[i][1].toLowerCase().includes(u)) out.push({ layer: 'bases', id: String(i), label: rows[i][1], sub: `${tr('Stützpunkt', 'Base')} · ${BASE_KINDS[rows[i][2]].name}` });
      }
      return out;
    },
  };
}
