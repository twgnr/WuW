// Live-Schiffe (AIS) aus dem Serverspeicher: Ostsee um Finnland immer (Digitraffic), weltweit mit
// AISSTREAM_API_KEY.
import { C, RAD, KT, api, deadReckon, fmtAge, debounce } from '../util.js';
import { shipIcon, dotIcon } from '../icons.js';
import { flagState } from '../mid.js';
import { countryName } from '../icao.js';
import { tr, num } from '../../i18n.js';

// AIS-Schiffstypen grob gruppiert (ITU-R M.1371).
function shipClass(type) {
  if (type >= 70 && type < 80) return [tr('Frachter', 'Cargo'), '#6dff9a'];
  if (type >= 80 && type < 90) return ['Tanker', '#ff6b6b'];
  if (type >= 60 && type < 70) return [tr('Passagierschiff', 'Passenger'), '#4dabff'];
  if (type === 30) return [tr('Fischerei', 'Fishing'), '#ffd43b'];
  if (type === 35) return [tr('Militär', 'Military ops'), '#ff922b'];
  if (type === 36 || type === 37) return [tr('Sport/Segel', 'Sailing/Pleasure craft'), '#e599f7'];
  if (type >= 50 && type < 60) return [tr('Sonderfahrzeug', 'Special craft'), '#ced4da'];
  return [tr('Schiff', 'Vessel'), '#a9e34b'];
}

const NAV = tr(['in Fahrt (Motor)', 'vor Anker', 'manövrierunfähig', 'eingeschränkt manövrierfähig', 'tiefgangbehindert',
  'festgemacht', 'auf Grund', 'beim Fischen', 'unter Segeln'],
['under way using engine', 'at anchor', 'not under command', 'restricted maneuverability', 'constrained by draft',
  'moored', 'aground', 'engaged in fishing', 'under way sailing']);

export function createShips(viewer, enabled) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const items = new Map();
  const state = { on: enabled, enabled, error: enabled ? null : tr('AISSTREAM_API_KEY fehlt', 'AISSTREAM_API_KEY missing'), tooFar: false, suspended: false };
  // Kriegs- und Behördenschiffe weltweit (auch aus großer Höhe sichtbar), für das Militär-Panel
  let naval = [];
  const navalIds = new Set();
  async function pollNaval() {
    if (!state.enabled) return;
    try {
      naval = await api('/api/ships/naval');
      navalIds.clear();
      for (const s of naval) navalIds.add(s.id);
    } catch { /* nächster Versuch */ }
  }
  const scratch = new C.Cartesian3();

  async function poll() {
    if (!state.on || !state.enabled) return;
    const h = viewer.camera.positionCartographic.height;
    state.tooFar = h > 4_000_000;
    const rect = state.tooFar ? null : viewer.camera.computeViewRectangle(scene.globe.ellipsoid);
    if (!state.tooFar && !rect) return;
    try {
      // Aus großer Höhe nur die Marineschiffe, sonst alle im Ausschnitt
      const list = state.tooFar ? naval : await api(`/api/ships?bbox=${[rect.west, rect.south, rect.east, rect.north].map((v) => (v / RAD).toFixed(3)).join(',')}`);
      if (!state.on) return; // während des Abrufs ausgeschaltet – nichts wieder hinzufügen
      const seen = new Set();
      for (const s of list) {
        seen.add(s.id);
        let it = items.get(s.id);
        const [cls, color] = navalIds.has(s.id) && s.type !== 35 ? [tr('Marine / Behörde', 'Navy / Government'), '#ff922b'] : shipClass(s.type);
        const moving = (s.sog ?? 0) > 0.5;
        const image = moving ? shipIcon(color) : dotIcon(color, 10);
        if (!it) {
          it = { s, bb: bbs.add({ position: C.Cartesian3.fromDegrees(s.lon, s.lat), image, alignedAxis: C.Cartesian3.UNIT_Z, scaleByDistance: new C.NearFarScalar(2e4, 0.9, 3e6, 0.35), id: { layer: 'ships', id: String(s.id) } }) };
          items.set(s.id, it);
        }
        it.s = s; it.cls = cls; it.bb.image = image;
        it.bb.rotation = -((s.hdg ?? s.cog ?? 0) * RAD);
        it.bb.want = state.on && !state.suspended; // gezeichnet wird nur vor dem Horizont (engine.js)
      }
      for (const [id, it] of items) if (!seen.has(id)) { bbs.remove(it.bb); items.delete(id); }
      state.error = null;
    } catch (err) {
      state.error = err.message;
    }
  }

  function clear() { bbs.removeAll(); items.clear(); }

  function geo(s) {
    if (!s.t || !(s.sog > 0.5) || s.cog == null) return [s.lat, s.lon];
    return deadReckon(s.lat, s.lon, s.cog, s.sog * KT, Math.min(600, (Date.now() - s.t) / 1000));
  }

  let last = 0;
  function tick(now) {
    if (!state.on || now - last < 250) return;
    last = now;
    for (const it of items.values()) {
      const [lat, lon] = geo(it.s);
      it.bb.position = C.Cartesian3.fromDegrees(lon, lat, 0, undefined, scratch);
    }
  }

  const pollSoon = debounce(poll, 800);
  viewer.camera.moveEnd.addEventListener(pollSoon);

  return {
    key: 'ships',
    cull: [bbs],
    start() {
      if (!state.enabled) return;
      pollNaval().then(poll);
      state.timer = setInterval(poll, 10_000);
      state.navalTimer = setInterval(pollNaval, 60_000);
    },
    stop() { clearInterval(state.timer); clearInterval(state.navalTimer); },
    /** Marineschiffe nach Flaggenstaat (Militär-Panel). */
    navalSummary() {
      const by = new Map();
      for (const s of naval) {
        const cc = flagState(s.id);
        const c = by.get(cc ?? '??') ?? { cc, name: cc ? countryName(cc) : tr('Flagge unbekannt', 'Flag unknown'), n: 0, list: [] };
        c.n++;
        c.list.push({ id: String(s.id), name: s.name ?? `MMSI ${s.id}`, sog: s.sog ?? null });
        by.set(cc ?? '??', c);
      }
      return { enabled: state.enabled, total: naval.length, byCountry: [...by.values()].sort((a, b) => b.n - a.n) };
    },
    tick,
    get state() { return state; },
    setVisible(on) { state.on = on && state.enabled; if (!state.on) clear(); else poll(); },
    /** Zeitreise: Live-Schiffe ausblenden (die Aufzeichnung zeigt eigene). */
    suspend(on) { state.suspended = on; for (const it of items.values()) it.bb.want = state.on && !on; },
    get count() { return state.on ? items.size : 0; },
    position(id) {
      const it = items.get(Number(id)) ?? items.get(id);
      if (!it) return null;
      const [lat, lon] = geo(it.s);
      return C.Cartesian3.fromDegrees(lon, lat, 0);
    },
    info(id) {
      const it = items.get(Number(id)) ?? items.get(id);
      if (!it) return null;
      const s = it.s;
      const [lat, lon] = geo(s);
      return {
        kind: tr('SCHIFF', 'SHIP'),
        title: s.name ?? `MMSI ${s.id}`,
        subtitle: `${it.cls}${s.dest ? tr(` · Ziel ${s.dest}`, ` · Destination ${s.dest}`) : ''}`,
        rows: [
          [tr('Flagge', 'Flag'), flagState(s.id) ? countryName(flagState(s.id)) : '–'],
          ['MMSI', String(s.id)],
          [tr('Rufzeichen', 'Callsign'), s.callsign ?? '–'],
          [tr('Fahrt', 'Speed'), s.sog != null ? `${num(s.sog, 1)} kn` : '–'],
          [tr('Kurs', 'Heading'), s.cog != null ? `${Math.round(s.cog)}°` : '–'],
          ['Status', NAV[s.nav] ?? '–'],
          [tr('Länge', 'Length'), s.len ? `${s.len} m` : '–'],
          ['Position', `${lat.toFixed(4)}, ${lon.toFixed(4)}`],
          [tr('Letzte Meldung', 'Last report'), s.t ? fmtAge(Date.now() - s.t) : '–'],
          [tr('Quelle', 'Source'), s.src === 'digitraffic' ? 'Digitraffic (Fintraffic, CC BY 4.0)' : 'AISStream'],
        ],
        position: C.Cartesian3.fromDegrees(lon, lat, 0),
      };
    },
    *objects() {
      if (!state.on) return;
      for (const it of items.values()) yield { layer: 'ships', id: String(it.s.id), label: it.s.name ?? String(it.s.id), sub: it.cls, cls: 'ship', position: it.bb.position };
    },
    search(q) {
      const u = q.toUpperCase();
      const out = [];
      for (const it of items.values()) {
        if ((it.s.name ?? '').toUpperCase().includes(u) || String(it.s.id) === q.trim()) {
          out.push({ layer: 'ships', id: String(it.s.id), label: it.s.name ?? String(it.s.id), sub: `${tr('Schiff', 'Ship')} · ${it.cls}` });
          if (out.length >= 8) break;
        }
      }
      return out;
    },
  };
}
