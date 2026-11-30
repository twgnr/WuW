// Satelliten aus CelesTrak-Bahndaten (OMM), Bahnberechnung im Browser mit SGP4.
import { C, RAD, api, store, clock, destination } from '../util.js';

import { SAT_GROUP_COLORS as GROUP_COLORS } from '../constants.js';
import { tr, num, LOCALE } from '../../i18n.js';

// sgp4: { json2satrec, propagate, gstime, eciToEcf, … } aus satellite.js (siehe engine.js).
export function createSatellites(viewer, groupNames, sgp4) {
  const { json2satrec, propagate, gstime, eciToEcf, ecfToLookAngles, sunPos, shadowFraction, jday } = sgp4;
  const scene = viewer.scene;
  const points = scene.primitives.add(new C.PointPrimitiveCollection());
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const lines = scene.primitives.add(new C.PolylineCollection());
  const sats = new Map(); // NORAD-Nummer -> Satellit
  const groups = new Map(); // Gruppe -> { loaded, loading, ids, error }
  const state = { on: true, active: new Set(store.get('satGroups', ['stations', 'visual', 'gps-ops'])), error: null };
  let cursor = 0;
  let list = [];
  let orbit = null;

  const scratch = new C.Cartesian3();

  function ecef(s, date, gmst, out) {
    const pv = propagate(s.rec, date);
    if (!pv || !pv.position || typeof pv.position === 'boolean') return null;
    const e = eciToEcf(pv.position, gmst);
    const r = C.Cartesian3.fromElements(e.x * 1000, e.y * 1000, e.z * 1000, out);
    if (pv.velocity) {
      const v = pv.velocity;
      s.speed = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z); // km/s
    }
    return r;
  }

  async function loadGroup(g) {
    const entry = groups.get(g) ?? { loaded: false, loading: false, ids: [], error: null };
    groups.set(g, entry);
    if (entry.loaded || entry.loading) return;
    entry.loading = true;
    try {
      const d = await api(`/api/sats?group=${encodeURIComponent(g)}`);
      const color = C.Color.fromCssColorString(GROUP_COLORS[g] ?? '#ffffff');
      const iNorad = d.keys.indexOf('NORAD_CAT_ID');
      for (const row of d.rows) {
        const t = { name: row[0] };
        const norad = String(row[1 + iNorad]);
        if (sats.has(norad)) { sats.get(norad).groups.add(g); entry.ids.push(norad); continue; }
        let rec;
        // Bahnelemente als OMM (auch Katalognummern ab 100000, die es als TLE nicht gibt)
        try { rec = json2satrec(Object.fromEntries(d.keys.map((k, i) => [k, row[1 + i]]))); } catch { continue; }
        if (rec.error) continue;
        const s = {
          id: norad, name: t.name, rec, groups: new Set([g]), color,
          periodMin: (2 * Math.PI) / rec.no,
          incl: rec.inclo / RAD,
          pt: points.add({
            position: C.Cartesian3.ZERO, color, pixelSize: g === 'stations' ? 7 : g === 'starlink' || g === 'oneweb' ? 2.5 : 4,
            outlineColor: C.Color.BLACK.withAlpha(0.6), outlineWidth: 1,
            scaleByDistance: new C.NearFarScalar(1e6, 1.6, 4e7, 0.8),
            id: { layer: 'sats', id: norad },
          }),
          lb: null,
        };
        if (g === 'stations') {
          s.lb = labels.add({
            text: t.name, font: '11px "Cascadia Mono", Consolas, monospace', fillColor: color,
            outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new C.Cartesian2(10, 0), horizontalOrigin: C.HorizontalOrigin.LEFT,
            position: C.Cartesian3.ZERO, id: { layer: 'sats', id: norad },
          });
        }
        sats.set(norad, s);
        entry.ids.push(norad);
      }
      entry.loaded = true;
      entry.error = null;
    } catch (err) {
      entry.error = err.message;
      state.error = `${g}: ${err.message}`;
    } finally {
      entry.loading = false;
      rebuild();
    }
  }

  function isShown(s) {
    if (!state.on) return false;
    for (const g of s.groups) if (state.active.has(g)) return true;
    return false;
  }

  function rebuild() {
    list = [];
    for (const s of sats.values()) {
      const show = isShown(s);
      s.pt.want = show; // gezeichnet wird nur vor dem Horizont (engine.js)
      if (s.lb) s.lb.want = show;
      if (show) list.push(s);
    }
    // Neu sichtbare sofort berechnen, sonst stehen sie kurz im Erdmittelpunkt.
    updateBatch(list.length);
  }

  function updateBatch(n) {
    if (!list.length) return;
    const date = new Date(clock.now());
    const gmst = gstime(date);
    for (let i = 0; i < n; i++) {
      cursor = (cursor + 1) % list.length;
      const s = list[cursor];
      const p = ecef(s, date, gmst, scratch);
      if (!p) { s.pt.want = false; if (s.lb) s.lb.want = false; continue; }
      s.pt.position = p;
      if (s.lb) s.lb.position = p;
      s.lastPos = C.Cartesian3.clone(p, s.lastPos);
    }
  }

  function tick() {
    // Pro Bild nur einen Teil berechnen: bei vielen Tausend Satelliten bleibt die Bildrate stabil.
    updateBatch(Math.min(list.length, Math.max(60, Math.ceil(list.length / 20)), 900));
    if (orbit) {
      const s = sats.get(orbit.id);
      if (s?.lastPos) {
        const carto = C.Cartographic.fromCartesian(s.lastPos);
        if (carto) {
          orbit.nadir.positions = [s.lastPos, C.Cartesian3.fromRadians(carto.longitude, carto.latitude, 0)];
          // Sichtbereich: Kreis am Boden, von dem aus der Satellit über dem Horizont steht.
          if (Date.now() - orbit.lastFoot > 1000) {
            orbit.lastFoot = Date.now();
            orbit.foot.positions = footprint(carto.latitude / RAD, carto.longitude / RAD, carto.height);
          }
        }
      }
      if (Math.abs(clock.now() - orbit.built) > 30_000) drawOrbit(orbit.id);
    }
  }

  // Bodenkreis, innerhalb dessen der Satellit über dem Horizont steht (Erdwinkel acos(R/(R+h))).
  function footprint(lat, lon, h) {
    const R = 6_371_000;
    const dist = R * Math.acos(R / (R + Math.max(0, h)));
    const pts = [];
    for (let a = 0; a <= 360; a += 5) {
      const [la, lo] = destination(lat, lon, a, dist);
      pts.push(C.Cartesian3.fromDegrees(lo, la, 2000));
    }
    return pts;
  }

  function drawOrbit(id) {
    clearOrbit();
    const s = sats.get(id);
    if (!s) return;
    const now = clock.now();
    const span = Math.min(s.periodMin, 1440) * 60_000;
    const pts = [];
    const ground = [[]];
    const steps = 240;
    let prevLon = null;
    for (let i = 0; i <= steps; i++) {
      const d = new Date(now - span * 0.15 + (span * i) / steps);
      const p = ecef(s, d, gstime(d), new C.Cartesian3());
      if (!p) continue;
      pts.push(p);
      // Bodenspur: Punkt unter dem Satelliten; an der Datumsgrenze neu ansetzen.
      const c = C.Cartographic.fromCartesian(p);
      if (!c) continue;
      const lonDeg = c.longitude / RAD;
      if (prevLon != null && Math.abs(lonDeg - prevLon) > 180) ground.push([]);
      prevLon = lonDeg;
      ground.at(-1).push(C.Cartesian3.fromRadians(c.longitude, c.latitude, 2000));
    }
    const col = s.color;
    const path = lines.add({
      positions: pts, width: 2,
      material: C.Material.fromType('PolylineGlow', { color: col.withAlpha(0.9), glowPower: 0.18 }),
    });
    const nadir = lines.add({
      positions: [C.Cartesian3.ZERO, C.Cartesian3.ZERO], width: 1,
      material: C.Material.fromType('PolylineDash', { color: col.withAlpha(0.7), dashLength: 12 }),
    });
    const track = ground.filter((g) => g.length > 1).map((g) => lines.add({
      positions: g, width: 1.5, material: C.Material.fromType('PolylineDash', { color: col.withAlpha(0.55), dashLength: 8 }),
    }));
    const foot = lines.add({ positions: [C.Cartesian3.ZERO, C.Cartesian3.UNIT_X], width: 1.5, material: C.Material.fromType('Color', { color: col.withAlpha(0.6) }) });
    orbit = { id, path, nadir, track, foot, lastFoot: 0, built: now };
  }

  function clearOrbit() {
    if (!orbit) return;
    for (const l of [orbit.path, orbit.nadir, orbit.foot, ...orbit.track]) lines.remove(l);
    orbit = null;
  }

  // Überflüge über einem Beobachter in den nächsten Tagen. Sichtbar ist ein Überflug, wenn der
  // Satellit im Sonnenlicht steht, während es beim Beobachter dunkel ist (Sonne unter −6°).
  function passes(id, lat, lon, days = 4) {
    const s = sats.get(id);
    if (!s) return [];
    const obs = { latitude: lat * RAD, longitude: lon * RAD, height: 0 };
    const look = (t) => {
      const d = new Date(t);
      const pv = propagate(s.rec, d);
      if (!pv?.position || typeof pv.position === 'boolean') return null;
      const gmst = gstime(d);
      const la = ecfToLookAngles(obs, eciToEcf(pv.position, gmst));
      return { el: la.elevation / RAD, az: la.azimuth / RAD, eci: pv.position, gmst, d };
    };
    const sunlit = (p) => {
      const sun = sunPos(jday(p.d)).rsun;
      if (shadowFraction(sun, p.eci) > 0.5) return false;
      const AU = 149_597_870.7;
      const sunEcf = eciToEcf({ x: sun.x * AU, y: sun.y * AU, z: sun.z * AU }, p.gmst);
      return ecfToLookAngles(obs, sunEcf).elevation / RAD < -6; // Beobachter im Dunkeln
    };
    const out = [];
    const start = clock.now(), end = start + days * 86400_000;
    let cur = null;
    for (let t = start; t <= end; t += 20_000) {
      const p = look(t);
      if (!p) break;
      if (p.el > 0) {
        if (!cur) cur = { start: t, startAz: p.az, max: p, visible: false };
        if (p.el > cur.max.el) cur.max = p;
        if (!cur.visible && p.el > 10 && sunlit(p)) cur.visible = true;
      } else if (cur) {
        cur.end = t; cur.endAz = p.az;
        if (cur.max.el >= 10) out.push(cur);
        cur = null;
        if (out.length >= 12) break;
      }
    }
    return out.map((x) => ({ start: x.start, end: x.end, maxEl: Math.round(x.max.el), maxAt: x.max.d.getTime(), startAz: Math.round(x.startAz), endAz: Math.round(x.endAz), visible: x.visible }));
  }

  function setGroup(g, on) {
    if (on) state.active.add(g); else state.active.delete(g);
    store.set('satGroups', [...state.active]);
    if (on && !groups.get(g)?.loaded) loadGroup(g); else rebuild();
  }

  function start() {
    for (const g of state.active) loadGroup(g);
  }

  return {
    key: 'sats',
    cull: [points, labels],
    groupNames,
    colors: GROUP_COLORS,
    start, tick, setGroup,
    stop() {},
    get state() { return state; },
    groupStatus: (g) => groups.get(g),
    setVisible(on) { state.on = on; rebuild(); if (!on) clearOrbit(); },
    get count() { return list.length; },
    select(id) { if (id) drawOrbit(id); else clearOrbit(); },
    passes,
    /** Alle Positionen sofort neu berechnen (nach einem Zeitsprung in der Zeitreise). */
    refresh() { updateBatch(list.length); if (orbit) drawOrbit(orbit.id); },
    position: (id) => sats.get(id)?.lastPos ?? null,
    info(id) {
      const s = sats.get(id);
      if (!s?.lastPos) return null;
      const carto = C.Cartographic.fromCartesian(s.lastPos);
      const alt = carto.height / 1000;
      const kind = alt > 30000 ? 'GEO' : alt > 2000 ? 'MEO' : 'LEO';
      return {
        kind: tr('SATELLIT', 'SATELLITE'),
        title: s.name,
        subtitle: `NORAD ${s.id} · ${[...s.groups].map((g) => groupNames[g] ?? g).join(', ')}`,
        rows: [
          [tr('Bahn', 'Orbit'), kind],
          [tr('Höhe', 'Altitude'), `${Math.round(alt).toLocaleString(LOCALE)} km`],
          [tr('Geschw.', 'Speed'), s.speed ? `${num(s.speed, 2)} km/s` : '–'],
          [tr('Umlaufzeit', 'Period'), `${num(s.periodMin, 1)} min`],
          [tr('Inklination', 'Inclination'), `${num(s.incl, 2)}°`],
          [tr('Subpunkt', 'Subpoint'), `${(carto.latitude / RAD).toFixed(3)}, ${(carto.longitude / RAD).toFixed(3)}`],
          [tr('Bahndaten-Epoche', 'Element epoch'), epochText(s.rec)],
        ],
        position: s.lastPos,
        passes: true,
      };
    },
    *objects() {
      for (const s of list) {
        if (!s.pt.show || !s.lastPos) continue;
        yield { layer: 'sats', id: s.id, label: s.name, sub: 'SAT', cls: 'sat', position: s.lastPos };
      }
    },
    search(q) {
      const u = q.toUpperCase();
      const out = [];
      for (const s of sats.values()) {
        if (s.name.toUpperCase().includes(u) || s.id === q.trim()) {
          out.push({ layer: 'sats', id: s.id, label: s.name, sub: `${tr('Satellit', 'Satellite')} · NORAD ${s.id}` });
          if (out.length >= 8) break;
        }
      }
      return out;
    },
  };
}

function epochText(rec) {
  const yr = rec.epochyr < 57 ? 2000 + rec.epochyr : 1900 + rec.epochyr;
  const d = new Date(Date.UTC(yr, 0, 1) + (rec.epochdays - 1) * 86400_000);
  return d.toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC';
}
