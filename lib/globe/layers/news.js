// Nachrichtentisch: aktuelle Meldungen (tagesschau, DW, SPIEGEL, BBC, Al Jazeera, France 24, NPR, The Guardian)
// als Stecknadeln dort, wo sie spielen. Eine Nadel je Geschichte, mehrere Quellen werden gebündelt.
// Die Orte erkennt der Server aus Überschrift und Anriss (lib/server/news.js) – nur Land erkannt:
// Nadel in der Landesmitte bzw. bei Politik in der Hauptstadt.
// In der Infoleiste stehen Live-Objekte anderer Ebenen in der Nähe (Erdbeben, Stürme, Warnungen …).
import { C, api, fmtAge } from '../util.js';
import { named } from '../icons.js';
// Themen und Quellenkürzel stehen in constants.js – das Nachrichten-Fenster (React) braucht sie
// auch ohne Cesium.
import { NEWS_TOPICS, NEWS_SHORT } from '../constants.js';
import { tr, num, LOCALE, EN } from '../../i18n.js';

export { NEWS_TOPICS, NEWS_SHORT };

const POLL_MS = 10 * 60_000;
const LABEL_TOP = 12; // so viele Überschriften sind auch aus großer Höhe zu sehen
const NEAR_KM = 300;
const NEAR_MAX = 5;
const PLACE_NOTE = {
  country: tr(' (Landesmitte)', ' (country center)'), capital: tr(' (Hauptstadt)', ' (capital)'),
  org: tr(' (Sitz)', ' (headquarters)'), sea: tr(' (Meeresgebiet)', ' (sea area)'),
};

// Live-Ebenen, die zu einem Thema passen (für „In der Nähe“)
const NEAR_LAYERS = {
  quake: ['quakes', 'tsunami', 'volcanoes', 'events'],
  disaster: ['storms', 'events', 'dwd', 'nina', 'gauges', 'avalanche', 'tsunami', 'quakes', 'volcanoes', 'fires'],
  conflict: ['conflict', 'airalert', 'frontfire', 'navwarn', 'asam', 'gpsjam'],
  transport: ['airports', 'sigmet', 'navwarn', 'asam', 'autobahn', 'storms', 'dwd'],
  // Politik und Wirtschaft: nur, was die Lage wirklich prägt – keine Frost- oder Trinkwasserwarnung
  // neben einem Gipfeltreffen.
  politics: ['conflict', 'airalert'],
  economy: [],
  other: ['quakes', 'storms', 'volcanoes', 'tsunami'],
};
const LAYER_NAMES = {
  quakes: tr('Erdbeben', 'Earthquake'), tsunami: 'Tsunami', volcanoes: tr('Vulkan', 'Volcano'), events: tr('Naturereignis', 'Natural event'),
  storms: tr('Sturm', 'Storm'), dwd: tr('DWD-Warnung', 'DWD warning'), nina: tr('Warnung', 'Warning'),
  gauges: tr('Pegel', 'Gauge'), avalanche: tr('Lawinen', 'Avalanches'), fires: tr('Brand', 'Fire'), conflict: tr('Kampfmeldungen', 'Combat reports'),
  airalert: tr('Luftalarm', 'Air raid alert'), frontfire: tr('Brand an der Front', 'Fire at the front'),
  navwarn: tr('Seewarnung', 'Navigational warning'), asam: tr('Piraterie', 'Piracy'), gpsjam: tr('GPS-Störung', 'GPS interference'),
  airports: tr('Flughafen', 'Airport'), sigmet: 'SIGMET', autobahn: tr('Autobahn', 'Motorway'),
};

// Stecknadel: Karte mit Themen-Zeichen und Spitze nach unten (Bild 40×48, Spitze unten in der Mitte).
function newsIcon(topic, breaking) {
  const key = `news:${topic}:${breaking ? 1 : 0}`;
  const cached = ICONS.get(key);
  if (cached) return cached;
  const col = NEWS_TOPICS[topic]?.color ?? NEWS_TOPICS.other.color;
  const c = document.createElement('canvas');
  c.width = 40; c.height = 48;
  const g = c.getContext('2d');
  // Karte und Spitze
  g.shadowColor = col; g.shadowBlur = 6;
  g.fillStyle = 'rgba(8,14,20,0.88)'; g.strokeStyle = col; g.lineWidth = 2;
  g.beginPath();
  g.roundRect(5, 3, 30, 27, 5);
  g.moveTo(15, 30); g.lineTo(20, 45); g.lineTo(25, 30);
  g.fill(); g.stroke();
  g.shadowBlur = 0;
  // Zeichen
  g.save();
  g.translate(20, 16.5);
  g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 2; g.lineCap = 'round'; g.lineJoin = 'round';
  switch (topic) {
    case 'quake': // Seismogramm
      g.beginPath(); g.moveTo(-11, 0); g.lineTo(-6, 0); g.lineTo(-3.5, -7); g.lineTo(0, 7); g.lineTo(3, -4); g.lineTo(5.5, 2); g.lineTo(7, 0); g.lineTo(11, 0); g.stroke();
      break;
    case 'disaster': // Warndreieck
      g.beginPath(); g.moveTo(0, -9); g.lineTo(9.5, 7.5); g.lineTo(-9.5, 7.5); g.closePath(); g.stroke();
      g.fillRect(-1, -3.5, 2, 6); g.fillRect(-1, 4, 2, 2);
      break;
    case 'conflict': // Fadenkreuz
      g.beginPath(); g.arc(0, 0, 6.5, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(0, -10); g.lineTo(0, -3); g.moveTo(0, 3); g.lineTo(0, 10); g.moveTo(-10, 0); g.lineTo(-3, 0); g.moveTo(3, 0); g.lineTo(10, 0); g.stroke();
      break;
    case 'transport': // Flugzeug von oben
      g.beginPath();
      g.moveTo(0, -10); g.lineTo(1.6, -4); g.lineTo(10, 1); g.lineTo(10, 3); g.lineTo(1.6, 0.5); g.lineTo(1.2, 6); g.lineTo(4, 8.5); g.lineTo(4, 10);
      g.lineTo(0, 9); g.lineTo(-4, 10); g.lineTo(-4, 8.5); g.lineTo(-1.2, 6); g.lineTo(-1.6, 0.5); g.lineTo(-10, 3); g.lineTo(-10, 1); g.lineTo(-1.6, -4);
      g.closePath(); g.fill();
      break;
    case 'economy': // Balken mit Trend
      g.fillRect(-9, 2, 4, 7); g.fillRect(-2, -2, 4, 11); g.fillRect(5, -6, 4, 15);
      g.lineWidth = 1.6; g.beginPath(); g.moveTo(-10, -2); g.lineTo(-3, -7); g.lineTo(1, -5); g.lineTo(9, -10); g.stroke();
      break;
    case 'politics': // Säulengebäude
      g.beginPath(); g.moveTo(-10, -4); g.lineTo(0, -10); g.lineTo(10, -4); g.closePath(); g.fill();
      for (const x of [-7.5, -2.5, 2.5, 7.5]) g.fillRect(x - 1, -2, 2, 8);
      g.fillRect(-10, 7, 20, 2.2);
      break;
    default: // Zeitung
      g.lineWidth = 1.8;
      g.strokeRect(-9, -8, 18, 16);
      g.fillRect(-6.5, -5.5, 6, 5);
      g.beginPath(); for (const y of [-5, -2]) { g.moveTo(1.5, y); g.lineTo(6.5, y); } for (const y of [2, 5]) { g.moveTo(-6.5, y); g.lineTo(6.5, y); } g.stroke();
  }
  g.restore();
  if (breaking) { // Eilmeldung: roter Punkt oben rechts
    g.fillStyle = '#ff2d2d'; g.strokeStyle = '#000'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(33, 6, 4.5, 0, Math.PI * 2); g.fill(); g.stroke();
  }
  const out = named(c, key);
  ICONS.set(key, out);
  return out;
}
const ICONS = new Map();

const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1).replace(/\s+\S*$/, '')} …` : s);
const fmtTime = (t) => new Date(t).toLocaleString(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const kmText = (m) => (m < 10_000 ? `${num(m / 1000, 1)} km` : `${Math.round(m / 1000)} km`);

/**
 * @param {any} viewer Cesium-Viewer
 * @param {Record<string, any>} [layers] Ebenen der Engine (für „In der Nähe“); darf später gefüllt werden
 */
export function createNews(viewer, layers = null) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  // feste Orte: nur bei Kamerabewegung oder Änderungen prüfen (siehe cullCollection in util.js)
  bbs.wbStatic = labels.wbStatic = true;
  const items = new Map(); // id → { s, pos, bb, lb }
  const nearCache = new Map(); // id → { t, list }
  const state = { on: false, error: null, timer: null, loaded: false, fetched: 0, busy: false, total: 0 };
  let list = [];
  let topics = null; // Themenfilter aus dem Nachrichten-Fenster: null = alle, sonst Set der Themen
  const topicOf = (s) => (NEWS_TOPICS[s.topic] ? s.topic : 'other');
  const shown = (s) => !topics || topics.has(topicOf(s));

  function draw() {
    bbs.removeAll(); labels.removeAll(); items.clear(); nearCache.clear();
    // Gleicher Ort (Landesmitte, Hauptstadt): Nadeln im Kreis nebeneinander statt übereinander
    const stacks = new Map();
    list.forEach((s, rank) => {
      const key = `${s.lat.toFixed(2)},${s.lon.toFixed(2)}`;
      const k = stacks.get(key) ?? 0;
      stacks.set(key, k + 1);
      const ring = Math.ceil(k / 6), angle = ((k - 1) % 6) * (Math.PI / 3) + (ring % 2 ? 0 : Math.PI / 6);
      const off = k === 0 ? new C.Cartesian2(0, 0) : new C.Cartesian2(Math.round(Math.cos(angle) * 26 * ring), Math.round(Math.sin(angle) * 24 * ring));
      const topic = NEWS_TOPICS[s.topic] ? s.topic : 'other';
      const color = C.Color.fromCssColorString(NEWS_TOPICS[topic].color);
      const pos = C.Cartesian3.fromDegrees(s.lon, s.lat, 0);
      const id = { layer: 'news', id: s.id };
      const bb = bbs.add({
        position: pos, image: newsIcon(topic, s.breaking), verticalOrigin: C.VerticalOrigin.BOTTOM, pixelOffset: off,
        scale: 0.8, scaleByDistance: new C.NearFarScalar(3e5, 1.0, 2e7, 0.55), id,
      });
      // Überschrift: die wichtigsten auch von weit oben, die übrigen erst beim Heranzoomen
      const far = rank < LABEL_TOP && k === 0;
      const lb = labels.add({
        position: pos, text: short(s.title, 42), font: '11px "Cascadia Mono", Consolas, monospace',
        fillColor: color, outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new C.Cartesian2(off.x + 15, off.y - 22), horizontalOrigin: C.HorizontalOrigin.LEFT, verticalOrigin: C.VerticalOrigin.CENTER,
        distanceDisplayCondition: new C.DistanceDisplayCondition(0, far ? 2.2e7 : k === 0 ? 3.5e6 : 1.2e6), id,
      });
      bb.want = lb.want = state.on && shown(s);
      items.set(s.id, { s, pos, bb, lb });
    });
    bbs.wbDirty = labels.wbDirty = true;
  }

  async function poll(force = false) {
    if (!state.on || state.busy) return;
    if (!force && state.loaded && Date.now() - state.fetched < 60_000) return; // eben erst geladen (An/Aus/An)
    state.busy = true;
    try {
      const next = await api('/api/news');
      state.fetched = Date.now();
      state.loaded = true;
      state.error = null;
      const k = next.map((s) => `${s.id}:${s.links.length}:${s.t}`).join('|');
      if (k !== state.stamp) { state.stamp = k; list = next; state.total = next.length; draw(); }
    } catch (err) {
      state.error = err.message;
    } finally {
      state.busy = false;
    }
  }

  function applyVisibility() {
    for (const it of items.values()) it.bb.want = it.lb.want = state.on && shown(it.s);
    bbs.wbDirty = labels.wbDirty = true;
  }

  // Live-Objekte anderer Ebenen im Umkreis – nur beim Öffnen der Infoleiste (und höchstens alle 20 s neu)
  function nearby(it) {
    const hit = nearCache.get(it.s.id);
    if (hit && Date.now() - hit.t < 20_000) return hit.list;
    const out = [];
    const keys = NEAR_LAYERS[it.s.topic] ?? NEAR_LAYERS.other;
    for (const key of keys) {
      const layer = layers?.[key];
      if (!layer?.objects || layer.state?.on === false) continue;
      const found = [];
      try {
        for (const o of layer.objects()) {
          if (!o?.position) continue;
          const d = C.Cartesian3.distance(o.position, it.pos); // Sehne ≈ Bogen auf diesen Strecken
          if (d <= NEAR_KM * 1000) found.push({ ...o, d });
        }
      } catch { /* Ebene noch nicht bereit */ }
      found.sort((a, b) => a.d - b.d);
      out.push(...found.slice(0, 2)); // höchstens zwei je Ebene, damit z. B. Brände nicht alles füllen
    }
    out.sort((a, b) => a.d - b.d);
    const list = out.slice(0, NEAR_MAX);
    nearCache.set(it.s.id, { t: Date.now(), list });
    return list;
  }

  const sourceNames = (s) => [...new Set(s.links.map((l) => NEWS_SHORT[l.src] ?? l.name))];

  return {
    key: 'news',
    cull: [bbs, labels],
    start() { poll(true); state.timer = setInterval(() => poll(true), POLL_MS); },
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    /** Ebenen der Engine nachreichen, falls sie beim Anlegen noch nicht fertig waren */
    useLayers(l) { layers = l; nearCache.clear(); },
    setVisible(on) { state.on = on; applyVisibility(); if (on) poll(); },
    /** Zahl der gezeigten Geschichten (eine Nadel je Geschichte, auch wenn mehrere Quellen berichten) */
    get count() { return state.on ? list.filter(shown).length : 0; },
    /** Geschichten, wichtigste zuerst */
    list: () => list,
    /** Themenfilter (Nachrichten-Fenster): Liste von Themen-Schlüsseln oder null für alle */
    setTopics(keys) { topics = keys && keys.length ? new Set(keys) : null; applyVisibility(); },
    get topics() { return topics ? [...topics] : null; },
    /** Wann zuletzt erfolgreich geladen (für die Anzeige „Stand“) */
    get fetched() { return state.fetched; },
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const s = it.s;
      const topic = NEWS_TOPICS[s.topic] ?? NEWS_TOPICS.other;
      const srcs = sourceNames(s);
      const near = nearby(it);
      const age = fmtAge(Date.now() - s.t);
      return {
        kind: tr('NACHRICHT', 'NEWS'),
        title: s.title,
        subtitle: `${s.place} · ${srcs.join(', ')} · ${age}`,
        alert: s.breaking ? tr('EILMELDUNG', 'BREAKING') : null,
        rows: [
          [tr('Zeit', 'Time'), `${fmtTime(s.t)} (${age})`],
          ...(s.first && s.t - s.first > 3600_000 ? [[tr('Erste Meldung', 'First report'), `${fmtTime(s.first)} (${fmtAge(Date.now() - s.first)})`]] : []),
          [tr('Ort', 'Location'), `${s.place}${PLACE_NOTE[s.kind] ?? ''}`],
          [tr('Thema', 'Topic'), topic.name],
          [tr('Quellen', 'Sources'), `${s.links.length > 1 ? tr(`${s.links.length} Meldungen · `, `${s.links.length} reports · `) : ''}${srcs.join(', ')}`],
          ...(near.length ? [[tr('In der Nähe', 'Nearby'), near.map((o) => `${LAYER_NAMES[o.layer] ?? o.layer} ${o.label} (${kmText(o.d)})`).join(' · ')]] : []),
        ],
        // Je Quelle ein Link; dahinter die Live-Objekte in der Nähe (ohne Adresse; `select` für eine spätere Sprungfunktion)
        links: [
          ...s.links.map((l) => ({
            title: l.title, url: l.url,
            // Sprache der Quelle nur nennen, wenn sie von der Oberfläche abweicht
            sub: [l.name, fmtAge(Date.now() - l.t), EN ? (l.lang === 'de' ? 'German' : null) : (l.lang === 'en' ? 'englisch' : null)].filter(Boolean).join(' · '),
          })),
          ...near.map((o) => ({
            title: `${LAYER_NAMES[o.layer] ?? o.layer}: ${o.label}`,
            sub: [tr('In der Nähe', 'Nearby'), kmText(o.d), o.sub].filter(Boolean).join(' · '),
            select: { layer: o.layer, id: String(o.id) },
          })),
        ],
        note: [s.teaser, tr(
          `Nur Überschrift und Anriss – der vollständige Bericht steht beim Anbieter. Ort automatisch aus dem Text erkannt${s.kind === 'country' || s.kind === 'capital' ? ' (nur das Land)' : ''}.`,
          `Headline and teaser only – the full report is on the publisher's site. Location detected automatically from the text${s.kind === 'country' || s.kind === 'capital' ? ' (country only)' : ''}.`,
        )].filter(Boolean).join('\n\n'),
        link: s.links[0]?.url,
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const [id, it] of items) if (shown(it.s)) yield { layer: 'news', id, label: short(it.s.title, 48), sub: `${tr('Nachricht', 'News')} · ${it.s.place}`, cls: 'event', position: it.pos };
    },
    search(q) {
      const u = q.trim().toLowerCase();
      if (u.length < 3 || !state.on) return [];
      const out = [];
      for (const [id, it] of items) {
        const s = it.s;
        if (s.title.toLowerCase().includes(u) || s.place.toLowerCase().includes(u) || s.links.some((l) => l.title.toLowerCase().includes(u))) {
          out.push({ layer: 'news', id, label: short(s.title, 60), sub: `${tr('Nachricht', 'News')} · ${s.place} · ${fmtAge(Date.now() - s.t)}` });
          if (out.length >= 6) break;
        }
      }
      return out;
    },
    /** Für eine Übersicht: Zahlen je Thema und die wichtigsten Geschichten */
    summary() {
      const by = new Map();
      for (const s of list) by.set(s.topic, (by.get(s.topic) ?? 0) + 1);
      return {
        on: state.on, loaded: state.loaded, error: state.error, total: list.length,
        byTopic: Object.entries(NEWS_TOPICS).map(([key, t]) => ({ key, name: t.name, color: t.color, n: by.get(key) ?? 0 })).filter((t) => t.n),
        top: list.slice(0, 12).map((s) => ({ id: s.id, title: s.title, place: s.place, topic: s.topic, color: (NEWS_TOPICS[s.topic] ?? NEWS_TOPICS.other).color, t: s.t, n: s.n, breaking: s.breaking })),
      };
    },
  };
}
