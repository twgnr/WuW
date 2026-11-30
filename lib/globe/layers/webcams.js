// Öffentliche Kameras. Ohne Schlüssel: Verkehrs- und Wetterkameras aus London, Kalifornien,
// Finnland und Island sowie die Alpen-Kameras von foto-webcam.eu; mit TRAFIKVERKET_API_KEY Schweden.
// Mit WINDY_API_KEY kommen beim Heranzoomen weltweit Kameras rund um die Bildmitte dazu.
// Klick auf eine Kamera zeigt ihr aktuelles Bild in der Infoleiste.
import { C, api, debounce, horizonOccluder, viewCenter } from '../util.js';
import { camIcon } from '../icons.js';
import { createCamView } from '../camview.js';
import { tr } from '../../i18n.js';

const COLOR = '#ff5fd2';
const WINDY_COLOR = '#c9a0ff';
const WINDY_MAX_HEIGHT = 900_000; // Windy liefert nur die Umgebung – erst ab dieser Kamerahöhe abfragen

export function createWebcams(viewer, windy) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const items = new Map();
  const state = { on: true, error: null, windyError: null, loaded: false };
  let lastCull = 0;
  let dirty = true; // neue Kameras oder wieder eingeschaltet: Horizontprüfung auch bei ruhender Kamera
  const view3d = createCamView(viewer); // Bildtafel der gewählten Kamera in der Szene

  function add(cam, color) {
    const pos = C.Cartesian3.fromDegrees(cam.lon, cam.lat, 0);
    dirty = true;
    items.set(cam.id, {
      cam, pos,
      bb: bbs.add({
        position: pos, image: camIcon(color), show: false,
        scaleByDistance: new C.NearFarScalar(2e4, 0.8, 8e6, 0.22),
        translucencyByDistance: new C.NearFarScalar(2e6, 1, 2e7, 0.55),
        id: { layer: 'cams', id: cam.id },
      }),
    });
  }

  async function poll() {
    try {
      const list = await api('/api/webcams');
      for (const [id, it] of items) if (!id.startsWith('windy:')) { bbs.remove(it.bb); items.delete(id); }
      for (const cam of list) add(cam, COLOR);
      state.loaded = true;
      state.error = null;
    } catch (err) {
      state.error = err.message;
    }
  }

  // Windy: Kameras im Umkreis der Bildmitte. Die Bildadressen laufen nach wenigen Minuten ab,
  // deshalb werden bekannte Kameras bei jedem Abruf aufgefrischt.
  async function pollWindy() {
    if (!windy || !state.on || viewer.camera.positionCartographic.height > WINDY_MAX_HEIGHT) return;
    const c = viewCenter(viewer);
    try {
      const list = await api(`/api/webcams/near?lat=${c.lat.toFixed(2)}&lon=${c.lon.toFixed(2)}`);
      for (const cam of list) {
        const it = items.get(cam.id);
        if (it) it.cam = cam; else add(cam, WINDY_COLOR);
      }
      state.windyError = null;
    } catch (err) {
      state.windyError = err.message;
    }
  }
  const windySoon = debounce(pollWindy, 900);
  if (windy) viewer.camera.moveEnd.addEventListener(windySoon);

  return {
    key: 'cams',
    start() {
      poll();
      state.timer = setInterval(poll, 60 * 60_000);
      if (windy) state.windyTimer = setInterval(pollWindy, 8 * 60_000);
    },
    stop() { clearInterval(state.timer); clearInterval(state.windyTimer); },
    tick(now, moving) {
      view3d.tick();
      // Kameras stehen fest: prüfen, wenn sich die Kamera bewegt hat oder Kameras dazukamen.
      if (!state.on || (!moving && !(dirty && now - lastCull >= 250))) return;
      lastCull = now;
      dirty = false;
      const horizon = horizonOccluder(viewer);
      for (const it of items.values()) {
        const inFront = horizon.isPointVisible(it.pos);
        if (it.bb.show !== inFront) it.bb.show = inFront;
      }
    },
    get state() { return state; },
    setVisible(on) {
      state.on = on; lastCull = 0; dirty = true;
      if (!on) { view3d.hide(); for (const it of items.values()) it.bb.show = false; } else windySoon();
    },
    get count() { return state.on ? items.size : 0; },
    selected(id) { const it = items.get(id); if (it && state.on && view3d.active !== id) view3d.show(it.cam); },
    deselect() { view3d.hide(); },
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const c = it.cam;
      const every = c.refresh >= 120 ? `${Math.round(c.refresh / 60)} min` : `${c.refresh} s`;
      return {
        kind: 'WEBCAM',
        title: c.name,
        subtitle: c.place,
        rows: [
          [tr('Betreiber', 'Operator'), c.src],
          ['Position', `${c.lat.toFixed(4)}, ${c.lon.toFixed(4)}`],
          ...(c.rows ?? []),
          ...(c.refresh ? [[tr('Neues Bild', 'New image'), tr(`etwa alle ${every}`, `about every ${every}`)]] : []),
        ],
        image: c.img,
        imageCredit: c.credit ?? undefined,
        live: true,
        video: c.video,
        refresh: c.refresh,
        // Windy und foto-webcam.eu: jedes Bild verweist auf die Kameraseite.
        imageLink: c.link ?? null,
        link: c.link ?? undefined,
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const it of items.values()) if (it.bb.show) yield { layer: 'cams', id: it.cam.id, label: it.cam.name, sub: it.cam.place, cls: 'cam', position: it.pos };
    },
    search(q) {
      const u = q.toLowerCase();
      const out = [];
      for (const it of items.values()) {
        if (it.cam.name.toLowerCase().includes(u) || (u.length >= 4 && it.cam.place?.toLowerCase().includes(u))) {
          out.push({ layer: 'cams', id: it.cam.id, label: it.cam.name, sub: `Webcam · ${it.cam.place}` });
          if (out.length >= 6) break;
        }
      }
      return out;
    },
  };
}
