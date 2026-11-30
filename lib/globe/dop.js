// Amtliche Luftbilder der Bundesländer (über /api/dop), nur beim Heranzoomen über Deutschland
// und nur auf den Satelliten-Grundkarten. Je Land eine Bildebene, begrenzt auf dessen Rechteck;
// außerhalb des Landes liefern die Dienste durchsichtige Kacheln.
import { C, api } from './util.js';

const MIN_LEVEL = 12; // kleinste Kachelstufe, die der Server liefert (etwa ab 40 km Höhe)
// minimumLevel allein blendet nichts aus: Cesium hebt gröbere Stufen auf minimumLevel an und würde
// in der Fernansicht Tausende Level-12-Kacheln laden. Deshalb die Ebene erst ab einer passend feinen
// Globus-Kachel zeigen (Geländestufe 11 ≈ 0,09° ≈ Bildstufe 12 in Mitteleuropa).
const MIN_TERRAIN_LEVEL = 11;

export function createDop(viewer) {
  const layers = [];
  const state = { on: false, base: 'sat', loading: null, error: null };

  function build() {
    if (layers.length || state.loading) return state.loading;
    state.loading = (async () => {
      try {
        const list = await api('/api/dop/list');
        // Kleine Länder (Berlin, Bremen) zuletzt, damit sie über den umgebenden liegen
        const area = (s) => (s.rect[2] - s.rect[0]) * (s.rect[3] - s.rect[1]);
        list.sort((a, b) => area(b) - area(a));
        for (const s of list) {
          const provider = new C.UrlTemplateImageryProvider({
            url: `/api/dop?s=${s.key}&z={z}&x={x}&y={y}`,
            tilingScheme: new C.WebMercatorTilingScheme(),
            rectangle: C.Rectangle.fromDegrees(...s.rect),
            minimumLevel: MIN_LEVEL, maximumLevel: s.max,
            credit: new C.Credit(s.credit),
            hasAlphaChannel: true,
          });
          const layer = new C.ImageryLayer(provider, { minimumTerrainLevel: MIN_TERRAIN_LEVEL, show: false });
          viewer.imageryLayers.add(layer);
          layer.wbRank = 0.5; // über der Grundkarte, unter den NASA-Karten
          layers.push(layer);
        }
        apply();
      } catch (err) {
        state.error = err.message;
      } finally {
        state.loading = null;
      }
    })();
    return state.loading;
  }

  function apply() {
    const show = state.on && (state.base === 'sat' || state.base === 'google');
    for (const l of layers) l.show = show;
    if (show && !layers.length) build();
  }

  return {
    get state() { return state; },
    /** Bildebenen je Land (zur Fehlersuche) */
    get layers() { return layers; },
    set(on) { state.on = on; apply(); return on; },
    base(key) { state.base = key; apply(); },
  };
}
