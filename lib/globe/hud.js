// HUD-Werte, Zielerfassung (Rahmen um sichtbare Objekte) und Kontaktliste.
// Liefert nur Daten und zeichnet auf das Canvas – die Anzeige selbst übernimmt React.
import { C, RAD, fmtDms, fmtDist, distBearing, viewCenter, clock } from './util.js';

import { CLASS_COLORS } from './constants.js';
import { tr, LOCALE } from '../i18n.js';
// Neuere Ebenen, deren Zahl das Ebenen-Panel zeigt (Schlüssel wie in engine.js)
const EXTRA_LAYERS = ['trains', 'fireballs', 'autobahn', 'avalanche', 'conjunctions', 'reentries', 'sigmet', 'navwarn', 'asam',
  'radiation', 'gauges', 'internet', 'news'];
const CLASS_TAGS = { civil: 'FLG', mil: 'MIL', gnd: 'GND', emg: 'EMG', sat: 'SAT', quake: 'EQ', event: 'EVT', ship: 'SHP', cam: 'CAM', launch: 'LCH', train: tr('ZUG', 'TRN') };

export function createHud(viewer, layers, canvas) {
  const scene = viewer.scene;
  const camera = viewer.camera;
  const g = canvas.getContext('2d');
  const state = { detect: false };

  function snapshot() {
    const now = new Date(clock.now()); // in der Zeitreise der gezeigte Zeitpunkt
    const c = camera.positionCartographic;
    const fc = layers.flights.count;
    const ships = layers.ships.state;
    const counts = [
      [tr('ZIV', 'CIV'), fc.civil, layers.flights.state.civil, layers.flights.state.error ?? layers.flights.state.globalError],
      ['MIL', fc.mil, layers.flights.state.mil, layers.flights.state.milError],
      ['SAT', layers.sats.count, layers.sats.state.on, layers.sats.state.error],
      [tr('BEBEN', 'QUAKE'), layers.quakes.count, layers.quakes.state.on, layers.quakes.state.error],
      [tr('EREIG', 'EVENT'), layers.events.count, layers.events.state.on, layers.events.state.error],
      [tr('BRAND', 'FIRE'), layers.fires.count, layers.fires.state.on, layers.fires.state.error],
      ['CAM', layers.cams.count, layers.cams.state.on, layers.cams.state.error],
      [tr('KAMPF', 'COMBAT'), layers.conflict.count, layers.conflict.state.on, layers.conflict.state.error],
      ['GPS', layers.gpsjam.count, layers.gpsjam.state.on, layers.gpsjam.state.error],
      [tr('ALARM UA', 'ALERT UA'), layers.airalert.count, layers.airalert.state.on, layers.airalert.state.error],
      ['AIS', ships.enabled ? (ships.tooFar ? tr('näher', 'zoom in') : layers.ships.count) : tr('aus', 'off'), true, ships.enabled ? ships.error : null],
      ...(layers.replay.state.on ? [[tr('AUFZ', 'REC'), layers.replay.count, true, layers.replay.state.error]] : []),
    ];
    return {
      replay: !clock.live,
      utc: now.toISOString().slice(11, 19),
      local: now.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }),
      lat: fmtDms(c.latitude / RAD, 'N', 'S'),
      lon: fmtDms(c.longitude / RAD, 'E', 'W'),
      alt: fmtDist(c.height),
      heading: camera.heading / RAD,
      pitch: Math.round(camera.pitch / RAD),
      counts: counts.filter((x) => x[2] !== false).map(([key, value, , error]) => ({ key, value, error: error ?? null })),
      layer: {
        civil: fc.civil, mil: fc.mil, sats: layers.sats.count,
        quakes: layers.quakes.count, events: layers.events.count, ships: layers.ships.count,
        cams: layers.cams.count, fires: layers.fires.count, launches: layers.launches.count,
        airports: layers.airports.count, storms: layers.storms.count, volcanoes: layers.volcanoes.count, tsunami: layers.tsunami.count,
        front: layers.front.count, conflict: layers.conflict.count, trade: layers.trade.count,
        gpsjam: layers.gpsjam.count, orbits: layers.orbits.count, airalert: layers.airalert.count, frontfire: layers.frontfire.count, bases: layers.bases.count,
        chokepoints: layers.chokepoints.count, cables: layers.cables.count, power: layers.power.count,
        dwd: layers.dwd.count, nina: layers.nina.count, space: layers.space.count,
        ...Object.fromEntries(EXTRA_LAYERS.map((k) => [k, layers[k]?.count ?? 0])),
      },
    };
  }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  addEventListener('resize', resize);
  resize();

  // ── Zielerfassung ──
  const win = new C.Cartesian2();
  function* allObjects() {
    for (const l of Object.values(layers)) yield* l.objects();
  }
  function tag(id) {
    let h = 0;
    for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return String(h % 10000).padStart(4, '0');
  }

  function drawDetect() {
    g.clearRect(0, 0, innerWidth, innerHeight);
    if (!state.detect || document.body.classList.contains('in-cockpit')) return;
    const occluder = new C.EllipsoidalOccluder(C.Ellipsoid.WGS84, camera.positionWC);
    const cx = innerWidth / 2, cy = innerHeight / 2;
    const hits = [];
    for (const o of allObjects()) {
      if (!o.position || C.Cartesian3.equals(o.position, C.Cartesian3.ZERO)) continue;
      if (!occluder.isPointVisible(o.position)) continue;
      const p = C.SceneTransforms.worldToWindowCoordinates(scene, o.position, win);
      if (!p || p.x < 0 || p.y < 0 || p.x > innerWidth || p.y > innerHeight) continue;
      hits.push({ o, x: p.x, y: p.y, d: (p.x - cx) ** 2 + (p.y - cy) ** 2 });
    }
    hits.sort((a, b) => a.d - b.d);
    const top = hits.slice(0, 48);
    g.font = '10px "Cascadia Mono", Consolas, monospace';
    g.lineWidth = 1.2;
    for (const { o, x, y } of top) {
      const col = CLASS_COLORS[o.cls] ?? '#7cffb2';
      const s = o.cls === 'sat' ? 9 : 14;
      g.strokeStyle = col; g.fillStyle = col;
      const k = s * 0.45;
      g.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        g.moveTo(x + sx * s, y + sy * (s - k)); g.lineTo(x + sx * s, y + sy * s); g.lineTo(x + sx * (s - k), y + sy * s);
      }
      g.stroke();
      const label = `${CLASS_TAGS[o.cls] ?? 'TGT'}-${tag(o.id)} ${o.label ?? ''}`.slice(0, 34);
      g.fillText(label, x + s + 4, y - s + 8);
      if (o.sub) { g.globalAlpha = 0.65; g.fillText(String(o.sub).slice(0, 30), x + s + 4, y - s + 19); g.globalAlpha = 1; }
    }
    if (hits.length) {
      g.fillStyle = '#7cffb2';
      g.fillText(`${tr('ERFASST', 'TRACKED')} ${top.length}/${hits.length}`, cx - 40, cy + 44);
    }
  }

  // ── Kontakte: Objekte im Umkreis der Bildmitte, nächste zuerst ──
  function contacts(limitKm = 250) {
    const c = viewCenter(viewer);
    const out = [];
    for (const o of allObjects()) {
      if (!o.position || C.Cartesian3.equals(o.position, C.Cartesian3.ZERO)) continue;
      const carto = C.Cartographic.fromCartesian(o.position);
      if (!carto) continue;
      const { dist, brg } = distBearing(c.lat, c.lon, carto.latitude / RAD, carto.longitude / RAD);
      if (dist <= limitKm * 1000) out.push({ layer: o.layer, id: o.id, label: o.label, sub: o.sub, cls: o.cls, dist, brg });
    }
    return out.sort((a, b) => a.dist - b.dist).slice(0, 60);
  }

  return {
    snapshot,
    drawDetect,
    contacts,
    /** Bodenpunkt unter der Bildmitte (Grad). */
    center: () => viewCenter(viewer),
    get detect() { return state.detect; },
    setDetect(on) {
      state.detect = on;
      canvas.style.display = on ? '' : 'none';
      if (!on) g.clearRect(0, 0, innerWidth, innerHeight);
    },
    destroy() { removeEventListener('resize', resize); },
  };
}
