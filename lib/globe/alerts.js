// Merkliste mit Alarm: prüft alle 15 Sekunden die geladenen Ebenen gegen die Regeln des Nutzers
// und meldet Neues an die Oberfläche (ui.onAlert). Jede Meldung kommt nur einmal.
import { clock, store } from './util.js';
import { MIL_CATS } from './miltypes.js';
import { countryName } from './icao.js';
import { tr, LOCALE } from '../i18n.js';

export const ALERT_DEFAULTS = {
  quake: 6,          // Beben ab dieser Magnitude (null = aus)
  emergency: true,   // Notfall-Squawk 7500/7600/7700
  callsigns: '',     // Rufzeichen oder Anfänge, durch Komma getrennt (z. B. "DLH400, AFR")
  launch: true,      // Raketenstart in 15 Minuten oder Übertragung läuft
  tsunami: true,     // Tsunami-Warnung, -Vorwarnung oder -Beobachtung
  storm: true,       // neuer Tropensturm
  volcano: false,    // neuer Ausbruch im Wochenbericht
  dwd: 3,            // Wetterwarnung des DWD ab dieser Stufe (1–4, null = aus)
  nina: true,        // Warnung des Bevölkerungsschutzes (NINA) mit hoher oder extremer Gefahr
  spacewx: true,     // Weltraumwetter: Flare ab M5, Sturm ab G3, Strahlung ab S2, CME Richtung Erde
  conflict: 10,      // neuer Ort mit Kampfmeldungen ab so vielen Meldungen (null = aus)
  milCountries: '',  // Militärflüge dieser Länder (ISO-Codes, z. B. "RU, CN")
  milCats: [],       // Militärflüge dieser Arten (tanker, isr, bomber, drone, fighter, …)
  milRegion: null,   // nur in diesem Ausschnitt [West, Süd, Ost, Nord] (Grad), null = überall
  popup: true,       // Meldungen oben einblenden (sonst nur die Zahl am ALARM-Knopf)
  notify: false,     // zusätzlich als Systembenachrichtigung
  fly: false,        // bei jeder Meldung dorthin fliegen
};

export function createAlerts(engine, ui) {
  const { layers } = engine;
  let rules = { ...ALERT_DEFAULTS, ...store.get('alerts', {}) };
  const seen = new Set();
  // Notfall-Squawks: Schlüssel → { first, reports: Set(fixT) }. Ein einzelner gestörter Datensatz
  // (etwa 7500 bei einem Linienflug) soll keinen Alarm auslösen.
  const emgWatch = new Map();
  const EMG_REPORTS = 2;
  const EMG_SPAN_MS = 30_000;
  let first = true;
  let conflictPrimed = false; // Orte, die beim Start schon bekannt sind, nicht melden
  let timer = null;
  let firstTimer = null;

  // a: { level, title, text, layer, id (Objekt), quiet (beim Start nicht melden) }
  function emit(key, { id: objId, quiet, ...a }) {
    if (seen.has(key)) return;
    seen.add(key);
    // Beim ersten Durchlauf nach dem Start nur aktuelle Lagen melden, nicht alles Vorhandene.
    if (first && quiet) return;
    ui.onAlert({ ...a, id: key, objId, time: Date.now(), popup: rules.popup !== false });
    if (rules.notify && typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
      try { new Notification(`WUW: ${a.title}`, { body: a.text, tag: key }); } catch { /* nicht erlaubt */ }
    }
    if (rules.fly && a.layer) engine.tracker.select(a.layer, objId, { fly: true });
  }

  function check() {
    if (!clock.live) return; // in der Zeitreise keine Alarme
    const now = Date.now();
    if (rules.quake != null) {
      for (const q of layers.quakes.list?.() ?? []) {
        // ohne Magnitude kein Alarm (sonst wirft toFixed und alle weiteren Regeln fallen aus)
        if (Number.isFinite(q.mag) && q.mag >= rules.quake && now - q.time < 2 * 3600_000) {
          emit(`q:${q.id}`, { level: q.mag >= 7 ? 'high' : 'mid', title: `${tr('Erdbeben', 'Earthquake')} M ${q.mag.toFixed(1)}`, text: q.place ?? '', layer: 'quakes', id: q.id, quiet: now - q.time > 30 * 60_000 });
        }
      }
    }
    if (rules.emergency) {
      const active = new Set();
      for (const f of layers.flights.emergencies()) {
        const key = `e:${f.id}:${f.emg ?? f.sq}`;
        active.add(key);
        // Erst melden, wenn der Notfall in mehreren Positionsmeldungen über eine halbe Minute steht.
        let w = emgWatch.get(key);
        if (!w) { w = { first: now, reports: new Set() }; emgWatch.set(key, w); }
        if (f.fixT != null) w.reports.add(f.fixT);
        if (w.reports.size < EMG_REPORTS || now - w.first < EMG_SPAN_MS) continue;
        const what = f.emg ? `${tr('Notfall', 'Emergency')}: ${f.emg}` : { 7500: tr('Squawk 7500 – Entführung', 'Squawk 7500 – hijacking'), 7600: tr('Squawk 7600 – Funkausfall', 'Squawk 7600 – radio failure'), 7700: tr('Squawk 7700 – Notfall', 'Squawk 7700 – emergency') }[f.sq];
        emit(key, { level: 'high', title: f.name, text: what, layer: 'flights', id: f.id });
      }
      // Verschwundene Notfälle vergessen: Taucht derselbe wieder auf, beginnt die Prüfung neu.
      for (const key of emgWatch.keys()) if (!active.has(key)) emgWatch.delete(key);
    }
    const prefixes = String(rules.callsigns ?? '').toUpperCase().split(/[\s,;]+/).filter((p) => p.length >= 2);
    for (const f of layers.flights.findCallsigns(prefixes)) {
      emit(`c:${f.id}:${f.name}`, { level: 'info', title: f.name, text: tr('Flug aus der Merkliste ist in der Luft', 'Flight from your watchlist is airborne'), layer: 'flights', id: f.id });
    }
    if (rules.launch) {
      for (const l of layers.launches.list?.() ?? []) {
        const dt = Date.parse(l.net) - now;
        if (l.live) emit(`ll:${l.id}`, { level: 'mid', title: l.name, text: tr('Übertragung läuft', 'Livestream running'), layer: 'launches', id: l.pad });
        else if (dt > 0 && dt < 15 * 60_000) emit(`l:${l.id}`, { level: 'mid', title: l.name, text: tr(`Start in ${Math.round(dt / 60_000)} min`, `Launch in ${Math.round(dt / 60_000)} min`), layer: 'launches', id: l.pad });
      }
    }
    if (rules.tsunami) {
      for (const t of layers.tsunami.list?.() ?? []) {
        if (['warning', 'advisory', 'watch', 'threat'].includes(t.level)) {
          emit(`t:${t.id}`, { level: 'high', title: tr(`Tsunami-${t.levelText}`, `Tsunami ${t.levelText}`), text: t.title, layer: 'tsunami', id: t.id });
        }
      }
    }
    if (rules.storm) {
      for (const s of layers.storms.list?.() ?? []) {
        if (s.current) emit(`s:${s.id}`, { level: s.alert === 'Red' ? 'high' : 'mid', title: `${tr('Tropensturm', 'Tropical storm')} ${s.name}`, text: s.countries || tr('auf See', 'at sea'), layer: 'storms', id: s.id, quiet: true });
      }
    }
    if (rules.volcano) {
      for (const v of layers.volcanoes.active?.() ?? []) {
        if (/New Eruptive/.test(v.kind)) emit(`v:${v.id}:${v.kind}`, { level: 'mid', title: `${tr('Vulkan', 'Volcano')} ${v.name}`, text: tr('Neuer Ausbruch (Wochenbericht)', 'New eruption (weekly report)'), layer: 'volcanoes', id: v.id, quiet: true });
      }
    }
    if (rules.dwd != null) {
      for (const w of layers.dwd.list()) {
        // Beim Start schon laufende Warnungen nur melden, wenn sie extrem sind
        if (w.level >= rules.dwd) emit(`w:${w.id}`, { level: w.level >= 3 ? 'high' : 'mid', title: `DWD: ${w.headline}`, text: w.levelText, layer: 'dwd', id: w.id, quiet: w.level < 4 });
      }
    }
    if (rules.nina) {
      for (const w of layers.nina.list()) {
        if (w.level >= 3) emit(`n:${w.id}`, { level: 'high', title: w.title, text: `${tr('Bevölkerungsschutz', 'Civil protection')} (${w.srcName})`, layer: 'nina', id: w.id, quiet: w.level < 4 });
      }
    }
    const swx = rules.spacewx ? layers.spacewx?.summary() : null;
    if (swx) {
      for (const f of swx.flares) {
        const strong = /^X/.test(f.cls) || (/^M/.test(f.cls) && parseFloat(f.cls.slice(1)) >= 5);
        if (strong && now - f.max < 2 * 3600_000) {
          emit(`fl:${f.max}`, { level: /^X/.test(f.cls) ? 'high' : 'mid', title: `${tr('Sonnen-Flare', 'Solar flare')} ${f.cls}`, text: tr('Kurzwellen-Funkausfall auf der Tagseite möglich', 'Shortwave radio blackout possible on the dayside'), quiet: now - f.max > 30 * 60_000 });
        }
      }
      const day = new Date(now).toISOString().slice(0, 10);
      if (swx.noaa.G >= 3) emit(`g:${day}:${swx.noaa.G}`, { level: 'high', title: `${tr('Geomagnetischer Sturm', 'Geomagnetic storm')} G${swx.noaa.G}`, text: tr('Stromnetze und GPS gestört, Polarlichter weit im Süden', 'Power grids and GPS disrupted, aurora far to the south') });
      if (swx.noaa.S >= 2) emit(`s:${day}:${swx.noaa.S}`, { level: 'high', title: `${tr('Strahlungssturm', 'Radiation storm')} S${swx.noaa.S}`, text: tr('Polflüge und Satelliten betroffen', 'Polar flights and satellites affected') });
      for (const { c, hit } of swx.earthCmes) {
        if (hit.at < now) continue;
        emit(`cme:${c.id}`, {
          level: 'mid', title: tr('Sonnensturm Richtung Erde', 'Solar storm heading for Earth'),
          text: tr(`CME mit ${Math.round(c.speed)} km/s, Ankunft`, `CME at ${Math.round(c.speed)} km/s, arrival`) + ` ${new Date(hit.at).toLocaleString(LOCALE, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}${hit.glancing ? tr(' (streifend)', ' (glancing)') : ''}`,
        });
      }
    }
    if (rules.conflict != null) {
      const spots = (layers.conflict?.list() ?? []).filter((s) => (s.kind === 'war' || s.kind === 'acled') && s.reports >= rules.conflict);
      if (!conflictPrimed && layers.conflict?.state.loaded) {
        for (const s of spots) seen.add(`k:${s.id}`);
        conflictPrimed = true;
      }
      for (const s of spots) {
        emit(`k:${s.id}`, {
          level: 'mid', title: `${tr('Kampfmeldungen', 'Combat reports')}: ${s.name}`, text: `${s.country} · ${s.reports} ${s.kind === 'acled' ? tr('Ereignisse (ACLED)', 'events (ACLED)') : tr('Artikel', 'articles')}`,
          layer: 'conflict', id: s.id,
        });
      }
    }
    const ccs = String(rules.milCountries ?? '').toLowerCase().split(/[\s,;]+/).filter((c) => /^[a-z]{2}$/.test(c));
    const cats = rules.milCats ?? [];
    if (ccs.length || cats.length) {
      const r = rules.milRegion;
      const inRegion = (lat, lon) => !r || (lat >= r[1] && lat <= r[3] && (r[0] <= r[2] ? lon >= r[0] && lon <= r[2] : lon >= r[0] || lon <= r[2]));
      for (const a of layers.flights.milList()) {
        if (!(ccs.includes(a.cc) || cats.includes(a.mcat)) || !inRegion(a.lat, a.lon)) continue;
        emit(`m:${a.id}`, {
          level: 'info', title: a.name,
          text: [a.cc ? countryName(a.cc) : tr('Land unbekannt', 'Country unknown'), MIL_CATS[a.mcat]?.name, a.type, r ? tr('in der Region', 'in the region') : null].filter(Boolean).join(' · '),
          layer: 'flights', id: a.id,
        });
      }
    }
    first = false;
  }

  return {
    start() {
      // Erst prüfen, wenn die Ebenen ihre Daten haben
      firstTimer = setTimeout(check, 20_000);
      timer = setInterval(check, 15_000);
    },
    stop() { clearTimeout(firstTimer); clearInterval(timer); },
    get rules() { return rules; },
    setRules(next) {
      rules = { ...rules, ...next };
      store.set('alerts', rules);
      if (next.notify && typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission();
      return rules;
    },
    check,
  };
}
