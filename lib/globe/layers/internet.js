// Internet-Störungen je Land (IODA, Georgia Tech; mit Token zusätzlich Cloudflare Radar): ein Symbol
// am Landesmittelpunkt, Farbe nach Schwere. Laufende Störungen kräftig und – ab „stark“ – pulsierend,
// beendete der letzten 48 Stunden gedämpft. Die Infoleiste nennt Beginn, Dauer, betroffene Messreihen
// und, wenn Cloudflare sie geprüft hat, die Ursache.
import { C, api, fmtAge } from '../util.js';
import { named } from '../icons.js';
import { tr, LOCALE } from '../../i18n.js';

export const INTERNET_LEVELS = {
  1: { color: '#ffd43b', name: tr('gering', 'minor') },
  2: { color: '#ff922b', name: tr('mäßig', 'moderate') },
  3: { color: '#ff4d4f', name: tr('stark', 'major') },
  4: { color: '#d6336c', name: tr('schwer', 'severe') },
};
export const INTERNET_COLOR = INTERNET_LEVELS[3].color;

// Funkwellen mit Schrägstrich in einem Ring; je Farbe einmal gezeichnet (Kennung für den Textur-Atlas)
const icons = new Map();
function outageIcon(color) {
  if (!icons.has(color)) {
    const c = document.createElement('canvas');
    c.width = c.height = 36;
    const g = c.getContext('2d');
    g.translate(18, 18);
    g.beginPath(); g.arc(0, 0, 15, 0, Math.PI * 2);
    g.fillStyle = 'rgba(0,0,0,0.6)'; g.fill();
    g.shadowColor = color; g.shadowBlur = 6;
    g.lineWidth = 2.2; g.strokeStyle = color; g.stroke();
    g.shadowBlur = 0;
    g.lineCap = 'round';
    for (const r of [4, 8.5]) {
      g.beginPath(); g.arc(0, 7, r, Math.PI * 1.22, Math.PI * 1.78); g.stroke();
    }
    g.fillStyle = color;
    g.beginPath(); g.arc(0, 7, 2, 0, Math.PI * 2); g.fill();
    // Schrägstrich: schwarz unterlegt, damit er sich von den Wellen abhebt
    g.lineWidth = 4.2; g.strokeStyle = 'rgba(0,0,0,0.85)';
    g.beginPath(); g.moveTo(-9, -9); g.lineTo(9, 9); g.stroke();
    g.lineWidth = 2.2; g.strokeStyle = '#fff';
    g.beginPath(); g.moveTo(-9, -9); g.lineTo(9, 9); g.stroke();
    icons.set(color, named(c, `internet:${color}`));
  }
  return icons.get(color);
}

const fmtTime = (t) => new Date(t).toLocaleString(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function fmtDur(ms) {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  if (h < 48) return m && h < 10 ? `${h} h ${m} min` : `${h} h`;
  const d = Math.floor(h / 24), rh = h % 24;
  return `${d} ${tr('Tage', 'days')}${rh ? ` ${rh} h` : ''}`;
}
const pct = (v) => `${v.toLocaleString(LOCALE, { maximumFractionDigits: v < 10 ? 1 : 0 })} %`;
const ONGOING = tr('dauert an', 'ongoing');
const ENDED = tr('beendet', 'ended');

export function createInternet(viewer) {
  const scene = viewer.scene;
  const bbs = scene.primitives.add(new C.BillboardCollection({ scene }));
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  bbs.wbStatic = labels.wbStatic = true; // feste Orte (siehe util.js cullCollection)
  const items = new Map(); // iso → { c, pos, bb, lb, base }
  const state = { on: false, error: null, loading: false, updated: null, ioda: null, cloudflare: null, window: null };

  async function poll() {
    if (state.loading) return;
    state.loading = true;
    try {
      const d = await api('/api/internet');
      bbs.removeAll(); labels.removeAll(); items.clear();
      // Leichte zuerst anlegen: Schwere liegen obenauf
      for (const c of [...d.countries].sort((a, b) => a.level - b.level || a.ongoing - b.ongoing)) {
        const lv = INTERNET_LEVELS[c.level] ?? INTERNET_LEVELS[1];
        const pos = C.Cartesian3.fromDegrees(c.lon, c.lat, 0);
        const base = (c.ongoing ? 0.9 : 0.65) + c.level * 0.08;
        const it = {
          c, pos, base,
          bb: bbs.add({
            position: pos, image: outageIcon(lv.color), scale: base, color: C.Color.WHITE.withAlpha(c.ongoing ? 1 : 0.6),
            scaleByDistance: new C.NearFarScalar(5e5, 1.2, 2e7, 0.6), id: { layer: 'internet', id: c.iso },
          }),
          lb: labels.add({
            position: pos, text: `${c.name.toUpperCase()}${c.ongoing ? '' : tr(' (beendet)', ' (ended)')}`, font: `${c.ongoing ? 'bold ' : ''}11px "Cascadia Mono", Consolas, monospace`,
            fillColor: C.Color.fromCssColorString(lv.color).withAlpha(c.ongoing ? 1 : 0.75), outlineColor: C.Color.BLACK, outlineWidth: 3,
            style: C.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new C.Cartesian2(16, 0), horizontalOrigin: C.HorizontalOrigin.LEFT,
            // Laufende ab „mäßig“ schon aus großer Höhe beschriften, den Rest erst beim Heranzoomen
            distanceDisplayCondition: new C.DistanceDisplayCondition(0, c.ongoing && c.level >= 2 ? 2.5e7 : 7e6),
            id: { layer: 'internet', id: c.iso },
          }),
        };
        items.set(c.iso, it);
      }
      state.updated = d.t;
      state.ioda = d.ioda;
      state.cloudflare = d.cloudflare;
      state.window = [d.from, d.until];
      // Teilausfall der Quellen anzeigen, auch wenn Daten da sind
      state.error = d.ioda !== 'ok' ? d.ioda : (d.cloudflare !== 'ok' && d.cloudflare !== 'aus' ? d.cloudflare : null);
      applyVisibility();
    } catch (err) {
      state.error = err.message;
    } finally {
      state.loading = false;
    }
  }

  function applyVisibility() {
    for (const it of items.values()) it.bb.want = it.lb.want = state.on;
    bbs.wbDirty = labels.wbDirty = true;
  }

  const levelName = (c) => INTERNET_LEVELS[c.level]?.name ?? '–';
  const sub = (c) => `Internet · ${levelName(c)} · ${c.ongoing ? ONGOING : ENDED}`;

  function dashboard(c) {
    const from = Math.floor(Math.min(c.start ?? Date.now(), Date.now() - 86400_000) / 1000) - 3600;
    return `https://ioda.inetintel.cc.gatech.edu/country/${c.iso.toUpperCase()}?from=${from}&until=${Math.floor(Date.now() / 1000)}`;
  }

  return {
    key: 'internet',
    cull: [bbs, labels],
    start() {
      if (state.on) poll();
      // Der Server fragt IODA alle 10 Minuten neu
      state.timer = setInterval(() => { if (state.on) poll(); }, 10 * 60_000);
    },
    stop() { clearInterval(state.timer); },
    tick(now) {
      if (!state.on) return;
      // Laufende starke und schwere Störungen pulsieren leicht
      const k = 1 + 0.12 * Math.sin(now / 380);
      for (const it of items.values()) if (it.c.ongoing && it.c.level >= 3 && it.bb.show) it.bb.scale = it.base * k;
    },
    get state() { return state; },
    setVisible(on) {
      state.on = on;
      if (on && !items.size) poll();
      applyVisibility();
    },
    get count() { return state.on ? items.size : 0; },
    /** Betroffene Länder, laufende und schwere zuerst (wie vom Server sortiert). */
    list: () => [...items.values()].map((it) => it.c).sort((a, b) => (b.ongoing - a.ongoing) || (b.level - a.level) || ((b.drop ?? 0) - (a.drop ?? 0))),
    summary() {
      const all = [...items.values()].map((it) => it.c);
      return {
        on: state.on, error: state.error, updated: state.updated, ioda: state.ioda, cloudflare: state.cloudflare,
        total: all.length, ongoing: all.filter((c) => c.ongoing).length, severe: all.filter((c) => c.ongoing && c.level >= 3).length,
        top: all.filter((c) => c.ongoing).sort((a, b) => b.level - a.level || (b.drop ?? 0) - (a.drop ?? 0)).slice(0, 5)
          .map((c) => ({ id: c.iso, name: c.name, level: c.level, levelName: levelName(c), color: INTERNET_LEVELS[c.level]?.color })),
      };
    },
    position: (id) => items.get(id)?.pos ?? null,
    info(id) {
      const it = items.get(id);
      if (!it) return null;
      const c = it.c;
      const now = Date.now();
      const rows = [
        [tr('Schwere', 'Severity'), `${tr(`${c.level} von 4`, `${c.level} of 4`)} · ${levelName(c)}`],
        ['Status', c.ongoing ? ONGOING : `${ENDED} ${c.end ? fmtTime(c.end) : ''} (${fmtAge(now - (c.end ?? now))})`],
      ];
      if (c.start) {
        rows.push([tr('Beginn', 'Start'), `${fmtTime(c.start)} (${fmtAge(now - c.start)})`]);
        rows.push([tr('Dauer', 'Duration'), `${fmtDur((c.end ?? now) - c.start)}${c.ongoing ? tr(' bisher', ' so far') : ''}`]);
      }
      if (c.drop != null) rows.push([tr('Stärkster Rückgang', 'Largest drop'), `${pct(c.drop)} ${tr('(Mittel über die Störung)', '(average over the outage)')}`]);
      for (const s of c.signals) {
        rows.push([`Signal ${s.name}`, `−${pct(s.drop)} · ${s.ongoing ? tr(`seit ${fmtTime(s.start)}`, `since ${fmtTime(s.start)}`) : `${fmtTime(s.start)} – ${fmtTime(s.end)}`}`]);
      }
      if (c.regions.length) rows.push([tr('Regionen (IODA)', 'Regions (IODA)'), c.regions.join(', ')]);
      for (const o of c.cf) {
        rows.push([tr('Ursache (Cloudflare)', 'Cause (Cloudflare)'), `${o.cause}${o.type ? ` · ${o.type}` : ''}`]);
        if (o.scope) rows.push([tr('Betroffen', 'Affected'), o.scope]);
        if (o.asns.length) rows.push([tr('Netze', 'Networks'), o.asns.join(', ')]);
        rows.push([tr('Zeitraum (Cloudflare)', 'Period (Cloudflare)'), `${fmtTime(o.start)} – ${o.end ? fmtTime(o.end) : tr('andauernd', 'ongoing')}`]);
      }
      if (c.anomalies.length) {
        const a = [...c.anomalies].sort((x, y) => y.start - x.start)[0];
        rows.push([tr('Verkehrseinbruch (Cloudflare)', 'Traffic anomaly (Cloudflare)'), `${fmtTime(a.start)}${a.end ? ` – ${fmtTime(a.end)}` : tr(', andauernd', ', ongoing')} · ${a.status}${c.anomalies.length > 1 ? ` (+${c.anomalies.length - 1})` : ''}`]);
      }
      if (c.episodes > 1) rows.push([tr('Störungen in 48 h', 'Outages in 48 h'), String(c.episodes)]);
      const texts = c.cf.map((o) => o.text).filter(Boolean);
      const cfLink = c.cf.find((o) => o.link)?.link;
      const src = [
        c.src.includes('ioda') ? tr(
          'IODA (Georgia Tech) – automatisch erkannt aus BGP (sichtbare Adressblöcke), Active Probing (antwortende Netze) und Network Telescope (Hintergrundverkehr); Rückgang gegenüber dem üblichen Verlauf.',
          'IODA (Georgia Tech) – detected automatically from BGP (visible address blocks), Active Probing (responding networks) and Network Telescope (background traffic); drop compared with the usual pattern.',
        ) : null,
        c.src.includes('cf') ? `Cloudflare Radar (CC BY-NC 4.0)${cfLink ? `, ${tr('Bericht', 'report')}: ${cfLink}` : ''}.` : null,
      ].filter(Boolean).join(' ');
      return {
        kind: tr('INTERNET-STÖRUNG', 'INTERNET OUTAGE'),
        title: c.name,
        subtitle: `${levelName(c)} · ${c.ongoing ? ONGOING : ENDED}${c.cf[0] ? ` · ${c.cf[0].cause}` : ''}`,
        alert: c.ongoing && c.level >= 3 ? (c.level === 4 ? tr('INTERNET-AUSFALL', 'INTERNET SHUTDOWN') : tr('INTERNET-STÖRUNG', 'INTERNET OUTAGE')) : null,
        rows,
        note: [...texts, `${tr('Quelle', 'Source')}: ${src}`].join('\n\n'),
        link: c.src.includes('ioda') ? dashboard(c) : (cfLink ?? `https://radar.cloudflare.com/${c.iso}`),
        position: it.pos,
      };
    },
    *objects() {
      if (!state.on) return;
      for (const [id, it] of items) yield { layer: 'internet', id, label: it.c.name, sub: sub(it.c), cls: 'event', position: it.pos };
    },
    search(q) {
      const u = q.trim().toLowerCase();
      if (u.length < 2) return [];
      const all = [...items.values()].map((it) => it.c);
      let hits;
      if (/^(internet|ausfall|ausfälle|abschaltung|shutdown|outage|störung)/.test(u)) hits = all.filter((c) => c.ongoing).concat(all.filter((c) => !c.ongoing));
      else if (u.length === 2) hits = all.filter((c) => c.iso === u);
      else hits = all.filter((c) => c.name.toLowerCase().includes(u));
      return hits.slice(0, 5).map((c) => ({ layer: 'internet', id: c.iso, label: `${c.name} – ${tr('Internet-Störung', 'Internet outage')}`, sub: sub(c) }));
    },
  };
}
