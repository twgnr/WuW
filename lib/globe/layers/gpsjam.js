// GPS-Störungen: Raster aus 1°-Feldern, eingefärbt nach dem Anteil der Flugzeuge, die eine
// ungenaue Position melden (letzte drei Stunden, aus den ADS-B-Daten des Servers).
// Grün unter 2 %, gelb bis 10 %, rot darüber – wie bei gpsjam.org.
import { C, api } from '../util.js';
import { tr } from '../../i18n.js';

export const JAM_LEVELS = {
  low: { name: tr('kaum gestört (< 2 %)', 'barely affected (< 2 %)'), color: '#3ddc84', alpha: 0.1 },
  mid: { name: tr('gestört (2–10 %)', 'affected (2–10 %)'), color: '#ffd43b', alpha: 0.38 },
  high: { name: tr('stark gestört (> 10 %)', 'heavily affected (> 10 %)'), color: '#ff3b3b', alpha: 0.5 },
};

// Grobe Gebietsnamen für die Liste im Militär-Panel
const REGIONS = [
  [tr('Ostsee', 'Baltic Sea'), 56, 19], ['Kaliningrad', 54.7, 20.5], [tr('Finnischer Meerbusen', 'Gulf of Finland'), 60, 27], [tr('Baltikum', 'Baltic states'), 57, 25], [tr('Polen (Osten)', 'Poland (east)'), 52.5, 22.5],
  ['Belarus', 53.5, 28], [tr('Nordnorwegen / Murmansk', 'Northern Norway / Murmansk'), 69.5, 30], [tr('Schwarzes Meer', 'Black Sea'), 43.5, 34], [tr('Rumänien / Moldau', 'Romania / Moldova'), 46, 27.5],
  [tr('Kaukasus', 'Caucasus'), 42, 44], [tr('Ostmittelmeer / Zypern', 'Eastern Mediterranean / Cyprus'), 34.8, 33], [tr('Israel / Libanon', 'Israel / Lebanon'), 32.5, 35.3], [tr('Syrien', 'Syria'), 35, 38.5], [tr('Irak', 'Iraq'), 33, 44],
  ['Iran', 32, 53], [tr('Persischer Golf', 'Persian Gulf'), 26.5, 51.5], [tr('Ägypten / Sinai', 'Egypt / Sinai'), 29.5, 32.5], [tr('Türkei (Osten)', 'Turkey (east)'), 39, 40], [tr('Libyen', 'Libya'), 31, 18],
  [tr('Indien / Pakistan', 'India / Pakistan'), 31, 73], ['Myanmar', 21, 96], ['Korea', 37.5, 127], ['Ukraine', 49, 32], [tr('Russland (Westen)', 'Russia (west)'), 55, 37],
];
export function regionName(lat, lon) {
  let best = null, bd = Infinity;
  for (const [name, y, x] of REGIONS) {
    const d = (y - lat) ** 2 + ((x - lon) * Math.cos((lat * Math.PI) / 180)) ** 2;
    if (d < bd) { bd = d; best = name; }
  }
  const ns = `${Math.abs(Math.round(lat))}° ${lat >= 0 ? 'N' : 'S'}`, ew = `${Math.abs(Math.round(lon))}° ${lon >= 0 ? tr('O', 'E') : 'W'}`;
  return bd < 16 ? `${best} (${ns}, ${ew})` : `${ns}, ${ew}`;
}

// Einzelne Flugzeuge mit schwachem Empfänger sollen kein Feld einfärben: erst ab drei gestörten.
const levelOf = (n, bad) => (bad >= 3 && bad / n > 0.1 ? 'high' : bad >= 3 && bad / n >= 0.02 ? 'mid' : 'low');

export function createGpsJam(viewer) {
  const scene = viewer.scene;
  let prim = null;
  let cells = []; // { lat, lon, n, bad, level }
  const state = { on: false, error: null, loaded: false, timer: null, scan: null, samples: 0, t: null };

  function draw() {
    if (prim) { scene.primitives.remove(prim); prim = null; }
    if (!state.on || !cells.length) return;
    const inst = cells.map((c, i) => {
      const L = JAM_LEVELS[c.level];
      return new C.GeometryInstance({
        id: { layer: 'gpsjam', id: String(i) },
        geometry: new C.RectangleGeometry({ rectangle: C.Rectangle.fromDegrees(c.lon, c.lat, c.lon + 1, c.lat + 1) }),
        attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(C.Color.fromCssColorString(L.color).withAlpha(L.alpha)) },
      });
    });
    prim = scene.primitives.add(new C.GroundPrimitive({
      geometryInstances: inst, appearance: new C.PerInstanceColorAppearance({ flat: true, translucent: true }), asynchronous: true,
    }));
  }

  async function poll() {
    if (!state.on) return;
    try {
      const d = await api('/api/gpsjam');
      cells = d.cells.map(([lat, lon, n, bad]) => ({ lat, lon, n, bad, level: levelOf(n, bad) }));
      state.scan = d.scan;
      state.samples = d.samples;
      state.t = d.t;
      state.loaded = true;
      state.error = null;
      draw();
    } catch (err) {
      state.error = err.message;
    }
  }

  const cellPos = (c) => C.Cartesian3.fromDegrees(c.lon + 0.5, c.lat + 0.5, 0);

  return {
    key: 'gpsjam',
    start() { state.timer = setInterval(poll, 60_000); poll(); },
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible(on) { state.on = on; if (on) poll(); else draw(); },
    get count() { return state.on ? cells.filter((c) => c.level !== 'low').length : 0; },
    /** Für das Militär-Panel: gestörte Felder, zu Gebieten zusammengefasst. */
    summary() {
      const hot = cells.map((c, i) => ({ ...c, id: String(i) })).filter((c) => c.level !== 'low');
      const groups = new Map();
      for (const c of hot) {
        const name = regionName(c.lat + 0.5, c.lon + 0.5).replace(/ \(.*$/, '');
        const g = groups.get(name) ?? { name, cells: 0, high: 0, n: 0, bad: 0, id: c.id };
        g.cells++; g.n += c.n; g.bad += c.bad;
        if (c.level === 'high') g.high++;
        if (c.bad > (cells[+g.id]?.bad ?? 0)) g.id = c.id;
        groups.set(name, g);
      }
      return {
        on: state.on, loaded: state.loaded, error: state.error, scan: state.scan, samples: state.samples,
        total: cells.length, mid: hot.filter((c) => c.level === 'mid').length, high: hot.filter((c) => c.level === 'high').length,
        regions: [...groups.values()].sort((a, b) => b.high - a.high || b.bad - a.bad).slice(0, 12),
      };
    },
    position(id) { const c = cells[+id]; return c ? cellPos(c) : null; },
    info(id) {
      const c = cells[+id];
      if (!c) return null;
      const L = JAM_LEVELS[c.level];
      return {
        kind: tr('GPS-STÖRUNG', 'GPS INTERFERENCE'),
        title: regionName(c.lat + 0.5, c.lon + 0.5),
        subtitle: L.name,
        rows: [
          [tr('Flugzeuge (3 h)', 'Aircraft (3 h)'), String(c.n)],
          [tr('davon ungenaue Position', 'with inaccurate position'), `${c.bad} (${Math.round((c.bad / c.n) * 100)} %)`],
          [tr('Feld', 'Cell'), tr(`Breite ${c.lat}…${c.lat + 1}°, Länge ${c.lon}…${c.lon + 1}°`, `Lat ${c.lat}…${c.lat + 1}°, lon ${c.lon}…${c.lon + 1}°`)],
        ],
        note: tr('Flugzeuge melden per ADS-B, wie genau sie ihre Position kennen (NACp). Melden viele in einem Gebiet eine ungenaue Position, wird dort wahrscheinlich GPS gestört oder gefälscht. Wenige Flugzeuge im Feld machen die Angabe unsicher.',
          'Aircraft report via ADS-B how accurately they know their position (NACp). If many in an area report an inaccurate position, GPS there is probably being jammed or spoofed. Few aircraft in a cell make the figure uncertain.'),
        link: 'https://gpsjam.org/',
        position: cellPos(c),
      };
    },
    *objects() {},
    search() { return []; },
  };
}
