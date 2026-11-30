// Zeitreise-Ebene: zeigt Flüge, Militärflüge und Schiffe aus der Aufzeichnung des Servers
// (lib/server/history.js) zu einem beliebigen Zeitpunkt.
//
// Weltweite Flüge kommen je nach OpenSky-Zugang alle 4–20 Minuten. Zwischen zwei Schnappschüssen
// wird jede Position aus beiden Meldungen gemittelt (gewichtet nach der Zeit); fehlt die spätere
// Meldung, wird mit Kurs und Geschwindigkeit fortgeschrieben. Militär und Schiffe kommen aus dem
// letzten Schnappschuss vor dem Zeitpunkt und werden ebenso fortgeschrieben.
import { C, RAD, FT, KT, api, deadReckon, fmtAge } from '../util.js';
import { planeIcon, shipIcon } from '../icons.js';
import { tr, LOCALE } from '../../i18n.js';

const MAX_GAP = 45 * 60_000; // längere Lücken nicht überbrücken
const COAST = 20 * 60_000; // so lange ohne neue Meldung weiterzeigen
const RENDER_MS = 120;

function lerpAngle(a, b, k) {
  const d = ((((b - a) % 360) + 540) % 360) - 180;
  return a + d * k;
}

export function createReplay(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const icons = { civil: planeIcon('#5fe3ff'), mil: planeIcon('#ff8a3d'), emg: planeIcon('#ff3355'), ship: shipIcon('#6dff9a') };
  const frames = new Map(); // Zeit -> Schnappschuss (geladen) | Promise
  const items = new Map(); // Kennung -> { bb, d }
  const state = { on: false, index: [], loading: false, error: null, civil: true, mil: true, ships: true };
  let T = 0;
  let lastRender = 0;
  let pair = null; // { a, b, mil } – geladene Schnappschüsse für den Zeitpunkt

  function load(t) {
    if (frames.has(t)) return frames.get(t);
    const p = api(`/api/history/frame?t=${t}`).then((f) => {
      // Flüge nach Kennung, damit der spätere Schnappschuss schnell gefunden wird
      f.byId = new Map((f.flights ?? []).map((r) => [r[0], r]));
      frames.set(t, f);
      // Speicher begrenzen: nur die nächsten Schnappschüsse behalten
      if (frames.size > 8) {
        const far = [...frames.keys()].filter((k) => !(frames.get(k) instanceof Promise)).sort((x, y) => Math.abs(x - T) - Math.abs(y - T)).slice(8);
        for (const k of far) frames.delete(k);
      }
      return f;
    }).catch((err) => { frames.delete(t); throw err; });
    frames.set(t, p);
    return p;
  }

  // Schnappschüsse für den Zeitpunkt bestimmen und laden: Flüge vor/nach t, Militär und Schiffe vor t.
  let prepTicket = 0;
  let inflight = 0; // laufende Ladevorgänge (state.loading, solange einer läuft)
  async function prepare(t) {
    // Ein älterer, langsamerer Aufruf darf die Schnappschüsse eines neueren nicht überschreiben
    const my = ++prepTicket;
    const withFlights = state.index.filter(([, f]) => f).map(([x]) => x);
    const a = withFlights.filter((x) => x <= t).at(-1) ?? null;
    const b = withFlights.find((x) => x > t) ?? null;
    const m = state.index.map(([x]) => x).filter((x) => x <= t).at(-1) ?? state.index[0]?.[0] ?? null;
    const want = [a, b, m].filter((x) => x != null);
    const ready = want.every((x) => frames.has(x) && !(frames.get(x) instanceof Promise));
    if (!ready) {
      state.loading = true;
      inflight++;
      let err = null;
      try { await Promise.all(want.map(load)); } catch (e) { err = e; }
      inflight--;
      state.loading = inflight > 0;
      if (my !== prepTicket) return;
      state.error = err ? err.message : null;
    }
    const get = (x) => (x == null ? null : frames.get(x));
    pair = { a: get(a), b: get(b) && b - a <= MAX_GAP ? get(b) : null, m: get(m) };
  }

  function place(key, kind, lat, lon, h, hdg, d) {
    let it = items.get(key);
    if (!it) {
      it = { bb: bbs.add({ image: icons[kind], position: C.Cartesian3.ZERO, alignedAxis: C.Cartesian3.UNIT_Z, scaleByDistance: kind === 'ship' ? new C.NearFarScalar(2e4, 0.9, 3e6, 0.35) : new C.NearFarScalar(5e4, 0.75, 1.2e7, 0.32), id: { layer: 'replay', id: key } }) };
      items.set(key, it);
    }
    if (it.kind !== kind) { it.kind = kind; it.bb.image = icons[kind]; }
    it.d = d;
    it.lat = lat; it.lon = lon; it.h = h;
    it.bb.position = C.Cartesian3.fromDegrees(lon, lat, h);
    it.bb.rotation = -(hdg ?? 0) * RAD;
    it.bb.want = true;
    it.seen = true;
  }

  function render() {
    if (!pair) return;
    for (const it of items.values()) it.seen = false;
    const { a, b, m } = pair;
    const emg = (sq) => ['7500', '7600', '7700'].includes(sq);
    // Weltweite Flüge: ICAO, Rufzeichen, Breite, Länge, Höhe ft, Geschw. kt, Kurs, Steigrate, Squawk, Zeit (s), Land
    if (a?.flights && state.civil) {
      for (const r of a.flights) {
        const ta = r[9] * 1000;
        if (T < ta - 60_000) continue;
        const rb = b?.byId.get(r[0]);
        let lat, lon, alt, trk;
        if (rb && rb[9] * 1000 > ta) {
          const tb = rb[9] * 1000;
          const k = Math.max(0, Math.min(1, (T - ta) / (tb - ta)));
          lat = r[2] + (rb[2] - r[2]) * k;
          const dLon = ((((rb[3] - r[3]) % 360) + 540) % 360) - 180;
          lon = ((r[3] + dLon * k + 540) % 360) - 180;
          alt = (r[4] ?? 0) + ((rb[4] ?? r[4] ?? 0) - (r[4] ?? 0)) * k;
          trk = lerpAngle(r[6] ?? 0, rb[6] ?? r[6] ?? 0, k);
        } else {
          if (T - ta > COAST) continue; // gelandet oder außer Reichweite
          [lat, lon] = r[5] > 30 && r[6] != null ? deadReckon(r[2], r[3], r[6], r[5] * KT, (T - ta) / 1000) : [r[2], r[3]];
          alt = r[4] ?? 0; trk = r[6];
        }
        place(r[0], emg(r[8]) ? 'emg' : 'civil', lat, lon, Math.max(0, alt * FT), trk, { kind: 'flight', r, src: tr('OpenSky (Aufzeichnung)', 'OpenSky (recording)') });
      }
    }
    // Militär: ICAO, Rufzeichen, Breite, Länge, Höhe, Geschw., Kurs, Steigrate, Squawk, Zeit (s), Typ, Kennzeichen
    if (m && state.mil) {
      for (const r of m.mil ?? []) {
        const ta = r[9] * 1000;
        if (T - ta > COAST || T < ta - 60_000) continue;
        const [lat, lon] = r[5] > 30 && r[6] != null ? deadReckon(r[2], r[3], r[6], r[5] * KT, (T - ta) / 1000) : [r[2], r[3]];
        place(r[0], emg(r[8]) ? 'emg' : 'mil', lat, lon, Math.max(0, (r[4] ?? 0) * FT), r[6], { kind: 'mil', r, src: tr('adsb.fi/adsb.lol (Aufzeichnung)', 'adsb.fi/adsb.lol (recording)') });
      }
    }
    // Schiffe: MMSI, Name, Breite, Länge, Fahrt kn, Kurs, Steuerkurs, Typ, Zeit (s)
    if (m && state.ships) {
      for (const r of m.ships ?? []) {
        const ta = r[8] * 1000;
        if (T - ta > 60 * 60_000) continue;
        const [lat, lon] = r[4] > 0.5 && r[5] != null ? deadReckon(r[2], r[3], r[5], r[4] * KT, Math.min(1800, Math.max(0, (T - ta) / 1000))) : [r[2], r[3]];
        place(`s${r[0]}`, 'ship', lat, lon, 0, r[6] ?? r[5], { kind: 'ship', r, src: tr('AISStream (Aufzeichnung)', 'AISStream (recording)') });
      }
    }
    for (const [k, it] of items) {
      if (it.seen) continue;
      bbs.remove(it.bb);
      items.delete(k);
    }
  }

  return {
    key: 'replay',
    cull: [bbs],
    start() {},
    stop() {},
    tick(now) {
      if (!state.on || now - lastRender < RENDER_MS) return;
      lastRender = now;
      render();
    },
    get state() { return state; },
    setVisible() {},
    get count() { return items.size; },
    /** Liste der Schnappschüsse [Zeit, mit Flügen] vom Server; null gibt den Speicher frei. */
    setIndex(index) {
      state.index = index ?? [];
      if (!index) frames.clear();
    },
    /** Anzeige der Aufzeichnung ein- oder ausschalten. */
    activate(on) {
      state.on = on;
      if (!on) { bbs.removeAll(); items.clear(); pair = null; }
    },
    /** Zeitpunkt setzen; lädt bei Bedarf die passenden Schnappschüsse nach. Gezeichnet wird in tick(). */
    async seek(t) {
      T = t;
      await prepare(t);
      lastRender = 0;
    },
    setFilter(kind, on) { state[kind] = on; },
    position: (id) => items.get(id)?.bb.position ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const { kind, r, src } = it.d;
      const at = new Date(T).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'medium' });
      if (kind === 'ship') {
        return {
          kind: tr('SCHIFF · AUFZEICHNUNG', 'SHIP · RECORDING'), title: r[1] ?? `MMSI ${r[0]}`, subtitle: `${tr('Stand', 'As of')} ${at}`,
          rows: [['MMSI', String(r[0])], [tr('Fahrt', 'Speed'), r[4] != null ? `${r[4]} kn` : '–'], [tr('Kurs', 'Heading'), r[5] != null ? `${Math.round(r[5])}°` : '–'],
            [tr('Letzte Meldung', 'Last report'), tr(`${fmtAge(T - r[8] * 1000).replace('vor ', '')} zuvor`, `${fmtAge(T - r[8] * 1000).replace(' ago', '')} earlier`)], ['Position', `${it.lat.toFixed(4)}, ${it.lon.toFixed(4)}`], [tr('Quelle', 'Source'), src]],
          position: it.bb.position,
        };
      }
      return {
        kind: kind === 'mil' ? tr('MIL-FLUG · AUFZEICHNUNG', 'MIL FLIGHT · RECORDING') : tr('FLUG · AUFZEICHNUNG', 'FLIGHT · RECORDING'),
        title: r[1] ?? r[0].toUpperCase(), subtitle: kind === 'mil' ? [r[10], r[11]].filter(Boolean).join(' · ') || tr('Militär', 'Military') : r[10] ? `${tr('Registriert in', 'Registered in')}: ${r[10]}` : `${tr('Stand', 'As of')} ${at}`,
        rows: [
          [tr('Zeitpunkt', 'Time'), at],
          [tr('ICAO-Adresse', 'ICAO address'), r[0].toUpperCase()],
          [tr('Höhe', 'Altitude'), r[4] != null ? `${Math.round(it.h / FT).toLocaleString(LOCALE)} ft` : '–'],
          [tr('Geschw.', 'Speed'), r[5] != null ? `${Math.round(r[5])} kt · ${Math.round(r[5] * 1.852)} km/h` : '–'],
          ['Squawk', r[8] ?? '–'],
          ['Position', `${it.lat.toFixed(4)}, ${it.lon.toFixed(4)}`],
          [tr('Quelle', 'Source'), src],
        ],
        alert: ['7500', '7600', '7700'].includes(r[8]) ? `SQUAWK ${r[8]}` : null,
        position: it.bb.position,
      };
    },
    *objects() {
      for (const [id, it] of items) {
        if (!it.bb.show) continue;
        yield { layer: 'replay', id, label: it.d.r[1] ?? String(it.d.r[0]), sub: tr('Aufzeichnung', 'Recording'), cls: it.d.kind === 'ship' ? 'ship' : it.d.kind === 'mil' ? 'mil' : 'civil', position: it.bb.position };
      }
    },
    search(q) {
      const u = q.toUpperCase();
      const out = [];
      for (const [id, it] of items) {
        if (String(it.d.r[1] ?? '').toUpperCase().includes(u)) {
          out.push({ layer: 'replay', id, label: it.d.r[1], sub: tr('Aufzeichnung', 'Recording') });
          if (out.length >= 8) break;
        }
      }
      return out;
    },
  };
}
