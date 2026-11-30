// Anstehende Raketenstarts (Launch Library 2), je Startrampe der nächste Start mit Countdown.
import { C, api, horizonOccluder } from '../util.js';
import { rocketIcon } from '../icons.js';
import { tr, LOCALE } from '../../i18n.js';

const GO = '#9dff6a';
const OPEN = '#ffcf5c';

function countdown(net) {
  const ms = Date.parse(net) - Date.now();
  if (!Number.isFinite(ms)) return '';
  const abs = Math.abs(ms);
  const d = Math.floor(abs / 86400_000), h = Math.floor((abs % 86400_000) / 3600_000), m = Math.floor((abs % 3600_000) / 60_000);
  const text = d > 0 ? `${d} ${tr('T', 'd')} ${h} h` : h > 0 ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
  return `${ms >= 0 ? 'T−' : 'T+'}${text}`;
}

export function createLaunches(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const pads = new Map(); // Rampe -> { list, pos, bb, lb }
  const state = { on: true, error: null };
  let lastTick = 0;

  async function poll() {
    try {
      const list = await api('/api/launches');
      bbs.removeAll(); labels.removeAll(); pads.clear();
      for (const l of list) {
        const key = `${l.lat.toFixed(3)},${l.lon.toFixed(3)}`;
        let pad = pads.get(key);
        if (!pad) {
          const pos = C.Cartesian3.fromDegrees(l.lon, l.lat, 0);
          const color = l.go ? GO : OPEN;
          pad = {
            key, list: [], pos,
            bb: bbs.add({
              position: pos, image: rocketIcon(color), show: false, verticalOrigin: C.VerticalOrigin.BOTTOM,
              scaleByDistance: new C.NearFarScalar(1e5, 1.0, 2e7, 0.5), id: { layer: 'launches', id: key },
            }),
            lb: labels.add({
              position: pos, text: '', show: false, font: '11px "Cascadia Mono", Consolas, monospace',
              fillColor: C.Color.fromCssColorString(color), outlineColor: C.Color.BLACK, outlineWidth: 3,
              style: C.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new C.Cartesian2(14, -14), horizontalOrigin: C.HorizontalOrigin.LEFT,
              distanceDisplayCondition: new C.DistanceDisplayCondition(0, 1.2e7), id: { layer: 'launches', id: key },
            }),
          };
          pads.set(key, pad);
        }
        pad.list.push(l); // die Liste kommt nach Startzeit sortiert
      }
      state.error = null;
      lastTick = 0;
    } catch (err) {
      state.error = err.message;
    }
  }

  return {
    key: 'launches',
    start() { poll(); state.timer = setInterval(poll, 30 * 60_000); },
    stop() { clearInterval(state.timer); },
    // Zweimal pro Sekunde: Horizontprüfung und Countdown-Text.
    tick(now, moving) {
      if (!moving && now - lastTick < 500) return;
      lastTick = now;
      const horizon = horizonOccluder(viewer);
      for (const pad of pads.values()) {
        const show = state.on && horizon.isPointVisible(pad.pos);
        if (pad.bb.show !== show) pad.bb.show = pad.lb.show = show;
        if (!show) continue;
        const text = `${countdown(pad.list[0].net)} · ${pad.list[0].rocket}`;
        if (pad.lb.text !== text) pad.lb.text = text;
      }
    },
    get state() { return state; },
    setVisible(on) { state.on = on; lastTick = 0; },
    get count() { return state.on ? [...pads.values()].reduce((n, p) => n + p.list.length, 0) : 0; },
    /** Alle Starts mit Kennung der Rampe (für Alarme und Tour). */
    list: () => [...pads.values()].flatMap((p) => p.list.map((l) => ({ ...l, pad: p.key }))),
    position: (id) => pads.get(id)?.pos ?? null,
    info(id) {
      const pad = pads.get(id);
      if (!pad) return null;
      const l = pad.list[0];
      const rows = [
        [tr('Start', 'Launch'), new Date(l.net).toLocaleString(LOCALE, { dateStyle: 'medium', timeStyle: 'short' })],
        ['Countdown', countdown(l.net)],
        ['Status', l.status],
        [tr('Rakete', 'Rocket'), l.rocket],
        [tr('Anbieter', 'Provider'), l.provider ?? '–'],
        ['Mission', [l.mission, l.orbit].filter(Boolean).join(' · ') || '–'],
        [tr('Startplatz', 'Launch pad'), l.pad],
      ];
      for (const next of pad.list.slice(1, 4)) rows.push([tr('Danach hier', 'Next here'), `${next.rocket} · ${countdown(next.net)}`]);
      return {
        kind: tr('RAKETENSTART', 'ROCKET LAUNCH'),
        title: l.name,
        subtitle: l.location,
        alert: l.live ? tr('ÜBERTRAGUNG LÄUFT', 'LIVE STREAM') : null,
        rows,
        image: l.image, refresh: 0,
        position: pad.pos,
      };
    },
    *objects() {
      for (const pad of pads.values()) {
        if (pad.bb.show) yield { layer: 'launches', id: pad.key, label: pad.list[0].name, sub: countdown(pad.list[0].net), cls: 'launch', position: pad.pos };
      }
    },
    search(q) {
      const u = q.toLowerCase();
      return [...pads.values()].filter((p) => p.list.some((l) => l.name.toLowerCase().includes(u) || l.location.toLowerCase().includes(u)))
        .slice(0, 5).map((p) => ({ layer: 'launches', id: p.key, label: p.list[0].name, sub: `${tr('Raketenstart', 'Rocket launch')} · ${countdown(p.list[0].net)}` }));
    },
  };
}
