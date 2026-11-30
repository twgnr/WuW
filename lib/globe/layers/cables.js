// Unterseekabel (TeleGeography) und – falls als Datei vorhanden – Pipelines (Global Energy Monitor).
// Kabel in ihrer Kartenfarbe, Gasleitungen hellblau, Ölleitungen braun-orange.
import { C, api } from '../util.js';
import { tr, EN } from '../../i18n.js';

export const PIPE_COLORS = { gas: '#74c0fc', oil: '#e8590c' };

// TeleGeography nennt Länder englisch – über die Ländercodes ins Deutsche übersetzen (auf Englisch so lassen)
let enToDe = null;
function germanCountry(name) {
  if (EN) return name;
  if (!enToDe) {
    enToDe = new Map();
    try {
      const en = new Intl.DisplayNames(['en'], { type: 'region' }), de = new Intl.DisplayNames(['de'], { type: 'region' });
      for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        const n = en.of(code);
        if (n && n !== code) enToDe.set(n.toLowerCase(), de.of(code));
      }
    } catch { /* ohne Intl: englisch lassen */ }
  }
  const key = name.toLowerCase().replace(/^(.*), (.*)$/, '$2 $1').replace(/\.$/, '');
  return enToDe.get(name.toLowerCase()) ?? enToDe.get(key) ?? name;
}

export function createCables(viewer) {
  const scene = viewer.scene;
  const lines = scene.primitives.add(new C.PolylineCollection());
  const pipeLines = scene.primitives.add(new C.PolylineCollection());
  let cables = [];
  let pipes = [];
  const details = new Map(); // Kabel → Angaben von TeleGeography | { loading }
  const state = { on: false, loaded: false, loading: false, error: null, pipeFiles: 0 };

  const toPos = (l) => l.map(([lon, lat]) => C.Cartesian3.fromDegrees(lon, lat, 0));

  async function load() {
    if (state.loaded || state.loading) return;
    state.loading = true;
    try {
      const [cab, pip] = await Promise.all([api('/api/cables'), api('/api/pipelines').catch(() => ({ files: 0, list: [] }))]);
      cables = cab;
      pipes = pip.list;
      state.pipeFiles = pip.files;
      cables.forEach((c, i) => {
        const color = C.Color.fromCssColorString(c.color || '#8ce99a').withAlpha(0.75);
        for (const l of c.lines) {
          if (l.length < 2) continue;
          lines.add({ positions: toPos(l), width: 1.5, material: C.Material.fromType('Color', { color }), id: { layer: 'cables', id: `c${i}` } });
        }
      });
      pipes.forEach((p, i) => {
        const color = C.Color.fromCssColorString(PIPE_COLORS[p.kind]).withAlpha(/operat|betrieb/.test(p.status ?? 'operating') ? 0.9 : 0.45);
        for (const l of p.lines) {
          if (l.length < 2) continue;
          pipeLines.add({ positions: toPos(l), width: 2.5, material: C.Material.fromType('Color', { color }), id: { layer: 'cables', id: `p${i}` } });
        }
      });
      lines.show = pipeLines.show = state.on;
      state.loaded = true;
      state.error = null;
    } catch (err) {
      state.error = err.message;
    } finally {
      state.loading = false;
    }
  }

  function middle(lists) {
    const l = lists.reduce((a, b) => (b.length > a.length ? b : a), lists[0] ?? []);
    const [lon, lat] = l[Math.floor(l.length / 2)] ?? [0, 0];
    return C.Cartesian3.fromDegrees(lon, lat, 0);
  }

  return {
    key: 'cables',
    start() {},
    stop() {},
    tick() {},
    get state() { return state; },
    setVisible(on) { state.on = on; if (on) load(); lines.show = pipeLines.show = on; },
    get count() { return state.on ? cables.length + pipes.length : 0; },
    summary: () => ({ on: state.on, loaded: state.loaded, loading: state.loading, error: state.error, cables: cables.length, pipes: pipes.length, pipeFiles: state.pipeFiles }),
    position(id) {
      const x = id[0] === 'c' ? cables[+id.slice(1)] : pipes[+id.slice(1)];
      return x ? middle(x.lines) : null;
    },
    info(id) {
      if (id[0] === 'p') {
        const p = pipes[+id.slice(1)];
        if (!p) return null;
        return {
          kind: 'PIPELINE', title: p.name, subtitle: `${tr(`${p.kind === 'oil' ? 'Öl' : 'Gas'}leitung`, `${p.kind === 'oil' ? 'Oil' : 'Gas'} pipeline`)}${p.status ? ` · ${p.status}` : ''}`,
          rows: [[tr('Betreiber', 'Operator'), p.owner ?? '–'], [tr('Länder', 'Countries'), p.countries ?? '–'], [tr('Kapazität', 'Capacity'), p.capacity != null ? String(p.capacity) : '–']],
          note: 'Global Energy Monitor, Global Gas/Oil Infrastructure Tracker (CC BY 4.0).', link: 'https://globalenergymonitor.org/',
          position: middle(p.lines),
        };
      }
      const c = cables[+id.slice(1)];
      if (!c) return null;
      let d = details.get(c.id);
      if (!d) {
        details.set(c.id, { loading: true });
        api(`/api/cables/info?id=${encodeURIComponent(c.id)}`).then((r) => details.set(c.id, r)).catch(() => details.set(c.id, { failed: true }));
        d = details.get(c.id);
      }
      const countries = [...new Set((d.landing_points ?? []).map((p) => p.country).filter(Boolean).map(germanCountry))];
      return {
        kind: tr('SEEKABEL', 'SUBSEA CABLE'), title: c.name,
        subtitle: d.loading ? tr('Angaben werden geladen …', 'loading details …') : [EN ? d.length : d.length?.replace(',', '.'), d.rfs ? tr(`Inbetriebnahme ${d.rfs}`, `in service ${d.rfs}`) : null].filter(Boolean).join(' · '),
        rows: [
          [tr('Betreiber', 'Operators'), d.owners ?? '–'],
          [tr('Anlandungen', 'Landing points'), d.landing_points ? tr(`${d.landing_points.length} in ${countries.length} Ländern`, `${d.landing_points.length} in ${countries.length} countries`) : '–'],
          [tr('Länder', 'Countries'), countries.join(', ') || '–'],
          [tr('Lieferant', 'Supplier'), d.suppliers ?? '–'],
        ],
        note: tr('TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0). Verlauf schematisch – die genaue Lage am Meeresgrund ist nicht öffentlich.',
          'TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0). Route is schematic – the exact position on the seabed is not public.'),
        link: d.url && /^https?:/.test(d.url) ? d.url : `https://www.submarinecablemap.com/submarine-cable/${c.id}`,
        position: middle(c.lines),
      };
    },
    *objects() {},
    search(q) {
      const u = q.trim().toLowerCase();
      if (u.length < 3 || !state.loaded) return [];
      const out = [];
      cables.forEach((c, i) => { if (out.length < 4 && c.name.toLowerCase().includes(u)) out.push({ layer: 'cables', id: `c${i}`, label: c.name, sub: tr('Unterseekabel', 'Submarine cable') }); });
      pipes.forEach((p, i) => { if (out.length < 6 && p.name.toLowerCase().includes(u)) out.push({ layer: 'cables', id: `p${i}`, label: p.name, sub: 'Pipeline' }); });
      return out;
    },
  };
}
