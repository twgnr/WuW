// Tsunami-Meldungen der US-Warnzentren (NTWC Alaska, PTWC Hawaii). Je Zentrum die jüngste Meldung;
// reine Informationen werden nach drei Tagen ausgeblendet, Warnungen bleiben stehen.
import { C, api, fmtAge } from '../util.js';
import { waveIcon } from '../icons.js';
import { tr, LOCALE } from '../../i18n.js';

export const TSUNAMI_COLORS = { warning: '#ff3355', advisory: '#ff922b', watch: '#ffd43b', threat: '#ff3355', information: '#74c0fc', cancellation: '#adb5bd' };
const MAX_INFO_AGE = 3 * 86400_000;

export function createTsunami(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const items = new Map();
  const state = { on: true, error: null };

  async function poll() {
    try {
      const list = await api('/api/tsunami');
      bbs.removeAll(); labels.removeAll(); items.clear();
      for (const t of list) {
        if (t.level === 'information' && Date.now() - t.time > MAX_INFO_AGE) continue;
        const color = TSUNAMI_COLORS[t.level] ?? TSUNAMI_COLORS.information;
        const pos = C.Cartesian3.fromDegrees(t.lon, t.lat, 0);
        items.set(t.id, {
          t, pos,
          bb: bbs.add({ position: pos, image: waveIcon(color), scaleByDistance: new C.NearFarScalar(2e5, 1.1, 2e7, 0.6), id: { layer: 'tsunami', id: t.id } }),
          lb: labels.add({
            position: pos, text: `TSUNAMI ${t.levelText.toUpperCase()}`, font: 'bold 11px "Cascadia Mono", Consolas, monospace',
            fillColor: C.Color.fromCssColorString(color), outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new C.Cartesian2(18, 0), horizontalOrigin: C.HorizontalOrigin.LEFT, id: { layer: 'tsunami', id: t.id },
          }),
        });
      }
      applyVisibility();
      state.error = null;
    } catch (err) {
      state.error = err.message;
    }
  }

  function applyVisibility() {
    for (const it of items.values()) it.bb.want = it.lb.want = state.on;
  }

  return {
    key: 'tsunami',
    cull: [bbs, labels],
    start() { poll(); state.timer = setInterval(poll, 5 * 60_000); },
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible(on) { state.on = on; applyVisibility(); },
    get count() { return state.on ? items.size : 0; },
    list: () => [...items.values()].map((it) => it.t),
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const t = it.t;
      return {
        kind: tr('TSUNAMI-MELDUNG', 'TSUNAMI MESSAGE'),
        title: t.title,
        subtitle: `${t.levelText} · ${t.center}`,
        alert: ['warning', 'threat', 'advisory', 'watch'].includes(t.level) ? tr(`TSUNAMI-${t.levelText.toUpperCase()}`, `TSUNAMI ${t.levelText.toUpperCase()}`) : null,
        rows: [
          [tr('Stufe', 'Level'), t.levelText],
          [tr('Ausgegeben', 'Issued'), `${new Date(t.time).toLocaleString(LOCALE)} (${fmtAge(Date.now() - t.time)})`],
          ['Magnitude', t.magnitude || '–'],
          ['Position', `${t.lat.toFixed(2)}, ${t.lon.toFixed(2)}`],
          [tr('Warnzentrum', 'Warning center'), t.center],
        ],
        note: t.note || null,
        link: t.link,
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const [id, it] of items) yield { layer: 'tsunami', id, label: it.t.title, sub: `Tsunami · ${it.t.levelText}`, cls: 'event', position: it.pos };
    },
    search() { return []; },
  };
}
