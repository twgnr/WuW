// Tropenstürme weltweit (GDACS): aktuelle Position, Zugbahn (beobachtet durchgezogen,
// Vorhersage gestrichelt), Bahnpunkte mit Zeit und der Unsicherheitskegel der Vorhersage.
import { C, api, fmtAge } from '../util.js';
import { eventIcon } from '../icons.js';
import { tr, LOCALE } from '../../i18n.js';

const ALERT = { Red: ['#ff4d4d', tr('Rot', 'Red')], Orange: ['#ffa94d', 'Orange'], Green: ['#69db7c', tr('Grün', 'Green')] };

// GDACS-Beschreibung ins Deutsche: „Tropical Storm (maximum wind speed of 222 km/h)“
function severityText(s) {
  const kinds = [
    [/Super ?Typhoon/i, tr('Supertaifun', 'Super typhoon')], [/Hurricane|Typhoon|Cyclone/i, tr('Hurrikan/Taifun', 'Hurricane/typhoon')],
    [/Tropical Storm/i, tr('Tropensturm', 'Tropical storm')], [/Post-?tropical/i, tr('Posttropisches Tief', 'Post-tropical low')],
    [/Remnant/i, tr('Resttief', 'Remnant low')], [/Tropical Depression/i, tr('Tropisches Tief', 'Tropical depression')],
  ];
  const kind = kinds.find(([re]) => re.test(s))?.[1] ?? tr('Sturm', 'Storm');
  const wind = s.match(/(\d+)\s*km\/h\)?\s*$/)?.[1] ?? s.match(/of (\d+) km\/h/)?.[1];
  return { kind, wind: wind ? Number(wind) : null };
}

export function createStorms(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const dots = scene.primitives.add(new C.PointPrimitiveCollection());
  const lines = scene.primitives.add(new C.PolylineCollection());
  const cones = []; // GroundPrimitives
  const items = new Map();
  const state = { on: true, error: null };
  // Zum Ausprobieren ohne aktiven Sturm: ?stormsPast in der Adresse zeigt die zuletzt beendeten.
  const past = typeof location !== 'undefined' && /[?&]stormsPast\b/.test(location.search);

  function clear() {
    bbs.removeAll(); labels.removeAll(); dots.removeAll(); lines.removeAll();
    for (const p of cones) scene.primitives.remove(p);
    cones.length = 0;
    items.clear();
  }

  async function poll() {
    try {
      const list = await api(`/api/storms${past ? '?past=1' : ''}`);
      clear();
      for (const s of list) {
        const [hex] = ALERT[s.alert] ?? ALERT.Green;
        const color = C.Color.fromCssColorString(hex);
        const pos = C.Cartesian3.fromDegrees(s.lon, s.lat, 0);
        const it = { s, pos };
        bbs.add({
          position: pos, image: eventIcon('severeStorms'), scale: 0.85, color,
          scaleByDistance: new C.NearFarScalar(2e5, 1.2, 2e7, 0.6), id: { layer: 'storms', id: s.id },
        });
        labels.add({
          position: pos, text: s.name.replace(/-\d\d$/, ''), font: 'bold 12px "Cascadia Mono", Consolas, monospace',
          fillColor: color, outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new C.Cartesian2(16, -4), horizontalOrigin: C.HorizontalOrigin.LEFT, id: { layer: 'storms', id: s.id },
        });
        // Zugbahn: beobachteter Teil durchgezogen, Vorhersage gestrichelt
        const obs = s.points.filter((p) => p.t != null && p.t <= s.lastObs);
        const fc = s.points.filter((p) => p.t != null && p.t >= (obs.at(-1)?.t ?? Infinity));
        const toPos = (ps) => ps.map((p) => C.Cartesian3.fromDegrees(p.lon, p.lat, 2000));
        if (obs.length > 1) lines.add({ positions: toPos(obs), width: 3, material: C.Material.fromType('Color', { color: color.withAlpha(0.9) }) });
        if (fc.length > 1) lines.add({ positions: toPos(fc), width: 2, material: C.Material.fromType('PolylineDash', { color: color.withAlpha(0.9), dashLength: 12 }) });
        for (const p of s.points) {
          const ppos = C.Cartesian3.fromDegrees(p.lon, p.lat, 0);
          dots.add({ position: ppos, pixelSize: 5, color: p.t > s.lastObs ? C.Color.WHITE.withAlpha(0.7) : color, outlineColor: C.Color.BLACK, outlineWidth: 1 });
          if (p.t) {
            labels.add({
              position: ppos, text: new Date(p.t).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC',
              font: '10px "Cascadia Mono", Consolas, monospace', fillColor: C.Color.WHITE.withAlpha(0.85), outlineColor: C.Color.BLACK, outlineWidth: 3,
              style: C.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new C.Cartesian2(8, 8), horizontalOrigin: C.HorizontalOrigin.LEFT,
              distanceDisplayCondition: new C.DistanceDisplayCondition(0, 2.5e6),
            });
          }
        }
        // Unsicherheitskegel als halbdurchsichtige Fläche am Boden
        for (const ring of s.cone ?? []) {
          if (ring.length < 4) continue;
          try {
            const prim = scene.primitives.add(new C.GroundPrimitive({
              geometryInstances: new C.GeometryInstance({
                geometry: new C.PolygonGeometry({ polygonHierarchy: new C.PolygonHierarchy(C.Cartesian3.fromDegreesArray(ring.flat())) }),
                attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(color.withAlpha(0.18)) },
              }),
              appearance: new C.PerInstanceColorAppearance({ flat: true, translucent: true }),
              asynchronous: true, allowPicking: false,
            }));
            prim.show = state.on;
            cones.push(prim);
          } catch { /* ungültiger Ring */ }
        }
        items.set(s.id, it);
      }
      applyVisibility();
      state.error = null;
    } catch (err) {
      state.error = err.message;
    }
  }

  // Symbole tragen nur den Wunsch (gezeichnet wird vor dem Horizont, engine.js), Linien und Kegel direkt.
  function applyVisibility() {
    for (const coll of [bbs, labels, dots]) for (let i = 0; i < coll.length; i++) coll.get(i).want = state.on;
    lines.show = state.on;
    for (const c of cones) c.show = state.on;
  }

  return {
    key: 'storms',
    cull: [bbs, labels, dots],
    start() { poll(); state.timer = setInterval(poll, 30 * 60_000); },
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible(on) { state.on = on; applyVisibility(); },
    get count() { return state.on ? items.size : 0; },
    list: () => [...items.values()].map((it) => it.s),
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const s = it.s;
      const { kind, wind } = severityText(s.severity);
      const next = s.points.find((p) => p.t > s.lastObs);
      return {
        kind: tr('TROPENSTURM', 'TROPICAL STORM'),
        title: s.name,
        subtitle: `${kind}${s.countries ? ` · ${s.countries}` : ''}`,
        alert: s.alert === 'Red' && s.current ? tr('GDACS-WARNSTUFE ROT', 'GDACS ALERT LEVEL RED') : null,
        rows: [
          [tr('Stärke (Höchstwert)', 'Intensity (peak)'), wind ? `${wind} km/h · ${kind}` : kind],
          [tr('Warnstufe', 'Alert level'), ALERT[s.alert]?.[1] ?? s.alert],
          [tr('Zeitraum', 'Period'), `${new Date(`${s.from}Z`).toLocaleDateString(LOCALE)} – ${new Date(`${s.to}Z`).toLocaleDateString(LOCALE)}`],
          [tr('Letzte Meldung', 'Last report'), Number.isFinite(s.lastObs) ? fmtAge(Date.now() - s.lastObs) : '–'],
          [tr('Nächster Bahnpunkt', 'Next track point'), next ? new Date(next.t).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' }) : '–'],
          ['Position', `${s.lat.toFixed(2)}, ${s.lon.toFixed(2)}`],
          [tr('Quelle', 'Source'), `GDACS · ${s.source}`],
        ],
        link: s.link,
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const it of items.values()) yield { layer: 'storms', id: it.s.id, label: it.s.name, sub: tr('Tropensturm', 'Tropical storm'), cls: 'event', position: it.pos };
    },
    search(q) {
      const u = q.toLowerCase();
      return [...items.values()].filter((it) => it.s.name.toLowerCase().includes(u)).slice(0, 5)
        .map((it) => ({ layer: 'storms', id: it.s.id, label: it.s.name, sub: tr('Tropensturm', 'Tropical storm') }));
    },
  };
}
