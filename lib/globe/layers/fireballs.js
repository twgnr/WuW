// Feuerkugeln (sehr helle Meteore) seit 1988 aus der CNEOS-Liste der NASA/JPL: Punkt am Ort der größten
// Helligkeit, Größe nach geschätzter Aufprallenergie. Wo die Quelle die Flugrichtung kennt, zeigt eine
// kurze Leuchtspur, woher der Körper kam. Die letzten drei Monate hervorgehoben und beschriftet (CNEOS
// veröffentlicht mit Wochen bis Monaten Verzögerung), ältere als drei Jahre gedämpft.
import { C, RAD, api } from '../util.js';
import { named } from '../icons.js';
import { tr, num, LOCALE } from '../../i18n.js';

const DAY = 86400_000;
const RECENT = 90 * DAY;
const MID = 3 * 365.25 * DAY;
const HIROSHIMA_KT = 15;
const CHELYABINSK_KT = 440;
// Bekannte Ereignisse (Datum UTC) – im Titel genannt und über die Suche zu finden
const KNOWN = {
  '2013-02-15': tr('Tscheljabinsk', 'Chelyabinsk'),
  '2018-12-18': tr('Beringmeer', 'Bering Sea'),
  '2009-10-08': tr('Bone (Indonesien)', 'Bone (Indonesia)'),
};
// Farbe und Deckkraft nach Alter
const AGE = {
  recent: { color: '#fff27a', alpha: 1, streak: 0.9, name: tr('letzte 3 Monate', 'last 3 months') },
  year: { color: '#ffb347', alpha: 1, streak: 0.75, name: tr('letztes Jahr', 'last year') },
  mid: { color: '#ff8c42', alpha: 0.9, streak: 0.6, name: tr('letzte 3 Jahre', 'last 3 years') },
  old: { color: '#c98a5e', alpha: 0.55, streak: 0.35, name: tr('älter', 'older') },
};
export const FIREBALL_COLOR = AGE.year.color;

// Leuchtender Punkt mit vier Strahlen; je Farbe einmal gezeichnet (Kennung für den Textur-Atlas)
const icons = new Map();
function fireballIcon(color) {
  if (!icons.has(color)) {
    const c = document.createElement('canvas');
    c.width = c.height = 40;
    const g = c.getContext('2d');
    const glow = g.createRadialGradient(20, 20, 0, 20, 20, 18);
    glow.addColorStop(0, 'rgba(255,255,255,1)');
    glow.addColorStop(0.22, color);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow;
    g.beginPath(); g.arc(20, 20, 18, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 1.2; g.lineCap = 'round';
    g.beginPath(); g.moveTo(20, 5); g.lineTo(20, 35); g.moveTo(5, 20); g.lineTo(35, 20); g.stroke();
    g.fillStyle = '#fff'; g.strokeStyle = 'rgba(0,0,0,0.7)'; g.lineWidth = 1;
    g.beginPath(); g.arc(20, 20, 4, 0, Math.PI * 2); g.fill(); g.stroke();
    icons.set(color, named(c, `fireball:${color}`));
  }
  return icons.get(color);
}

const ageClass = (dt) => (dt <= RECENT ? 'recent' : dt <= 365.25 * DAY ? 'year' : dt <= MID ? 'mid' : 'old');
// 0,1 kt → 0,4 · 1 kt → 0,6 · 10 kt → 0,8 · 440 kt → 1,13
const sizeOf = (kt) => Math.min(1.3, Math.max(0.3, 0.4 + 0.2 * Math.log10(Math.max(kt ?? 0.05, 0.05) / 0.1)));
const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
const de = (v, d = 1) => v.toLocaleString(LOCALE, { maximumFractionDigits: d });
const COMPASS = tr(
  ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'],
  ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'],
);
const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };

function ago(dt) {
  const d = dt / DAY;
  if (d < 1) { const h = Math.max(1, Math.round(dt / 3600_000)); return tr(`vor ${h} h`, `${h} h ago`); }
  if (d < 60) { const n = Math.round(d); return tr(`vor ${n} Tagen`, `${n} days ago`); }
  if (d < 730) { const n = Math.round(d / 30.44); return tr(`vor ${n} Monaten`, `${n} months ago`); }
  const n = Math.round(d / 365.25);
  return tr(`vor ${n} Jahren`, `${n} years ago`);
}
// 37500 (Einheit 10^10 J) → „3,75 × 10¹⁴ J“
function joules(e10) {
  const [m, x] = (e10 * 1e10).toExponential(2).split('e');
  return `${num(m, 2)} × 10${String(Number(x)).replace(/./g, (ch) => SUP[ch] ?? ch)} J`;
}
const ratio = (r) => (r >= 0.8 && r <= 1.25 ? tr('etwa gleich', 'about equal') : r >= 1 ?`${de(r, r < 10 ? 1 : 0)}${tr('-fach', '×')}` : `1/${Math.round(1 / r).toLocaleString(LOCALE)}`);
function fmtLatLon(lat, lon) {
  return `${de(Math.abs(lat), 2)}° ${lat >= 0 ? 'N' : 'S'}, ${de(Math.abs(lon), 2)}° ${lon >= 0 ? tr('O', 'E') : 'W'}`;
}

// Flugrichtung aus dem erdfesten Geschwindigkeitsvektor: Kurs (wohin) und Winkel über dem Horizont
function direction(f) {
  if (f.vx == null) return null;
  const la = f.lat * RAD, lo = f.lon * RAD;
  const east = -Math.sin(lo) * f.vx + Math.cos(lo) * f.vy;
  const north = -Math.sin(la) * Math.cos(lo) * f.vx - Math.sin(la) * Math.sin(lo) * f.vy + Math.cos(la) * f.vz;
  const up = Math.cos(la) * Math.cos(lo) * f.vx + Math.cos(la) * Math.sin(lo) * f.vy + Math.sin(la) * f.vz;
  const speed = Math.hypot(east, north, up);
  if (!speed) return null;
  const heading = (Math.atan2(east, north) / RAD + 360) % 360;
  return { heading, from: (heading + 180) % 360, angle: Math.asin(Math.max(-1, Math.min(1, -up / speed))) / RAD };
}

export function createFireballs(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  // Spuren sind keine Punkte – nicht in der Horizontprüfung, die Erde verdeckt sie ohnehin (Tiefentest)
  const streaks = scene.primitives.add(new C.PolylineCollection());
  bbs.wbStatic = labels.wbStatic = true; // feste Orte (siehe util.js cullCollection)
  const items = new Map(); // id → { f, pos, bb, lb, cls, rank }
  const state = { on: false, error: null, total: 0, newest: null };
  const materials = Object.fromEntries(Object.entries(AGE).map(([k, a]) => [k, C.Material.fromType('PolylineGlow', {
    color: C.Color.fromCssColorString(a.color).withAlpha(a.streak), glowPower: 0.18, taperPower: 0.6,
  })]));
  let near = true;

  async function poll() {
    if (state.loading) return;
    state.loading = true;
    try {
      const { list } = await api('/api/fireballs');
      bbs.removeAll(); labels.removeAll(); streaks.removeAll(); items.clear();
      const now = Date.now();
      const byEnergy = [...list].sort((a, b) => (b[6] ?? 0) - (a[6] ?? 0));
      const rankOf = new Map(byEnergy.map((r, i) => [r, i + 1]));
      // Alte zuerst anlegen: Die jüngeren liegen dann obenauf
      for (const r of [...list].sort((a, b) => a[0] - b[0])) {
        const [t, lat, lon, alt, v, energy, kt, vx, vy, vz] = r;
        const f = { t, lat, lon, alt, v, energy, kt, vx, vy, vz, name: KNOWN[dayKey(t)] ?? null };
        const id = String(t);
        const cls = ageClass(now - t);
        const a = AGE[cls];
        const pos = C.Cartesian3.fromDegrees(lon, lat, (alt ?? 0) * 1000);
        const size = sizeOf(kt) * (cls === 'old' ? 0.8 : 1);
        const it = {
          f, pos, cls, rank: rankOf.get(r), dir: direction(f),
          bb: bbs.add({
            position: pos, image: fireballIcon(a.color), scale: size, color: C.Color.WHITE.withAlpha(a.alpha),
            scaleByDistance: new C.NearFarScalar(3e5, 1.5, 2e7, 0.7), id: { layer: 'fireballs', id },
          }),
          lb: null,
        };
        // Beschriftet: jüngste Ereignisse und die großen (ab 20 kt)
        if (cls === 'recent' || (kt ?? 0) >= 20) {
          const text = cls === 'recent'
            ? `${tr('FEUERKUGEL', 'FIREBALL')} ${new Date(t).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit', timeZone: 'UTC' })}`
            : `${f.name ?? tr('Feuerkugel', 'Fireball')} ${new Date(t).getUTCFullYear()} · ${de(kt, 0)} kt`;
          it.lb = labels.add({
            position: pos, text, font: '11px "Cascadia Mono", Consolas, monospace',
            fillColor: C.Color.fromCssColorString(a.color), outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new C.Cartesian2(12, -10), horizontalOrigin: C.HorizontalOrigin.LEFT,
            distanceDisplayCondition: new C.DistanceDisplayCondition(0, cls === 'recent' ? 2.2e7 : 1.2e7), id: { layer: 'fireballs', id },
          });
        }
        // Spur: vom Ort der größten Helligkeit rückwärts entlang der Flugbahn (60–170 km je nach Energie)
        if (vx != null) {
          const len = Math.hypot(vx, vy, vz);
          if (len > 0) {
            const L = 60_000 * (1 + Math.max(0, Math.log10(Math.max(kt ?? 0.1, 0.1) / 0.1)) / 2);
            const back = new C.Cartesian3(pos.x - (vx / len) * L, pos.y - (vy / len) * L, pos.z - (vz / len) * L);
            // taperPower: am Anfang (hoch oben) dünn auslaufend, am Leuchtpunkt voll
            streaks.add({ positions: [back, pos], width: cls === 'old' ? 4 : 6, material: materials[cls], id: { layer: 'fireballs', id } });
          }
        }
        items.set(id, it);
      }
      state.total = items.size;
      state.newest = list[0]?.[0] ?? null;
      applyVisibility();
      state.error = null;
    } catch (err) {
      state.error = err.message;
    } finally {
      state.loading = false;
    }
  }

  function applyVisibility() {
    for (const it of items.values()) {
      it.bb.want = state.on;
      if (it.lb) it.lb.want = state.on;
    }
    bbs.wbDirty = labels.wbDirty = true;
    streaks.show = state.on && near;
  }

  function title(f) {
    return `${f.name ? `${f.name} · ` : ''}${tr('Feuerkugel vom', 'Fireball of')} ${new Date(f.t).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })}`;
  }

  return {
    key: 'fireballs',
    cull: [bbs, labels],
    start() {
      if (state.on) poll();
      // CNEOS ergänzt die Liste unregelmäßig – alle 6 Stunden genügt
      state.timer = setInterval(() => { if (state.on) poll(); }, 6 * 3600_000);
    },
    stop() { clearInterval(state.timer); },
    tick() {
      // Weit draußen (Sonnensystem) blendet die Engine die Sammlungen der Ebenen aus – die Spuren hier ebenso
      const n = C.Cartesian3.magnitudeSquared(viewer.camera.positionWC) < 1e18;
      if (n !== near) { near = n; streaks.show = state.on && near; }
    },
    get state() { return state; },
    setVisible(on) {
      state.on = on;
      if (on && !items.size) poll();
      applyVisibility();
    },
    get count() { return state.on ? items.size : 0; },
    /** Ereignisse der letzten drei Monate, jüngste zuerst. */
    list: () => [...items.values()].filter((it) => it.cls === 'recent').map((it) => it.f).sort((a, b) => b.t - a.t),
    summary() {
      const year = [...items.values()].filter((it) => Date.now() - it.f.t <= 365.25 * DAY);
      const top = year.reduce((m, it) => ((it.f.kt ?? 0) > (m?.f.kt ?? -1) ? it : m), null);
      return {
        on: state.on, error: state.error, total: state.total, newest: state.newest,
        recent: [...items.values()].filter((it) => it.cls === 'recent').length, year: year.length,
        largestYear: top ? { t: top.f.t, kt: top.f.kt, id: String(top.f.t) } : null,
      };
    },
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const f = it.f;
      const dt = Date.now() - f.t;
      const rows = [
        [tr('Zeit', 'Time'), `${new Date(f.t).toLocaleString(LOCALE, { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })} UTC (${ago(dt)})`],
        [tr('Ort', 'Location'), fmtLatLon(f.lat, f.lon)],
        [tr('Höhe (hellster Punkt)', 'Altitude (peak brightness)'), f.alt != null ? `${de(f.alt)} km` : tr('unbekannt', 'unknown')],
        [tr('Geschwindigkeit', 'Speed'), f.v != null ? `${de(f.v)} km/s (${de(f.v * 3600, 0)} km/h)` : tr('unbekannt', 'unknown')],
      ];
      if (it.dir) {
        const from = COMPASS[Math.round(it.dir.from / 22.5) % 16], deg = Math.round(it.dir.from), ang = Math.round(it.dir.angle);
        rows.push([tr('Einflug', 'Entry'), tr(`aus ${from} (${deg}°), ${ang}° über dem Horizont`, `from ${from} (${deg}°), ${ang}° above the horizon`)]);
      }
      if (f.energy != null) rows.push([tr('Gestrahlte Energie', 'Radiated energy'), joules(f.energy)]);
      if (f.kt != null) {
        rows.push(
          [tr('Aufprallenergie (geschätzt)', 'Impact energy (estimated)'), `≈ ${de(f.kt, f.kt < 1 ? 3 : 1)} kt TNT`],
          [tr('Vergleich', 'Comparison'), `Hiroshima (15 kt): ${ratio(f.kt / HIROSHIMA_KT)} · ${tr('Tscheljabinsk', 'Chelyabinsk')} (440 kt): ${ratio(f.kt / CHELYABINSK_KT)}`],
          [tr('Rang', 'Rank'), tr(`Nr. ${it.rank.toLocaleString(LOCALE)} von ${state.total.toLocaleString(LOCALE)} nach Energie (seit 1988)`, `No. ${it.rank.toLocaleString(LOCALE)} of ${state.total.toLocaleString(LOCALE)} by energy (since 1988)`)],
        );
      }
      const big = (f.kt ?? 0) >= 100, mid = (f.kt ?? 0) >= 5;
      return {
        kind: tr('FEUERKUGEL', 'FIREBALL'),
        title: title(f),
        subtitle: `${f.kt != null ? `≈ ${de(f.kt, f.kt < 1 ? 2 : 0)} kt TNT · ` : ''}${AGE[it.cls].name}`,
        alert: null,
        rows,
        note: `${big ? tr('Eines der größten Ereignisse seit Beginn der Aufzeichnung. ', 'One of the largest events since records began. ') : mid ? tr('Ein ungewöhnlich starkes Ereignis – so etwas kommt etwa einmal im Jahr vor. ', 'An unusually strong event – something like this happens about once a year. ') : ''}`
          + tr('Feuerkugeln sind Meteore, die heller als die Venus leuchten; fast alle verglühen oder zerbrechen hoch in der Atmosphäre. ', 'Fireballs are meteors brighter than Venus; almost all burn up or break apart high in the atmosphere. ')
          + tr('Erfasst haben sie Sensoren der US-Regierung, meist von Satelliten aus. Die Aufprallenergie ist aus dem gestrahlten Licht geschätzt. ', 'They were detected by US government sensors, mostly from satellites. The impact energy is estimated from the radiated light. ')
          + tr('Zum Vergleich: Über Tscheljabinsk explodierte am 15.02.2013 ein etwa 20 m großer Körper mit rund 440 kt – die Druckwelle verletzte etwa 1.500 Menschen, meist durch Glassplitter. ', 'For comparison: on Feb 15, 2013, a body about 20 m across exploded over Chelyabinsk with roughly 440 kt – the blast wave injured about 1,500 people, mostly from broken glass. ')
          + tr('Quelle: NASA/JPL CNEOS, veröffentlicht mit Wochen bis Monaten Verzögerung.', 'Source: NASA/JPL CNEOS, published with a delay of weeks to months.'),
        link: 'https://cneos.jpl.nasa.gov/fireballs/',
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      // Für die Zielerfassung nur die jüngeren und die großen, sonst ballen sich Hunderte alte Punkte
      for (const [id, it] of items) {
        if (it.cls !== 'recent' && it.cls !== 'year' && (it.f.kt ?? 0) < 20) continue;
        yield { layer: 'fireballs', id, label: title(it.f), sub: `${tr('Feuerkugel', 'Fireball')} · ${it.f.kt != null ? `${de(it.f.kt, 2)} kt` : '–'}`, cls: 'event', position: it.pos };
      }
    },
    search(q) {
      const u = q.trim().toLowerCase();
      if (u.length < 3) return [];
      const all = [...items.entries()];
      let hits;
      if (/^(19|20)\d\d$/.test(u)) {
        // Jahr: die stärksten dieses Jahres
        hits = all.filter(([, it]) => String(new Date(it.f.t).getUTCFullYear()) === u).sort((a, b) => (b[1].f.kt ?? 0) - (a[1].f.kt ?? 0));
      } else if (/^(feuerkugel|meteor|bolid|fireball)/.test(u)) {
        hits = all.sort((a, b) => b[1].f.t - a[1].f.t);
      } else {
        hits = all.filter(([, it]) => it.f.name?.toLowerCase().includes(u));
      }
      return hits.slice(0, 5).map(([id, it]) => ({ layer: 'fireballs', id, label: title(it.f), sub: `${tr('Feuerkugel', 'Fireball')} · ${it.f.kt != null ? `${de(it.f.kt, 2)} kt` : '–'}` }));
    },
  };
}
