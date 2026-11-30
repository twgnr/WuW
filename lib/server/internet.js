// Internet-Störungen je Land:
// - IODA (Internet Outage Detection and Analysis, Georgia Tech): erkennt Ausfälle automatisch aus
//   drei Messreihen – BGP (sichtbare Adressblöcke), Active Probing (antwortende /24-Netze) und dem
//   Network Telescope (Hintergrundrauschen aus dem Land). Öffentliche API ohne Schlüssel.
// - Cloudflare Radar (optional, kostenloser Token in CLOUDFLARE_API_TOKEN): von Hand geprüfte
//   Ausfälle mit Ursache (Stromausfall, staatliche Abschaltung, Kabelschaden, …) und Beschreibung,
//   dazu automatisch erkannte Verkehrseinbrüche. Ohne Token läuft nur IODA.
// Lizenz: IODA-Daten frei für Forschung und Lehre, Quelle „IODA, Georgia Tech“ nennen;
// Cloudflare-Radar-Daten unter CC BY-NC 4.0.
import { cached, mark, UA } from './sources.js';
import { economy } from './economy.js';
import { countryShapes, regionEn } from './countries.js';
import { L } from '../i18n-core.js';

const IODA = 'https://api.ioda.inetintel.cc.gatech.edu/v2';
const CF = 'https://api.cloudflare.com/client/v4/radar';
const WINDOW = 48 * 3600; // s – Rückblick
const GAP = 3600; // s – Ereignisse mit weniger Abstand gelten als eine Störung

export const cloudflareEnabled = () => Boolean(process.env.CLOUDFLARE_API_TOKEN?.trim());

// Messreihen der IODA-Ereignisse (Datenquelle → Kurzname)
// (Kurzname dient auch zum Zusammenfassen – deshalb hier deutsch, die Anzeige übersetzt SIGNAL_EN)
const SIGNALS = {
  bgp: 'BGP',
  'ping-slash24': 'Active Probing',
  'ping-slash24-loss': 'Paketverlust (Probing)',
  'ping-slash24-latency': 'Latenz (Probing)',
  'merit-nt': 'Telescope',
  'ucsd-nt': 'Telescope',
  gtr: 'Google-Verkehr',
  'gtr-norm': 'Google-Verkehr',
  mozilla: 'Mozilla-Telemetrie',
  'upstream-delay-penult-asns': 'Upstream-Verzögerung',
  'upstream-delay-penult-e2e-latency': 'Upstream-Verzögerung',
};
const SIGNAL_EN = {
  'Paketverlust (Probing)': 'Packet loss (probing)', 'Latenz (Probing)': 'Latency (probing)', 'Google-Verkehr': 'Google traffic',
  'Mozilla-Telemetrie': 'Mozilla telemetry', 'Upstream-Verzögerung': 'Upstream delay',
};
const signalName = (name) => L(name, SIGNAL_EN[name] ?? name);

const CAUSES = {
  BLOCKING: L('Sperre', 'blocking'), CABLE_CUT: L('Kabelschaden', 'cable cut'), CYBERATTACK: L('Cyberangriff', 'cyberattack'),
  DNS: L('DNS-Störung', 'DNS failure'), FIRE: L('Brand', 'fire'),
  GOVERNMENT_DIRECTED: L('staatlich angeordnete Abschaltung', 'government-directed shutdown'), MAINTENANCE: L('Wartung', 'maintenance'),
  MECHANICAL: L('mechanischer Schaden', 'mechanical damage'),
  MILITARY_ACTION: L('Kriegshandlung', 'military action'), MISCONFIGURATION: L('Fehlkonfiguration', 'misconfiguration'),
  NATURAL_DISASTER: L('Naturkatastrophe', 'natural disaster'),
  NETWORK_PROBLEM: L('Netzstörung', 'network problem'), POWER_OUTAGE: L('Stromausfall', 'power outage'), SOFTWARE: L('Softwarefehler', 'software bug'),
  TECHNICAL_PROBLEM: L('technisches Problem', 'technical problem'),
  UNKNOWN: L('unbekannt', 'unknown'), WEATHER: L('Unwetter', 'severe weather'),
};
const TYPES = { NATIONWIDE: L('landesweit', 'nationwide'), REGIONAL: 'regional', NETWORK: L('einzelne Netze', 'individual networks'), PLATFORM: L('einzelne Plattform', 'single platform') };
const ANOMALY_STATUS = { VERIFIED: L('bestätigt', 'verified'), TP: L('von Cloudflare geprüft', 'checked by Cloudflare'), UNVERIFIED: L('ungeprüft', 'unverified') };
const key = (s) => String(s ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');

const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

// ───────────────────────── IODA ─────────────────────────

async function iodaGet(path, params, timeout) {
  const res = await fetch(`${IODA}${path}?${new URLSearchParams(params)}`, {
    headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error(`IODA: HTTP ${res.status}${res.status >= 500 ? L(' (Dienst überlastet oder in Wartung)', ' (service overloaded or under maintenance)') : ''}`);
  const j = await res.json();
  if (j.error) throw new Error(`IODA: ${String(j.error).slice(0, 200)}`);
  return j.data ?? [];
}

// Rohdaten: Ereignisse je Land und Messreihe, dazu die Regionen mit Störungen (für die Infoleiste).
// IODA rechnet die Ereignisse bei jeder Anfrage aus den Warnungen neu aus – das dauert. Zehn
// Minuten Laufzeit reichen: Die Messreihen haben 5–10 Minuten Auflösung.
function iodaRaw() {
  return cached('internet:ioda', 10 * 60_000, async () => {
    // Auf 5 Minuten gerundet, damit Wiederholungen dieselbe Anfrage stellen
    const until = Math.floor(Date.now() / 300_000) * 300;
    const from = until - WINDOW;
    // SARIMA-Vorhersagen blendet auch das IODA-Dashboard aus (zu viele Fehlalarme)
    const base = { from, until, ignoreMethods: '*.sarima' };
    // extendWindow: so weit vor „from“ sucht IODA den Beginn noch laufender Störungen (Standard 14 Tage –
    // eine Woche genügt und entlastet die Abfrage; bei den Regionen reicht ein Tag)
    const [ev, reg] = await Promise.allSettled([
      iodaGet('/outages/events', { ...base, entityType: 'country', format: 'codf', limit: 5000, extendWindow: 7 * 86400 }, 90000),
      iodaGet('/outages/summary', { ...base, entityType: 'region', limit: 2000, extendWindow: 86400 }, 90000),
    ]);
    if (ev.status === 'rejected') {
      mark('ioda', false, ev.reason?.message);
      throw ev.reason;
    }
    const events = [];
    for (const e of ev.value) {
      const iso = /^country\/([A-Za-z]{2})$/.exec(e.location ?? '')?.[1]?.toLowerCase();
      if (!iso || !Number.isFinite(e.start) || !Number.isFinite(e.duration)) continue;
      const min = Math.max(1, e.duration / 60);
      events.push({
        iso, en: e.location_name ?? iso.toUpperCase(), ds: e.datasource ?? '', method: e.method ?? '',
        start: e.start, end: e.start + e.duration, ongoing: e.start + e.duration >= until - 60,
        // IODA zählt je Messpunkt Rückgang in % × Minuten – geteilt durch die Dauer: mittlerer Rückgang
        drop: Math.min(100, (e.score ?? 0) / min), score: e.score ?? 0,
      });
    }
    // Regionen: Land aus den Merkmalen (country_code) oder aus der fqid „geo.netacuity.AS.IR.1080“
    const regions = [];
    if (reg.status === 'fulfilled') {
      for (const s of reg.value) {
        const ent = s.entity ?? {};
        const a = ent.attrs ?? {};
        const iso = (a.country_code ?? /\.([A-Z]{2})\.\d+$/.exec(a.fqid ?? '')?.[1])?.toLowerCase();
        if (!iso || !ent.name) continue;
        regions.push({ iso, code: String(ent.code), name: ent.name, score: s.scores?.overall ?? 0, n: s.event_cnt ?? 0 });
      }
    }
    const nIso = new Set(events.map((e) => e.iso)).size;
    mark('ioda', true, L(
      `${nIso} Länder mit Störungen (48 h)${reg.status === 'rejected' ? ', Regionen nicht abrufbar' : ''}`,
      `${nIso} countries with outages (48 h)${reg.status === 'rejected' ? ', regions unavailable' : ''}`,
    ));
    return { from, until, events, regions };
  }, { swr: true });
}

// Ereignisse eines Landes zu Störungen bündeln: überlappend oder weniger als eine Stunde auseinander.
function episodes(list) {
  const out = [];
  for (const e of [...list].sort((a, b) => a.start - b.start)) {
    const cur = out.at(-1);
    if (cur && e.start <= cur.end + GAP) {
      cur.events.push(e);
      cur.end = Math.max(cur.end, e.end);
      cur.ongoing ||= e.ongoing;
    } else {
      out.push({ start: e.start, end: e.end, ongoing: e.ongoing, events: [e] });
    }
  }
  for (const ep of out) {
    ep.drop = Math.max(...ep.events.map((e) => e.drop));
    ep.ds = [...new Set(ep.events.map((e) => SIGNALS[e.ds] ?? e.ds))];
    ep.level = levelOf(ep);
  }
  return out;
}

// Schwere 1–4 aus dem stärksten mittleren Rückgang; zwei oder mehr Messreihen zugleich: eine Stufe
// höher (dann ist es kaum ein Messfehler). Kurze Aussetzer unter 20 Minuten höchstens Stufe 2.
function levelOf(ep) {
  let l = ep.drop >= 50 ? 4 : ep.drop >= 25 ? 3 : ep.drop >= 10 ? 2 : 1;
  if (ep.ds.length >= 2) l = Math.min(4, l + 1);
  if (ep.end - ep.start < 20 * 60) l = Math.min(2, l);
  return l;
}

// ───────────────────────── Cloudflare Radar ─────────────────────────

async function cfGet(path, params) {
  const res = await fetch(`${CF}${path}?${new URLSearchParams(params)}`, {
    headers: { 'User-Agent': UA, Accept: 'application/json', Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN.trim()}` },
    signal: AbortSignal.timeout(30000),
  });
  let j = null;
  try { j = await res.json(); } catch { /* keine JSON-Antwort */ }
  if (!res.ok || j?.success === false) {
    const msg = j?.errors?.[0]?.message ?? `HTTP ${res.status}`;
    // Cloudflare meldet einen falschen Token mit HTTP 400 (Code 9106) oder 401/403
    const auth = [400, 401, 403].includes(res.status) && /auth|token|header/i.test(msg);
    throw Object.assign(new Error(`Cloudflare Radar: ${msg}${auth ? L(' – Token im Einrichtungsassistenten prüfen', ' – check the token in the setup wizard') : ''}`), { status: auth ? 401 : 502 });
  }
  return j.result ?? {};
}

function cfRaw() {
  return cached('internet:cf', 15 * 60_000, async () => {
    try {
      // Ausfälle: von Cloudflare geprüft und beschrieben; eine Woche, damit lange Abschaltungen nicht fehlen
      const [ann, anom] = await Promise.all([
        cfGet('/annotations/outages', { dateRange: '7d', limit: '200', format: 'JSON' }),
        cfGet('/traffic_anomalies', { dateRange: '2d', type: 'LOCATION', limit: '200', format: 'JSON' }),
      ]);
      const cutoff = Date.now() - WINDOW * 1000;
      const outages = [];
      for (const a of ann.annotations ?? []) {
        const start = Date.parse(a.startDate), end = a.endDate ? Date.parse(a.endDate) : null;
        if (!Number.isFinite(start) || (end != null && end < cutoff)) continue;
        const cause = key(a.outage?.outageCause), type = key(a.outage?.outageType);
        outages.push({
          id: String(a.id), locations: (a.locations ?? []).map((l) => String(l).toLowerCase()),
          start, end, cause: CAUSES[cause] ?? (a.outage?.outageCause || CAUSES.UNKNOWN), causeKey: cause,
          type: TYPES[type] ?? (a.outage?.outageType || ''), typeKey: type,
          scope: a.scope || null, text: String(a.description ?? '').slice(0, 800) || null,
          asns: (a.asnsDetails ?? []).map((x) => (x.name ? `${x.name} (AS${x.asn})` : `AS${x.asn}`)).slice(0, 8),
          link: /^https:\/\//.test(a.linkedUrl ?? '') ? a.linkedUrl : null,
        });
      }
      const anomalies = [];
      for (const x of anom.trafficAnomalies ?? []) {
        const iso = x.locationDetails?.code?.toLowerCase();
        const start = Date.parse(x.startDate);
        if (!iso || !Number.isFinite(start)) continue;
        anomalies.push({ iso, start, end: x.endDate ? Date.parse(x.endDate) : null, status: ANOMALY_STATUS[x.status] ?? x.status ?? '', verified: x.status !== 'UNVERIFIED', outageId: x.outageId ?? null });
      }
      mark('cfradar', true, L(`${outages.length} Ausfälle, ${anomalies.length} Verkehrseinbrüche`, `${outages.length} outages, ${anomalies.length} traffic anomalies`));
      return { outages, anomalies };
    } catch (err) {
      mark('cfradar', false, err.message);
      throw err;
    }
  }, { swr: true });
}

// ───────────────────────── Ländermittelpunkte ─────────────────────────

// Factbook-Mittelpunkte (gespeichert, ohne Abruf), für fehlende Länder die Mitte der größten Fläche
// aus den Natural-Earth-Grenzen (etwa Kosovo, das im Factbook keinen Länder-Code hat).
async function centers(cacheDir) {
  const out = new Map();
  const [eco, shapes] = await Promise.allSettled([economy(cacheDir), countryShapes(cacheDir)]);
  if (eco.status === 'fulfilled') {
    for (const c of Object.values(eco.value.data)) if (c.iso && Number.isFinite(c.lat)) out.set(c.iso, { name: c.name, lat: r2(c.lat), lon: r2(c.lon) });
  }
  if (shapes.status === 'fulfilled') {
    for (const s of shapes.value.data) {
      if (out.has(s.iso)) continue;
      let best = null;
      for (const p of s.polys) if (!best || p[0].length > best.length) best = p[0];
      if (!best?.length) continue;
      let x = 0, y = 0;
      for (const [lon, lat] of best) { x += lon; y += lat; }
      out.set(s.iso, { name: s.name, lat: r2(y / best.length), lon: r2(x / best.length) });
    }
  }
  return out;
}

let displayNames = null;
function germanName(iso, fallback) {
  try {
    displayNames ??= new Intl.DisplayNames(['de'], { type: 'region' });
    const n = displayNames.of(iso.toUpperCase());
    return n && n !== iso.toUpperCase() ? n : fallback;
  } catch { return fallback; }
}
// Ländername in beiden Sprachen (für die Anzeige). fallback kann schon ein L()-Wert sein (economy,
// countryShapes) – nur einsetzen, nicht bearbeiten. Englisch ersatzweise der IODA-Name (englisch).
const countryName = (iso, fallback, en) => L(germanName(iso, fallback), regionEn(iso, en || fallback));

// ───────────────────────── Zusammenführen ─────────────────────────

/**
 * Länder mit Internet-Störungen der letzten 48 Stunden:
 * { t, from, until, cloudflare: 'aus' | 'ok' | Fehlertext, countries: [{ iso, name, lat, lon, level, ongoing,
 *   start, end, drop, d24, signals: [{ name, start, end, drop, ongoing }], episodes, regions: [Name],
 *   cf: [{ cause, type, scope, text, asns, start, end, link }], anomalies: [{ start, end, status }], src: ['ioda', 'cf'] }] }
 * Zeiten in ms; end null = dauert an. drop: stärkster mittlerer Rückgang einer Messreihe in %.
 */
export function internetOutages(cacheDir) {
  return cached('internet', 5 * 60_000, async () => {
    const withCf = cloudflareEnabled();
    const [io, cf, pos] = await Promise.allSettled([iodaRaw(), withCf ? cfRaw() : Promise.resolve(null), centers(cacheDir)]);
    if (io.status === 'rejected' && (!withCf || cf.status === 'rejected')) throw io.reason;
    const ioda = io.status === 'fulfilled' ? io.value.data : null;
    const cfd = withCf && cf.status === 'fulfilled' ? cf.value.data : null;
    const where = pos.status === 'fulfilled' ? pos.value : new Map();
    const nowS = Date.now() / 1000;
    const until = ioda?.until ?? Math.floor(nowS);
    const byIso = new Map();
    const entry = (iso, en) => {
      if (!byIso.has(iso)) byIso.set(iso, { iso, en, level: 0, ongoing: false, start: null, end: null, drop: null, d24: null, signals: [], episodes: 0, regions: [], cf: [], anomalies: [], src: [] });
      return byIso.get(iso);
    };

    // IODA: je Land die maßgebliche Störung – die laufende, sonst die schwerste, bei Gleichstand die jüngste
    if (ioda) {
      const groups = new Map();
      for (const e of ioda.events) {
        if (!groups.has(e.iso)) groups.set(e.iso, []);
        groups.get(e.iso).push(e);
      }
      for (const [iso, list] of groups) {
        const eps = episodes(list);
        const main = [...eps].sort((a, b) => (b.ongoing - a.ongoing) || (b.level - a.level) || (b.start - a.start))[0];
        const c = entry(iso, list[0].en);
        c.src.push('ioda');
        c.level = main.level;
        c.ongoing = main.ongoing;
        c.start = main.start * 1000;
        c.end = main.ongoing ? null : main.end * 1000;
        c.drop = r1(main.drop);
        c.episodes = eps.length;
        // Für die Länderfarben: stärkster Rückgang aller Ereignisse, die in den letzten 24 h liefen
        const recent = list.filter((e) => e.end >= until - 86400);
        c.d24 = recent.length ? r1(Math.max(...recent.map((e) => e.drop))) : null;
        // Messreihen der maßgeblichen Störung, zusammengefasst nach Name
        const sig = new Map();
        for (const e of main.events) {
          const name = SIGNALS[e.ds] ?? e.ds;
          const s = sig.get(name) ?? { name, start: e.start, end: e.end, drop: 0, ongoing: false };
          s.start = Math.min(s.start, e.start); s.end = Math.max(s.end, e.end);
          s.drop = Math.max(s.drop, e.drop); s.ongoing ||= e.ongoing;
          sig.set(name, s);
        }
        c.signals = [...sig.values()].sort((a, b) => b.drop - a.drop)
          .map((s) => ({ name: signalName(s.name), start: s.start * 1000, end: s.ongoing ? null : s.end * 1000, drop: r1(s.drop), ongoing: s.ongoing }));
      }
      // Regionen mit Störungen, stärkste zuerst (nur für Länder, die IODA ohnehin meldet)
      for (const r of [...ioda.regions].sort((a, b) => b.score - a.score)) {
        const c = byIso.get(r.iso);
        if (c && c.regions.length < 8) c.regions.push(r.name);
      }
    }

    // Cloudflare: geprüfte Ausfälle mit Ursache – auch für Länder, die IODA nicht meldet
    if (cfd) {
      for (const o of cfd.outages) {
        for (const iso of o.locations) {
          const c = entry(iso, iso.toUpperCase());
          if (!c.src.includes('cf')) c.src.push('cf');
          c.cf.push({ cause: o.cause, type: o.type, scope: o.scope, text: o.text, asns: o.asns, start: o.start, end: o.end, link: o.link });
          // Eigene Schwere, wo IODA nichts sieht: landesweit/staatlich angeordnet schwer, sonst mittel
          const lv = o.typeKey === 'NATIONWIDE' || o.causeKey === 'GOVERNMENT_DIRECTED' || o.causeKey === 'MILITARY_ACTION' ? 3 : 2;
          if (!c.src.includes('ioda') || (o.end == null && c.level < lv)) {
            c.level = Math.max(c.level, lv);
            if (!c.src.includes('ioda')) {
              c.ongoing ||= o.end == null;
              c.start = c.start == null ? o.start : Math.min(c.start, o.start);
              c.end = c.ongoing ? null : Math.max(c.end ?? 0, o.end ?? 0);
            }
          }
        }
      }
      for (const a of cfd.anomalies) {
        const c = byIso.get(a.iso) ?? (a.verified ? entry(a.iso, a.iso.toUpperCase()) : null);
        if (!c) continue; // ungeprüfte Einbrüche nur dort zeigen, wo ohnehin eine Störung gemeldet ist
        if (!c.src.includes('cf')) c.src.push('cf');
        c.anomalies.push({ start: a.start, end: a.end, status: a.status });
        if (!c.level) {
          c.level = 1;
          c.start = a.start; c.end = a.end; c.ongoing = a.end == null;
        }
      }
    }

    const countries = [];
    for (const c of byIso.values()) {
      const p = where.get(c.iso);
      if (!p) continue; // ohne Mittelpunkt (sehr kleine Gebiete) nicht darstellbar
      const { en, ...rest } = c;
      countries.push({ ...rest, name: countryName(c.iso, p.name || en, en), lat: p.lat, lon: p.lon });
    }
    countries.sort((a, b) => (b.ongoing - a.ongoing) || (b.level - a.level) || ((b.drop ?? 0) - (a.drop ?? 0)));
    return {
      t: Date.now(), from: (ioda?.from ?? until - WINDOW) * 1000, until: until * 1000,
      // 'ok' und 'aus' sind Kennungen (der Browser vergleicht sie), sonst Fehlertext
      ioda: ioda ? 'ok' : (io.reason?.message ?? L('Fehler', 'Error')),
      cloudflare: !withCf ? 'aus' : cfd ? 'ok' : (cf.reason?.message ?? L('Fehler', 'Error')),
      countries,
    };
  });
}
