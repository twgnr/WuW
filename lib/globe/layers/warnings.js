// Amtliche Warnungen in Deutschland als Flächen auf dem Globus:
// - dwd:  Wetterwarnungen des Deutschen Wetterdienstes, Farbe nach Warnstufe (gelb, orange, rot, violett)
// - nina: Meldungen des Bevölkerungsschutzes (MoWaS, KATWARN, BIWAPP, Hochwasser, Polizei)
// Beide Ebenen teilen sich die Darstellung; nur Abruf, Farben und Infotexte unterscheiden sich.
import { C, api, fmtAge } from '../util.js';
import { tr, LOCALE } from '../../i18n.js';

export const DWD_LEVEL_COLORS = { 1: '#ffeb3b', 2: '#fb8c00', 3: '#e53935', 4: '#880e4f' };

const fmtTime = (t) => (t ? new Date(t).toLocaleString(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–');

// Mittelpunkt der größten Fläche (für Auswahl, Kontakte und Wetter in der Infoleiste)
function anchor(polys) {
  let best = null, size = -1;
  for (const poly of polys) {
    const ring = poly[0];
    let w = 180, e = -180, s = 90, n = -90;
    for (const [lon, lat] of ring) { w = Math.min(w, lon); e = Math.max(e, lon); s = Math.min(s, lat); n = Math.max(n, lat); }
    const a = (e - w) * (n - s);
    if (a > size) { size = a; best = [(w + e) / 2, (s + n) / 2]; }
  }
  return best ?? [10, 51];
}

function createWarnAreas(viewer, { key, url, every, color, info, label }) {
  const scene = viewer.scene;
  let fills = null;
  let lines = null;
  let list = [];
  let stamp = '';
  const byId = new Map();
  const state = { on: true, error: null, timer: null, loaded: false };

  function clear() {
    if (fills) { scene.primitives.remove(fills); fills = null; }
    if (lines) { scene.primitives.remove(lines); lines = null; }
  }

  function draw() {
    clear();
    if (!state.on || !list.length) return;
    const fi = [], li = [];
    // Leichte Stufen zuerst, schwere zuletzt: Bei Überlappung liegen sie oben.
    for (const w of [...list].sort((a, b) => a.level - b.level)) {
      const col = C.Color.fromCssColorString(color(w));
      for (const poly of w.polys) {
        const [outer, ...holes] = poly.map((ring) => C.Cartesian3.fromDegreesArray(ring.flat()));
        fi.push(new C.GeometryInstance({
          id: { layer: key, id: w.id },
          geometry: new C.PolygonGeometry({ polygonHierarchy: new C.PolygonHierarchy(outer, holes.map((h) => new C.PolygonHierarchy(h))) }),
          // Stufe 1 (Frost, Glätte) gilt im Winter oft fürs halbe Land und überlagert sich mehrfach:
          // nur ein Hauch Farbe, damit schwerere Warnungen und die Karte darunter sichtbar bleiben.
          attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(col.withAlpha(w.level >= 2 ? 0.3 : 0.07)) },
        }));
        li.push(new C.GeometryInstance({
          geometry: new C.GroundPolylineGeometry({ positions: outer, width: w.level >= 3 ? 2.2 : w.level === 2 ? 1.4 : 1 }),
          attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(col.withAlpha(w.level >= 2 ? 0.9 : 0.4)) },
        }));
      }
    }
    fills = scene.primitives.add(new C.GroundPrimitive({
      geometryInstances: fi, appearance: new C.PerInstanceColorAppearance({ flat: true, translucent: true }), asynchronous: true,
    }));
    lines = scene.primitives.add(new C.GroundPolylinePrimitive({
      geometryInstances: li, appearance: new C.PolylineColorAppearance(), asynchronous: true, allowPicking: false,
    }));
  }

  async function poll() {
    if (!state.on) return;
    try {
      const next = await api(url);
      state.loaded = true;
      state.error = null;
      const k = next.map((w) => `${w.id}:${w.level}:${w.expires}`).join('|');
      list = next.filter((w) => !w.expires || w.expires > Date.now());
      byId.clear();
      for (const w of list) { const [lon, lat] = anchor(w.polys); byId.set(w.id, { w, lat, lon, pos: C.Cartesian3.fromDegrees(lon, lat, 0) }); }
      // Nur neu zeichnen, wenn sich etwas geändert hat – das Zerlegen der Flächen kostet.
      if (k !== stamp || !lines) { stamp = k; draw(); }
    } catch (err) {
      state.error = err.message;
    }
  }

  return {
    key,
    start() { poll(); state.timer = setInterval(poll, every); },
    stop() { clearInterval(state.timer); clear(); },
    tick() {},
    get state() { return state; },
    setVisible(on) { state.on = on; if (on) { stamp = ''; poll(); } else clear(); },
    get count() { return state.on ? list.length : 0; },
    list: () => list,
    position: (id) => byId.get(id)?.pos ?? null,
    info(id) {
      const it = byId.get(id);
      return it ? { ...info(it.w), position: it.pos } : null;
    },
    *objects() {
      if (!state.on) return;
      for (const [id, it] of byId) yield { layer: key, id, label: label(it.w), sub: info(it.w).subtitle, cls: 'event', position: it.pos };
    },
    search(q) {
      const u = q.trim().toLowerCase();
      if (u.length < 3) return [];
      return list.filter((w) => label(w).toLowerCase().includes(u) || (w.areas ?? []).some((a) => a.toLowerCase().includes(u))).slice(0, 4)
        .map((w) => ({ layer: key, id: w.id, label: label(w), sub: info(w).subtitle }));
    },
  };
}

const cap = (s) => String(s ?? '').toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m) => m.toUpperCase());

export function createDwdWarnings(viewer) {
  return createWarnAreas(viewer, {
    key: 'dwd', url: '/api/warnings/dwd', every: 5 * 60_000,
    color: (w) => w.color ?? DWD_LEVEL_COLORS[w.level] ?? DWD_LEVEL_COLORS[1],
    label: (w) => `${cap(w.event)}${w.area !== 'land' ? ` (${w.kind})` : ''}`,
    info: (w) => ({
      kind: tr('DWD-WARNUNG', 'DWD WARNING'),
      title: w.headline || cap(w.event),
      subtitle: `${tr('Stufe', 'Level')} ${w.level} · ${w.levelText}`,
      alert: w.level >= 3 ? w.levelText.toUpperCase() : null,
      rows: [
        [tr('Ereignis', 'Event'), cap(w.event)],
        [tr('Stufe', 'Level'), tr(`${w.level} von 4 · ${w.levelText}`, `${w.level} of 4 · ${w.levelText}`)],
        [tr('Gültig ab', 'Valid from'), fmtTime(w.onset)],
        [tr('Gültig bis', 'Valid until'), fmtTime(w.expires)],
        ...(w.value ? [[tr('Wert', 'Value'), w.value]] : []),
        [tr('Ausgegeben', 'Issued'), w.sent ? `${fmtTime(w.sent)} (${fmtAge(Date.now() - w.sent)})` : '–'],
        ...(w.area !== 'land' ? [[tr('Gebiet', 'Area'), w.kind]] : []),
      ],
      note: [w.text, w.instruction].filter(Boolean).join('\n\n') || null,
      link: 'https://www.dwd.de/DE/wetter/warnungen_gemeinden/warnWetter_node.html',
    }),
  });
}

export function createNinaWarnings(viewer) {
  return createWarnAreas(viewer, {
    key: 'nina', url: '/api/warnings/nina', every: 3 * 60_000,
    color: (w) => w.color,
    label: (w) => w.title,
    info: (w) => ({
      kind: `${tr('WARNUNG', 'ALERT')} · ${w.srcName.toUpperCase()}`,
      title: w.title,
      subtitle: [w.event, w.sender].filter(Boolean).join(' · '),
      alert: w.level >= 3 ? (w.level === 4 ? tr('EXTREME GEFAHR', 'EXTREME DANGER') : tr('HOHE GEFAHR', 'HIGH DANGER')) : null,
      rows: [
        [tr('Warnsystem', 'Warning system'), w.srcName],
        [tr('Schwere', 'Severity'), { 1: tr('gering', 'minor'), 2: tr('mittel', 'moderate'), 3: tr('hoch', 'severe'), 4: tr('extrem', 'extreme') }[w.level]],
        [tr('Seit', 'Since'), w.start ? `${fmtTime(w.start)} (${fmtAge(Date.now() - w.start)})` : '–'],
        ...(w.expires ? [[tr('Gültig bis', 'Valid until'), fmtTime(w.expires)]] : []),
        ...(w.areas?.length ? [[tr('Gebiet', 'Area'), w.areas.join(', ')]] : []),
        ...(w.update ? [[tr('Stand', 'As of'), tr('aktualisierte Meldung', 'updated alert')]] : []),
      ],
      note: [w.text, w.instruction && `${tr('Was tun', 'What to do')}: ${w.instruction}`].filter(Boolean).join('\n\n') || null,
      link: w.web ?? 'https://warnung.bund.de/meldungen',
    }),
  });
}
