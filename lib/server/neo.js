// Erdnahe Objekte von NASA/JPL, ohne Schlüssel:
// - CNEOS Fireball API: helle Meteore (Feuerkugeln), die Sensoren der US-Regierung seit 1988 erfasst haben –
//   Ort und Höhe der größten Helligkeit, gestrahlte Energie, geschätzte Aufprallenergie, Geschwindigkeit.
// - SBDB Close-Approach Data (CAD): Vorbeiflüge von Asteroiden an der Erde, dazu die Bahnelemente der
//   Objekte aus der Small-Body Database (Feldreihenfolge wie /api/space/bodies), damit das Sonnensystem
//   auch die kleinen, frisch entdeckten zeigen kann, die nicht im großen Datensatz stehen.
import { cached, fetchWithTimeout, mark } from './sources.js';
import { L } from '../i18n-core.js';

const DAY = 86400_000;
const AU_KM = 149_597_870.7;
export const LD_AU = 384_400 / AU_KM; // mittlere Mondentfernung in AE
const r1 = (v) => Math.round(v * 10) / 10;
const r3 = (v) => Math.round(v * 1000) / 1000;
const numOrNull = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
// Zeitpunkte der CAD in TDB (Julianisches Datum); TDB läuft der UTC um etwa 69 s voraus
const jdToMs = (jd) => Math.round((jd - 2440587.5) * DAY - 69_184);
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// ───────────────────────── Feuerkugeln (CNEOS) ─────────────────────────
// Je Ereignis: [Zeit ms (UTC), Breite, Länge, Höhe km | null, Geschwindigkeit km/s | null,
//   gestrahlte Energie (10^10 J), Aufprallenergie kt TNT, vx, vy, vz (km/s, erdfest; sonst null)]
// Die Quelle gibt Breite und Länge ohne Vorzeichen mit N/S bzw. E/W an.
export function fireballs() {
  return cached('neo:fireballs', 6 * 3600_000, async () => {
    try {
      const j = await fetchWithTimeout('https://ssd-api.jpl.nasa.gov/fireball.api?req-loc=true&vel-comp=true', { timeout: 30000 });
      const f = Object.fromEntries((j.fields ?? []).map((k, i) => [k, i]));
      const list = [];
      for (const r of j.data ?? []) {
        const t = Date.parse(`${String(r[f.date]).replace(' ', 'T')}Z`);
        let lat = numOrNull(r[f.lat]), lon = numOrNull(r[f.lon]);
        if (!Number.isFinite(t) || lat == null || lon == null) continue;
        if (r[f['lat-dir']] === 'S') lat = -lat;
        if (r[f['lon-dir']] === 'W') lon = -lon;
        const alt = numOrNull(r[f.alt]), vel = numOrNull(r[f.vel]);
        const vx = numOrNull(r[f.vx]), vy = numOrNull(r[f.vy]), vz = numOrNull(r[f.vz]);
        const comp = vx != null && vy != null && vz != null;
        list.push([
          t, r3(lat), r3(lon), alt != null ? r1(alt) : null, vel != null ? r1(vel) : null,
          numOrNull(r[f.energy]), numOrNull(r[f['impact-e']]),
          comp ? r1(vx) : null, comp ? r1(vy) : null, comp ? r1(vz) : null,
        ]);
      }
      list.sort((a, b) => b[0] - a[0]);
      mark('cneos', true, L(`${list.length} Feuerkugeln, jüngste ${list[0] ? isoDay(list[0][0]) : '–'}`, `${list.length} fireballs, latest ${list[0] ? isoDay(list[0][0]) : '–'}`));
      return { t: Date.now(), list };
    } catch (err) {
      mark('cneos', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── Nahe Vorbeiflüge (CAD) ─────────────────────────

const CAD = 'https://ssd-api.jpl.nasa.gov/cad.api';
const SBDB = 'https://ssd-api.jpl.nasa.gov/sbdb_query.api';
const SB_FIELDS = 'full_name,pdes,a,e,i,om,w,ma,epoch,q,tp,H,diameter,per_y,pha,neo,class';
const num10 = (v) => (v == null || v === '' ? null : Number(Number(v).toPrecision(10)));
// Leerzeichen als %20: Die SBDB nimmt das „+“ von URLSearchParams in sb-cdata nicht an
const query = (base, params) => `${base}?${new URLSearchParams(params).toString().replace(/\+/g, '%20')}`;

function cadRows(j) {
  const f = Object.fromEntries((j.fields ?? []).map((k, i) => [k, i]));
  return (j.data ?? []).map((r) => {
    const dist = Number(r[f.dist]);
    return {
      des: r[f.des], name: String(r[f.fullname] ?? r[f.des]).trim(),
      t: jdToMs(Number(r[f.jd])), sigma: r[f.t_sigma_f] ?? null,
      dist: Number(dist.toPrecision(5)), distMin: Number(Number(r[f.dist_min]).toPrecision(4)), distMax: Number(Number(r[f.dist_max]).toPrecision(4)),
      v: r3(Number(r[f.v_rel])), h: numOrNull(r[f.h]), diameter: numOrNull(r[f.diameter]),
      moon: dist < LD_AU,
    };
  });
}

// Bahnelemente zu einer Liste von Bezeichnungen, in Paketen (sb-cdata darf höchstens 2048 Zeichen lang sein).
// Zeile wie in lib/server/space.js: [Name, 'a', a, e, i, Ω, ω, M, Epoche, tp, H, Durchmesser, Umlauf, PHA, NEO, Klasse]
async function elementsFor(designations) {
  const ok = designations.filter((d) => /^[A-Za-z0-9 /]{1,24}$/.test(d));
  const rows = [];
  for (let k = 0; k < ok.length; k += 50) {
    const cdata = JSON.stringify({ OR: ok.slice(k, k + 50).map((d) => `pdes|RE|^${d}$`) });
    const j = await fetchWithTimeout(query(SBDB, { fields: SB_FIELDS, 'full-prec': '1', 'sb-kind': 'a', 'sb-cdata': cdata }), { timeout: 60000 });
    const f = Object.fromEntries((j.fields ?? []).map((n, i) => [n, i]));
    for (const r of j.data ?? []) {
      const e = num10(r[f.e]);
      if (!(e < 1) || !(num10(r[f.a]) > 0)) continue;
      rows.push([
        String(r[f.full_name]).trim(), 'a', num10(r[f.a]), e, num10(r[f.i]), num10(r[f.om]), num10(r[f.w]), num10(r[f.ma]), num10(r[f.epoch]),
        num10(r[f.tp]), num10(r[f.H]), num10(r[f.diameter]), num10(r[f.per_y]), r[f.pha] === 'Y' ? 1 : 0, r[f.neo] === 'Y' ? 1 : 0, r[f.class] ?? null,
      ]);
    }
  }
  return rows;
}

/**
 * Vorbeiflüge an der Erde von 7 Tagen zurück bis 60 Tage voraus innerhalb 0,05 AE (knapp 20 Mondentfernungen),
 * dazu die Bahnelemente der Objekte. Die CAD wächst laufend um frisch entdeckte Objekte – alle 3 Stunden neu.
 */
export function closeApproaches() {
  return cached('neo:cad', 3 * 3600_000, async () => {
    try {
      const now = Date.now();
      const j = await fetchWithTimeout(query(CAD, {
        'date-min': isoDay(now - 7 * DAY), 'date-max': isoDay(now + 61 * DAY), 'dist-max': '0.05', fullname: 'true', diameter: 'true', sort: 'date',
      }), { timeout: 30000 });
      const list = cadRows(j).filter((a) => a.t >= now - 7 * DAY && a.t <= now + 60 * DAY);
      let rows = [], error = null;
      try {
        rows = await elementsFor([...new Set(list.map((a) => a.des))]);
      } catch (err) {
        error = L(`Bahnelemente: ${err.message}`, `Orbit elements: ${err.message}`); // die Liste bleibt trotzdem brauchbar
      }
      mark('cad', true, L(`${list.length} Vorbeiflüge (${list.filter((a) => a.moon).length} innerhalb der Mondentfernung)`, `${list.length} close approaches (${list.filter((a) => a.moon).length} within lunar distance)`));
      return { t: now, ld: LD_AU, list, rows, error };
    } catch (err) {
      mark('cad', false, err.message);
      throw err;
    }
  }, { swr: true });
}

/**
 * Künftige Erdvorbeiflüge eines Objekts bis 2200 innerhalb 0,2 AE: der nächste und der engste.
 * des: Nummer („99942“) oder vorläufige Bezeichnung („2026 WQ1“).
 */
export function nextApproach(des) {
  const clean = String(des ?? '').trim();
  if (!/^[A-Za-z0-9 /-]{1,30}$/.test(clean)) throw Object.assign(new Error(L('des nötig', 'des required')), { status: 400 });
  return cached(`neo:next:${clean}`, DAY, async () => {
    try {
      const now = Date.now();
      const j = await fetchWithTimeout(query(CAD, { des: clean, 'date-min': isoDay(now - DAY), 'date-max': '2200-01-01', 'dist-max': '0.2' }), { timeout: 30000 });
      const list = cadRows(j).filter((a) => a.t >= now - 12 * 3600_000);
      const closest = list.reduce((m, a) => (!m || a.dist < m.dist ? a : m), null);
      mark('cad', true);
      return { des: clean, ld: LD_AU, next: list[0] ?? null, closest: closest && closest !== list[0] ? closest : null, count: list.length };
    } catch (err) {
      // Unbekannte Bezeichnung meldet die CAD mit HTTP 400 – kein Ausfall der Quelle
      if (!/HTTP 400/.test(err.message)) mark('cad', false, err.message);
      throw Object.assign(err, { status: /HTTP 400/.test(err.message) ? 404 : 502 });
    }
  });
}
