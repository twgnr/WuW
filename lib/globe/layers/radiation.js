// Ortsdosisleistung (ODL): Gamma-Strahlung am Boden, Stundenmittel in µSv/h.
// Deutschland aus dem ODL-Messnetz des BfS, Europa aus EURDEP (über das BfS). Farbe nach Messwert;
// auffällige Stationen (deutlich über ihrem Bezugswert oder ab 0,3 µSv/h) groß mit Ring und Wert.
// Bezugswert: Median der Vortage zur selben Stunde (Server). Beim Auswählen: Verlauf der letzten 24 h.
import { C, api, fmtAge } from '../util.js';
import { LOCALE, tr } from '../../i18n.js';

// Obergrenzen in µSv/h → Farbe. Natürlicher Hintergrund meist 0,05–0,2 µSv/h.
export const ODL_SCALE = [
  [0.06, '#5c7cfa'], [0.09, '#4dabf7'], [0.12, '#38d9a9'], [0.16, '#69db7c'],
  [0.22, '#c0eb75'], [0.3, '#ffd43b'], [1, '#ff5c3d'], [Infinity, '#e64dff'],
];
export const ODL_ALERT = 0.3; // ab hier deutlich hervorheben
const DEFECT = '#6c757d';
const RING = { 1: '#ff922b', 2: '#ff3355' };
const STALE = 12 * 3600_000;

// Feldreihenfolge wie lib/server/radiation.js (ODL_FIELDS)
const F = { id: 0, name: 1, lat: 2, lon: 3, v: 4, t: 5, ref: 6, cosmic: 7, status: 8, height: 9, plz: 10, kenn: 11 };
const STATUS = [tr('in Betrieb', 'in operation'), tr('defekt', 'defective'), tr('Testbetrieb', 'test mode')];

// Länderkürzel am Anfang der EURDEP-Kennungen (nur eindeutige)
const COUNTRY = {
  AT: tr('Österreich', 'Austria'), BE: tr('Belgien', 'Belgium'), BG: tr('Bulgarien', 'Bulgaria'), BY: 'Belarus', CA: tr('Kanada', 'Canada'),
  CH: tr('Schweiz', 'Switzerland'), CY: tr('Zypern', 'Cyprus'), CZ: tr('Tschechien', 'Czechia'),
  DK: tr('Dänemark', 'Denmark'), EE: tr('Estland', 'Estonia'), ES: tr('Spanien', 'Spain'), FI: tr('Finnland', 'Finland'), FO: tr('Färöer', 'Faroe Islands'),
  FR: tr('Frankreich', 'France'), GB: tr('Vereinigtes Königreich', 'United Kingdom'),
  GL: tr('Grönland', 'Greenland'), GR: tr('Griechenland', 'Greece'), HK: tr('Hongkong', 'Hong Kong'), HR: tr('Kroatien', 'Croatia'), HU: tr('Ungarn', 'Hungary'),
  IE: tr('Irland', 'Ireland'), IS: tr('Island', 'Iceland'), IT: tr('Italien', 'Italy'),
  L1: tr('Slowakei', 'Slovakia'), LT: tr('Litauen', 'Lithuania'), LU: tr('Luxemburg', 'Luxembourg'), LV: tr('Lettland', 'Latvia'),
  MK: tr('Nordmazedonien', 'North Macedonia'), MT: 'Malta', NL: tr('Niederlande', 'Netherlands'),
  NO: tr('Norwegen', 'Norway'), PL: tr('Polen', 'Poland'), PT: 'Portugal', RO: tr('Rumänien', 'Romania'), RS: tr('Serbien', 'Serbia'),
  SE: tr('Schweden', 'Sweden'), SI: tr('Slowenien', 'Slovenia'), SK: tr('Slowakei', 'Slovakia'),
  UA: 'Ukraine', Ch: tr('Ukraine (Sperrzone Tschernobyl)', 'Ukraine (Chernobyl exclusion zone)'),
};

const de3 = (v) => (v == null ? '–' : v.toLocaleString(LOCALE, { minimumFractionDigits: 3, maximumFractionDigits: 3 }));
const usv = (v) => `${de3(v)} µSv/h`;
export const odlColor = (v) => (v == null ? DEFECT : ODL_SCALE.find(([max]) => v < max)[1]);

const BARS = '▁▂▃▄▅▆▇█';
// Spanne mindestens 0,03 µSv/h, damit Schwankungen im Tausendstel nicht wie ein Anstieg aussehen
function spark(values) {
  if (!values.length) return '–';
  const min = Math.min(...values), span = Math.max(0.03, Math.max(...values) - min);
  return values.map((v) => BARS[Math.round(((v - min) / span) * 7)]).join('');
}
const hm = (t) => new Date(t).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });

// Einordnung: 2 erhöht, 1 leicht erhöht, 0 unauffällig, -1 kein Wert.
// Kleine absolute Abweichungen zählen nicht, auch wenn sie bei sehr niedrigem Bezug viel Prozent sind.
export function odlLevel(v, ref) {
  if (v == null) return { lvl: -1, text: tr('kein aktueller Messwert', 'no current reading') };
  const ratio = ref ? v / ref : null;
  const diff = ref ? v - ref : null;
  if (ratio != null && ratio >= 2 && diff >= 0.05) {
    const x = ratio.toLocaleString(LOCALE, { maximumFractionDigits: 1 });
    return { lvl: 2, text: tr(`${x}-fach über dem Bezugswert`, `${x} times the reference value`), sudden: true };
  }
  if (v >= ODL_ALERT) {
    return ratio != null && ratio < 1.5
      ? { lvl: 2, text: tr('dauerhaft erhöht – seit Tagen auf diesem Niveau (örtliche Belastung oder Untergrund)', 'persistently elevated – at this level for days (local contamination or geology)'), sudden: false }
      : { lvl: 2, text: tr(`über ${de3(ODL_ALERT)} µSv/h`, `above ${de3(ODL_ALERT)} µSv/h`), sudden: true };
  }
  if (ratio != null && ratio >= 1.5 && diff >= 0.03) return { lvl: 1, text: tr('leicht erhöht – häufig nach Regen (Radon-Folgeprodukte)', 'slightly elevated – common after rain (radon progeny)') };
  return { lvl: 0, text: tr('im Bereich der natürlichen Umgebungsstrahlung', 'within natural background radiation') };
}

const NOTE = tr(
  'Natürliche Umgebungsstrahlung: in Deutschland meist 0,05–0,18 µSv/h, je nach Untergrund (Granit höher) '
  + 'und Höhenlage (der kosmische Anteil wächst mit der Höhe). Regen und Schnee waschen Radon-Folgeprodukte aus der Luft aus: '
  + 'Dann steigt die ODL für einige Stunden oft um bis zu 0,1 µSv/h oder mehr – das ist natürlich und kein Hinweis auf künstliche '
  + 'Radioaktivität. Erst ein Anstieg an vielen Sonden ohne Niederschlag oder ein Wert weit über dem Bezugswert ist auffällig. '
  + 'Ungeprüfte Rohdaten.',
  'Natural background radiation: in Germany mostly 0.05–0.18 µSv/h, depending on the ground (higher over granite) '
  + 'and elevation (the cosmic component grows with altitude). Rain and snow wash radon progeny out of the air: '
  + 'the dose rate then often rises by up to 0.1 µSv/h or more for a few hours – this is natural and no sign of artificial '
  + 'radioactivity. Only a rise at many probes without precipitation, or a value far above the reference, is noteworthy. '
  + 'Unverified raw data.',
);

export function createRadiation(viewer) {
  const scene = viewer.scene;
  const points = scene.primitives.add(new C.PointPrimitiveCollection());
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  points.wbStatic = labels.wbStatic = true; // feste Orte (util.js)
  const items = new Map(); // id -> { r, pos, pt, lb, level }
  const details = new Map(); // id -> { loading } | { failed } | Verlauf
  const state = { on: false, error: null, timer: null, loaded: false, ref: false, t: null };
  let selectedId = null;

  function style(it) {
    const [, , , , v, t, ref, , status] = it.r;
    it.level = status === 1 ? { lvl: -1, text: tr('Sonde defekt', 'probe defective') } : odlLevel(v, ref);
    const lvl = it.level.lvl;
    const old = t != null && Date.now() - t > STALE;
    const col = C.Color.fromCssColorString(odlColor(lvl < 0 ? null : v));
    it.pt.color = col.withAlpha(lvl < 0 ? 0.5 : old ? 0.45 : 0.95);
    it.pt.pixelSize = lvl === 2 ? 10 : lvl === 1 ? 8 : lvl < 0 ? 4 : 6;
    it.pt.outlineColor = lvl >= 1 ? C.Color.fromCssColorString(RING[lvl]) : C.Color.BLACK.withAlpha(0.7);
    it.pt.outlineWidth = lvl >= 1 ? 2.5 : 1;
    if (lvl >= 1) {
      if (!it.lb) {
        it.lb = labels.add({
          position: it.pos, font: 'bold 11px "Cascadia Mono", Consolas, monospace',
          outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new C.Cartesian2(10, 0), horizontalOrigin: C.HorizontalOrigin.LEFT, id: it.pt.id,
        });
      }
      it.lb.text = `${de3(v)} µSv/h`;
      it.lb.fillColor = C.Color.fromCssColorString(RING[lvl]);
      it.lb.distanceDisplayCondition = new C.DistanceDisplayCondition(0, lvl === 2 ? 6e6 : 1.5e6);
    } else if (it.lb) { labels.remove(it.lb); it.lb = null; }
  }

  function applyVisibility() {
    for (const it of items.values()) {
      it.pt.want = state.on;
      if (it.lb) it.lb.want = state.on;
    }
    points.wbDirty = labels.wbDirty = true;
  }

  async function poll() {
    if (!state.on) return;
    try {
      const { rows, ref, t } = await api('/api/radiation');
      const seen = new Set();
      for (const r of rows) {
        const id = r[F.id];
        seen.add(id);
        let it = items.get(id);
        if (!it) {
          const pos = C.Cartesian3.fromDegrees(r[F.lon], r[F.lat], 0);
          it = {
            r, pos, lb: null,
            pt: points.add({ position: pos, scaleByDistance: new C.NearFarScalar(2e5, 1.4, 1.2e7, 0.55), show: false, id: { layer: 'radiation', id } }),
          };
          items.set(id, it);
        }
        if (it.r[F.t] !== r[F.t]) details.delete(id); // neuer Stundenwert – Verlauf beim nächsten Auswählen frisch holen
        it.r = r;
        style(it);
      }
      for (const [id, it] of items) {
        if (seen.has(id)) continue;
        points.remove(it.pt); if (it.lb) labels.remove(it.lb);
        items.delete(id); details.delete(id);
      }
      applyVisibility();
      Object.assign(state, { loaded: true, error: null, ref, t });
    } catch (err) {
      state.error = err.message;
    }
  }

  function setVisible(on) {
    state.on = on;
    clearInterval(state.timer);
    if (on) { poll(); state.timer = setInterval(poll, 15 * 60_000); }
    applyVisibility();
  }

  function detail(id) {
    if (!details.has(id)) {
      details.set(id, { loading: true });
      api(`/api/radiation/series?id=${encodeURIComponent(id)}`).then((d) => details.set(id, d)).catch(() => details.set(id, { failed: true }));
    }
    return details.get(id);
  }

  const elevated = () => [...items.values()].filter((it) => it.level?.lvl === 2);
  const isDe = (r) => r[F.kenn] != null;

  return {
    key: 'radiation',
    cull: [points, labels],
    start() {},
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible,
    /** Gezählt werden Stationen mit aktuellem Messwert. */
    get count() { let n = 0; if (state.on) for (const it of items.values()) if (it.level?.lvl >= 0) n++; return n; },
    /** Auffällige Stationen (Stufe 2) für Alarm und Listen. */
    list: () => elevated().map((it) => ({ id: it.r[F.id], name: it.r[F.name], value: it.r[F.v], ref: it.r[F.ref], text: it.level.text, sudden: Boolean(it.level.sudden) })),
    summary() {
      let de = 0, eu = 0, lvl1 = 0, lvl2 = 0, sudden = 0, max = null;
      for (const it of items.values()) {
        if (it.level?.lvl < 0) continue;
        if (isDe(it.r)) de++; else eu++;
        if (it.level.lvl === 1) lvl1++;
        if (it.level.lvl === 2) { lvl2++; if (it.level.sudden) sudden++; }
        if (isDe(it.r) && (!max || it.r[F.v] > max.value)) max = { id: it.r[F.id], name: it.r[F.name], value: it.r[F.v] };
      }
      return { on: state.on, loaded: state.loaded, error: state.error, de, eu, slight: lvl1, elevated: lvl2, sudden, maxDe: max, ref: state.ref };
    },
    position: (id) => items.get(id)?.pos ?? null,
    selected(id) { selectedId = id; },
    deselect() { selectedId = null; },
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const [sid, name, lat, lon, v, t, ref, cosmic, status, height, plz, kenn] = it.r;
      const de = kenn != null;
      const d = id === selectedId ? detail(id) : details.get(id);
      const rows = [
        [tr('Messwert', 'Reading'), v != null ? tr(`${usv(v)} (Stundenmittel)`, `${usv(v)} (hourly mean)`) : '–'],
        [tr('Einordnung', 'Assessment'), it.level.text],
        [tr('Bezugswert', 'Reference'), ref != null ? tr(`${usv(ref)} · Median der Vortage zur selben Stunde`, `${usv(ref)} · median of previous days at the same hour`) : tr('noch nicht verfügbar', 'not yet available')],
      ];
      if (ref != null && v != null) {
        const pct = Math.round((v / ref - 1) * 100);
        rows.push([tr('Abweichung', 'Deviation'), `${pct > 0 ? '+' : ''}${pct.toLocaleString(LOCALE)} %`]);
      }
      if (cosmic != null && v != null) {
        rows.push([tr('Kosmischer Anteil', 'Cosmic component'), usv(cosmic)], [tr('Terrestrischer Anteil', 'Terrestrial component'), `≈ ${usv(Math.max(0, Math.round((v - cosmic) * 1000) / 1000))}`]);
      }
      rows.push([tr('Gemessen', 'Measured'), t ? `${new Date(t - 3600_000).toLocaleDateString(LOCALE)}, ${hm(t - 3600_000)}–${hm(t)}${tr(' Uhr', '')} (${fmtAge(Date.now() - t)})` : '–']);
      if (d?.h?.length) {
        const vals = d.h.map(([, x]) => x);
        rows.push([tr('Verlauf 24 h', 'Last 24 h'), spark(vals)], [tr('Spanne 24 h', 'Range 24 h'), `${de3(Math.min(...vals))} – ${usv(Math.max(...vals))}`]);
        if (d.week) rows.push([tr('Mittel 7 Tage', 'Mean 7 days'), usv(d.week.mean)]);
        if (d.year) rows.push([tr(`Mittel ${d.year.n} Tage`, `Mean ${d.year.n} days`), tr(`${usv(d.year.mean)} (Tageswerte ${de3(d.year.min)} – ${de3(d.year.max)})`, `${usv(d.year.mean)} (daily values ${de3(d.year.min)} – ${de3(d.year.max)})`)]);
      } else rows.push([tr('Verlauf 24 h', 'Last 24 h'), d?.failed ? tr('nicht verfügbar', 'unavailable') : d?.loading ? tr('wird geladen …', 'loading …') : tr('beim Auswählen', 'on selection')]);
      if (status) rows.push([tr('Sonde', 'Probe'), STATUS[status] ?? '–']);
      if (height != null) rows.push([tr('Höhe', 'Elevation'), `${height.toLocaleString(LOCALE)} ${tr('m ü. NHN', 'm above NHN')}`]);
      rows.push([tr('Messnetz', 'Network'), de ? tr('ODL-Messnetz des BfS', 'BfS gamma dose rate network') : `EURDEP${COUNTRY[sid.slice(0, 2)] ? ` · ${COUNTRY[sid.slice(0, 2)]}` : ''}`]);
      rows.push([tr('Position', 'Position'), `${lat.toFixed(2)}, ${lon.toFixed(2)}`]);
      return {
        kind: tr('ORTSDOSISLEISTUNG', 'GAMMA DOSE RATE'),
        title: name,
        subtitle: de ? `${plz ? `${plz} · ` : ''}${tr('BfS-Sonde', 'BfS probe')} ${kenn}` : `${COUNTRY[sid.slice(0, 2)] ?? tr('Europa', 'Europe')} · EURDEP ${sid}`,
        alert: it.level.lvl === 2 ? (it.level.sudden ? tr('ERHÖHTE ODL', 'ELEVATED DOSE RATE') : tr('ODL DAUERHAFT ERHÖHT', 'DOSE RATE PERSISTENTLY ELEVATED')) : null,
        rows,
        note: `${NOTE} ${tr('Quelle', 'Source')}: ${de ? tr('© Bundesamt für Strahlenschutz (BfS), Datenlizenz Deutschland – Namensnennung 2.0', '© Bundesamt für Strahlenschutz (BfS, Federal Office for Radiation Protection), Data licence Germany – attribution 2.0')
          : tr('EURDEP, Europäische Kommission (JRC), über den Geodatendienst des BfS – nur zur Information', 'EURDEP, European Commission (JRC), via the BfS geodata service – for information only')}.`,
        link: de ? `https://odlinfo.bfs.de/ODL/DE/themen/wo-stehen-die-sonden/karte/_documents/Messstelle.html?id=${encodeURIComponent(kenn)}` : 'https://remap.jrc.ec.europa.eu/Advanced.aspx',
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const it of elevated()) yield { layer: 'radiation', id: it.r[F.id], label: it.r[F.name], sub: `${tr('ODL', 'Dose rate')} · ${usv(it.r[F.v])}`, cls: 'event', position: it.pos };
    },
    search(q) {
      if (!state.on) return [];
      const u = q.trim().toLowerCase();
      if (u.length < 3) return [];
      const out = [];
      for (const it of items.values()) {
        const [id, name, , , v, , , , , , plz] = it.r;
        if (name.toLowerCase().includes(u) || plz === u || id.toLowerCase() === u) {
          out.push({ layer: 'radiation', id, label: name, sub: `${tr('ODL-Messstelle', 'Dose rate station')} · ${usv(v)}` });
          if (out.length >= 5) break;
        }
      }
      return out;
    },
  };
}
