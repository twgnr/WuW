// Kampf- und Gewaltmeldungen: GDELT (letzte 24 Stunden, automatisch aus Nachrichten) und – mit
// ACLED-Zugang – geprüfte Ereignisse der letzten drei Wochen. Ein Punkt je Ort, Größe nach Zahl
// der Meldungen. Rot: Kriegsgeschehen, orange: andere Gewalt, violett: ACLED.
import { C, api, fmtAge } from '../util.js';
import { tr, LOCALE } from '../../i18n.js';

export const CONFLICT_KINDS = {
  war: { name: tr('Kampfhandlungen (GDELT)', 'Fighting (GDELT)'), color: '#ff3b3b' },
  violence: { name: tr('Anschläge / Gewalt (GDELT)', 'Attacks / violence (GDELT)'), color: '#ffa94d' },
  acled: { name: tr('Konfliktereignis (ACLED, geprüft)', 'Conflict event (ACLED, verified)'), color: '#c77dff' },
};

export function createConflicts(viewer) {
  const scene = viewer.scene;
  const points = scene.primitives.add(new C.PointPrimitiveCollection());
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const items = new Map();
  // source: welche Quelle gezeigt wird – gdelt | acled | both (Standard: beide, sobald ACLED eingerichtet ist)
  const state = { on: true, error: null, timer: null, loaded: false, source: 'gdelt', acled: { enabled: false, error: null, fetched: null } };
  let gdelt = [];
  let acled = [];
  let chosen = false; // Quelle schon vom Nutzer gewählt?

  function draw() {
    points.removeAll(); labels.removeAll(); items.clear();
    const lists = [];
    if (state.source !== 'acled') lists.push(gdelt);
    if (state.source !== 'gdelt') lists.push(acled);
    for (const list of lists) {
      list.forEach((s, rank) => {
        const k = CONFLICT_KINDS[s.kind] ?? CONFLICT_KINDS.war;
        const color = C.Color.fromCssColorString(k.color);
        const pos = C.Cartesian3.fromDegrees(s.lon, s.lat, 0);
        const weight = s.kind === 'acled' ? s.reports + (s.fatalities ?? 0) / 3 : s.reports;
        const pt = points.add({
          position: pos, pixelSize: Math.min(28, 6 + 3 * Math.sqrt(weight)), color: color.withAlpha(s.kind === 'violence' ? 0.65 : 0.8),
          outlineColor: C.Color.BLACK.withAlpha(0.8), outlineWidth: 1.5,
          scaleByDistance: new C.NearFarScalar(3e5, 1.2, 1.5e7, 0.55), id: { layer: 'conflict', id: s.id },
        });
        pt.want = state.on;
        // Namen nur für die wichtigsten Orte, sonst wird es auf der Weltkarte unlesbar.
        if (rank < 25 || s.reports >= 5) {
          const lb = labels.add({
            position: pos, text: `${s.name} ${s.reports}`, font: '11px "Cascadia Mono", Consolas, monospace',
            fillColor: color, outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
            pixelOffset: new C.Cartesian2(12, -6), horizontalOrigin: C.HorizontalOrigin.LEFT,
            distanceDisplayCondition: new C.DistanceDisplayCondition(0, rank < 10 ? 2.2e7 : 6e6), id: { layer: 'conflict', id: s.id },
          });
          lb.want = state.on;
        }
        items.set(s.id, { s, pos });
      });
    }
  }

  async function poll() {
    const [g, a] = await Promise.allSettled([api('/api/conflicts'), api('/api/conflicts/acled')]);
    if (g.status === 'fulfilled') { gdelt = g.value; state.error = null; } else state.error = g.reason?.message ?? tr('Fehler', 'Error');
    if (a.status === 'fulfilled') {
      // error gesetzt: ACLED gestört, die Liste ist der letzte erfolgreiche Stand
      state.acled = { enabled: a.value.enabled, error: a.value.error ?? null, fetched: a.value.enabled && !a.value.error ? Date.now() : state.acled?.fetched ?? null };
      acled = a.value.list ?? [];
      if (a.value.enabled && !chosen) state.source = 'both';
    } else state.acled = { ...state.acled, enabled: true, error: a.reason?.message ?? tr('Fehler', 'Error') };
    state.loaded = true;
    draw();
  }

  function applyVisibility() {
    for (const coll of [points, labels]) for (let i = 0; i < coll.length; i++) coll.get(i).want = state.on;
  }

  const dateDe = (d) => new Date(d).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit' });

  return {
    key: 'conflict',
    cull: [points, labels],
    start() { poll(); state.timer = setInterval(poll, 15 * 60_000); },
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible(on) { state.on = on; applyVisibility(); },
    /** Quelle wählen: 'gdelt', 'acled' oder 'both'. */
    setSource(src) { chosen = true; state.source = src; draw(); },
    get count() { return state.on ? items.size : 0; },
    /** Orte der gewählten Quelle(n), sortiert nach Zahl der Meldungen (Militär-Übersicht, Tour, Alarme). */
    list: () => [...items.values()].map((it) => it.s).sort((a, b) => b.reports - a.reports),
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const s = it.s;
      const k = CONFLICT_KINDS[s.kind] ?? CONFLICT_KINDS.war;
      const where = [s.region, s.country].filter(Boolean).join(', ');
      if (s.kind === 'acled') {
        return {
          kind: 'ACLED', title: s.name, subtitle: where,
          rows: [
            [tr('Ereignisse (21 Tage)', 'Events (21 days)'), String(s.reports)],
            [tr('Todesopfer', 'Fatalities'), String(s.fatalities ?? 0)],
            [tr('Art', 'Type'), s.kinds.map(([name, n]) => `${name} (${n})`).join(' · ') || '–'],
            [tr('Letztes Ereignis', 'Last event'), s.last ? new Date(s.last).toLocaleDateString(LOCALE) : '–'],
            ['Position', `${s.lat.toFixed(3)}, ${s.lon.toFixed(3)}`],
          ],
          links: s.events.map((e) => ({
            title: `${dateDe(e.date)} · ${e.type}${e.fatalities ? tr(` · ${e.fatalities} Tote`, ` · ${e.fatalities} fatalities`) : ''}`,
            sub: e.actors, text: e.notes,
          })),
          note: tr(`Quelle: ACLED, abgerufen am ${state.acled.fetched ? new Date(state.acled.fetched).toLocaleDateString(LOCALE) : '–'}. www.acleddata.com – geprüfte Daten, wöchentlich aktualisiert.`,
            `Source: ACLED, retrieved on ${state.acled.fetched ? new Date(state.acled.fetched).toLocaleDateString(LOCALE) : '–'}. www.acleddata.com – verified data, updated weekly.`),
          link: 'https://acleddata.com/',
          position: it.pos,
        };
      }
      return {
        kind: s.kind === 'war' ? tr('KAMPFMELDUNGEN', 'COMBAT REPORTS') : tr('GEWALTMELDUNGEN', 'VIOLENCE REPORTS'),
        title: s.name,
        subtitle: where,
        rows: [
          [tr('Einordnung', 'Category'), k.name],
          [tr('Artikel (24 h)', 'Articles (24 h)'), String(s.reports)],
          [tr('Gemeldet als', 'Reported as'), s.kinds.map(([name, n]) => `${name} (${n})`).join(' · ') || '–'],
          [tr('Letzte Meldung', 'Last report'), s.last ? fmtAge(Date.now() - s.last) : '–'],
          ['Position', `${s.lat.toFixed(3)}, ${s.lon.toFixed(3)}`],
          [tr('Quelle', 'Source'), tr('GDELT (automatisch aus Nachrichten)', 'GDELT (automatically from news)')],
        ],
        links: s.articles.map((a) => ({ title: a.title, url: a.url, sub: [a.host, a.t ? fmtAge(Date.now() - a.t) : null].filter(Boolean).join(' · ') })),
        note: s.capital
          ? tr('Hauptstadt: bleibt nur, wenn im Land auch anderswo gekämpft wird oder Angriffe vor Ort gemeldet sind. Automatisch aus Nachrichten erkannt und nicht geprüft.',
            'Capital: only kept if there is fighting elsewhere in the country or attacks are reported on site. Detected automatically from news and not verified.')
          : tr('Automatisch aus Nachrichtenartikeln erkannt und nicht geprüft.', 'Detected automatically from news articles and not verified.'),
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const it of items.values()) yield { layer: 'conflict', id: it.s.id, label: it.s.name, sub: tr(`${it.s.reports} Meldungen`, `${it.s.reports} reports`), cls: 'event', position: it.pos };
    },
    search(q) {
      const u = q.trim().toLowerCase();
      if (u.length < 3) return [];
      const out = [];
      for (const it of items.values()) {
        if (it.s.name.toLowerCase().includes(u) || it.s.country.toLowerCase().includes(u)) {
          out.push({ layer: 'conflict', id: it.s.id, label: it.s.name, sub: `${it.s.kind === 'acled' ? 'ACLED' : tr('Kampfmeldungen', 'Combat reports')} · ${it.s.country}` });
          if (out.length >= 5) break;
        }
      }
      return out;
    },
  };
}
