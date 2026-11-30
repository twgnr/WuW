// Flächige Überlagerungen auf dem Globus: Regenradar (mit Zeitraffer), Wolken, Blitze, Polarlicht
// und Satellitenkarten der NASA. Alle liegen als Bildebenen über der Grundkarte und unter den
// Ortsnamen; die Reihenfolge untereinander legt `wbRank` fest (siehe engine.js).
import { C, api } from './util.js';
import { LOCALE, tr } from '../i18n.js';

const RADAR_ALPHA = 0.7;

// ── Regenradar: die letzten zwei Stunden in Zwanzig-Minuten-Schritten (RainViewer) ──
// Die Bilder des Zeitraffers werden erst geladen, wenn sie an der Reihe sind; der erste Durchlauf baut sich auf.
export function createRadar(viewer, ui) {
  const layers = new Map(); // Kachel-Adresse -> Bildebene
  let frames = [];
  let index = -1;
  let on = false;
  let playing = false;
  let playTimer = null;
  let refreshTimer = null;

  function layerFor(frame) {
    let layer = layers.get(frame.url);
    if (!layer) {
      layer = viewer.imageryLayers.addImageryProvider(new C.UrlTemplateImageryProvider({
        // Große Kacheln und begrenzte Tiefe: RainViewer erlaubt nur 500 Abrufe pro Minute.
        url: frame.url, tileWidth: 512, tileHeight: 512, maximumLevel: 6, credit: new C.Credit(tr('Regenradar: RainViewer', 'Rain radar: RainViewer')),
      }), 1);
      layer.alpha = 0;
      layer.wbRank = 4;
      layers.set(frame.url, layer);
    }
    return layer;
  }

  function report() {
    ui.onRadar(on && frames[index] ? { time: frames[index].time, playing, live: index === frames.length - 1 } : null);
  }

  function show(i) {
    if (!frames.length) return;
    index = Math.max(0, Math.min(frames.length - 1, i));
    const current = layerFor(frames[index]);
    for (const layer of layers.values()) layer.alpha = layer === current ? RADAR_ALPHA : 0;
    report();
  }

  async function load() {
    const r = await api('/api/radar');
    if (!on) return;
    // Jedes zweite Bild (20-Minuten-Schritte) genügt für den Zeitraffer und halbiert die Abrufe.
    frames = r.frames.filter((_, i) => (r.frames.length - 1 - i) % 2 === 0);
    // Ebenen von Bildern, die aus dem Zwei-Stunden-Fenster gefallen sind, wieder freigeben.
    const keep = new Set(frames.map((f) => f.url));
    for (const [url, layer] of layers) {
      if (!keep.has(url)) { viewer.imageryLayers.remove(layer, true); layers.delete(url); }
    }
    if (!playing) show(frames.length - 1);
  }

  function stopPlay() {
    clearTimeout(playTimer);
    playTimer = null;
    playing = false;
  }

  function step() {
    const next = (index + 1) % frames.length;
    show(next);
    // Auf dem aktuellen Bild kurz verweilen, bevor die Schleife neu beginnt.
    playTimer = setTimeout(step, next === frames.length - 1 ? 2200 : 800);
  }

  function clear() {
    stopPlay();
    clearInterval(refreshTimer);
    refreshTimer = null;
    for (const layer of layers.values()) viewer.imageryLayers.remove(layer, true);
    layers.clear();
    frames = [];
    index = -1;
  }

  return {
    async set(value) {
      clear();
      on = value;
      if (!on) { report(); return false; }
      refreshTimer = setInterval(() => load().catch(() => {}), 5 * 60_000);
      try { await load(); } catch (err) { ui.toast(`${tr('Regenradar', 'Rain radar')}: ${err.message}`); }
      return true;
    },
    /** Zeitraffer starten oder anhalten. Beim Anhalten springt die Anzeige auf das aktuelle Bild. */
    play(value) {
      if (!on || !frames.length) return;
      stopPlay();
      if (value) {
        playing = true;
        show(0);
        playTimer = setTimeout(step, 900);
      } else show(frames.length - 1);
    },
    destroy() { on = false; clear(); },
  };
}

// ── Wolken: Infrarot-Weltbild der geostationären Wettersatelliten (EUMETSAT, alle 3 h) ──
// Das Infrarotbild ist undurchsichtig grau: kalte Wolkenobergrenzen hell, warmer Boden dunkel.
// Jede Kachel wird deshalb umgerechnet – Helligkeit wird Deckkraft, der Boden wird durchsichtig.
// Meer und Boden liegen im Mittel um 110, kalter Winterboden bis etwa 130, hohe Wolken bis über 200.
// Tiefe Wolken sind nachts im Infrarot kaum wärmer als der Boden und bleiben deshalb fast unsichtbar.
const CLOUD_LOW = 115;  // bis zu diesem Grauwert ganz durchsichtig
const CLOUD_HIGH = 210; // ab hier volle Deckkraft
const CLOUD_CURVE = 1.1;

function cloudsOnly(img) {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    const t = Math.max(0, Math.min(1, (px[i] - CLOUD_LOW) / (CLOUD_HIGH - CLOUD_LOW)));
    px[i] = px[i + 1] = px[i + 2] = 230 + 25 * t;
    px[i + 3] = px[i + 3] * t ** CLOUD_CURVE;
  }
  g.putImageData(data, 0, 0);
  // Cesium lädt Kacheln als ImageBitmap, das schon gespiegelt ist (beim Hochladen ignoriert WebGL das
  // Spiegeln für ImageBitmaps). Eine Leinwand würde dagegen noch einmal gespiegelt – jede Kachel stünde
  // auf dem Kopf. Deshalb in derselben Form zurückgeben, in der sie kam.
  if (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) {
    img.close();
    return createImageBitmap(canvas);
  }
  return canvas;
}

export function createClouds(viewer, ui) {
  const layers = viewer.imageryLayers;
  let layer = null;
  let on = false;
  let timer = null;
  let stamp = null;
  let replay = null; // Zeitreise: gezeigter Zeitpunkt (ms), sonst null

  async function load() {
    const r = await api('/api/clouds');
    // In der Zeitreise das Bild des passenden Drei-Stunden-Termins, sonst das neueste.
    const time = replay == null ? r.time : new Date(Math.min(Date.parse(r.time), Math.floor(replay / 10_800_000) * 10_800_000)).toISOString();
    if (!on || time === stamp) return;
    const provider = new C.WebMapServiceImageryProvider({
      url: r.url, layers: r.layer,
      // Mit Zeitangabe, sonst hielte der Browser alte Kacheln bis zu sieben Tage fest.
      parameters: { format: 'image/png', transparent: true, styles: '', time },
      tilingScheme: new C.GeographicTilingScheme(), maximumLevel: 5,
      credit: new C.Credit(tr('Wolken: EUMETSAT', 'Clouds: EUMETSAT')),
    });
    const request = provider.requestImage.bind(provider);
    provider.requestImage = (x, y, level, req) => request(x, y, level, req)?.then(cloudsOnly);
    if (!on) return;
    const next = new C.ImageryLayer(provider, { alpha: 0.95 });
    next.wbRank = 2;
    layers.add(next);
    if (layer) layers.remove(layer, true);
    layer = next;
    stamp = time;
    const t = new Date(time).toLocaleString(LOCALE, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    ui.onOverlayInfo('clouds', tr(`Satellitenbild von ${t}`, `Satellite image from ${t}`));
  }

  function clear() {
    clearInterval(timer);
    timer = null;
    if (layer) layers.remove(layer, true);
    layer = null;
    stamp = null;
    ui.onOverlayInfo('clouds', null);
  }

  return {
    async set(value) {
      clear();
      on = value;
      if (!on) return false;
      timer = setInterval(() => load().catch(() => {}), 20 * 60_000);
      try { await load(); } catch (err) { ui.toast(`${tr('Wolken', 'Clouds')}: ${err.message}`); }
      return true;
    },
    /** Zeitreise: Bild zum Zeitpunkt t (ms) zeigen, null = wieder das neueste. */
    setTime(t) {
      const before = replay == null ? null : Math.floor(replay / 10_800_000);
      replay = t;
      const after = t == null ? null : Math.floor(t / 10_800_000);
      if (on && before !== after) load().catch(() => {});
    },
    destroy() { on = false; clear(); },
  };
}

// ── DWD-Radar: Niederschlag über Deutschland und den Nachbarländern, 1 km, alle 5 Minuten ──
// Direkt vom Geoserver des DWD (erlaubt Abrufe aus dem Browser). Außerhalb des Messbereichs legt der
// Dienst einen halbdurchsichtigen grauen Schleier über die Karte und zieht einen Rand um die
// Reichweite; beides wird je Kachel entfernt.
const DWD_WMS = 'https://maps.dwd.de/geoserver/dwd/wms';
const DWD_RADAR_RECT = [1.46, 45.68, 18.73, 56.22];
const STEP_5M = 5 * 60_000;

function radarOnly(img) {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], gr = px[i + 1], b = px[i + 2];
    // Schleier (grau) und Rand (magenta) haben Rot ≈ Blau; keine Farbe der Niederschlagsskala hat
    // das (die violetten Stufen sind 204/0/152 und 102/0/203). Der Rand ist an den Kanten geglättet
    // und dort teils fast deckend, deshalb nach Farbe statt nach Deckkraft.
    if (Math.abs(r - b) <= 12 && gr <= r && (px[i + 3] < 255 || (r > 200 && gr < 80))) px[i + 3] = 0;
  }
  g.putImageData(data, 0, 0);
  // wie bei den Wolken: ImageBitmap zurück als ImageBitmap, sonst stünde die Kachel auf dem Kopf
  if (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) {
    img.close();
    return createImageBitmap(canvas);
  }
  return canvas;
}

export function createDwdRadar(viewer, ui) {
  const layers = viewer.imageryLayers;
  let layer = null;
  let on = false;
  let timer = null;
  let stamp = null;

  function load() {
    // Letzter vollständiger Fünf-Minuten-Termin mit etwas Vorlauf: Der DWD braucht einige Minuten.
    const t = Math.floor((Date.now() - 2 * STEP_5M) / STEP_5M) * STEP_5M;
    if (!on || t === stamp) return;
    const time = new Date(t).toISOString().replace('.000Z', 'Z');
    const [w, s, e, n] = DWD_RADAR_RECT;
    const provider = new C.WebMapServiceImageryProvider({
      url: DWD_WMS, layers: 'dwd:Niederschlagsradar',
      parameters: { format: 'image/png', transparent: true, styles: '', time },
      tilingScheme: new C.GeographicTilingScheme(), rectangle: C.Rectangle.fromDegrees(w, s, e, n), maximumLevel: 8,
      credit: new C.Credit(tr('Radar: Deutscher Wetterdienst', 'Radar: Deutscher Wetterdienst (DWD)')),
    });
    const request = provider.requestImage.bind(provider);
    provider.requestImage = (x, y, level, req) => request(x, y, level, req)?.then(radarOnly);
    const next = new C.ImageryLayer(provider, { alpha: 0.85 });
    next.wbRank = 5; // über dem weltweiten Radar (4), unter den Blitzen (6)
    layers.add(next);
    if (layer) layers.remove(layer, true);
    layer = next;
    stamp = t;
    const at = new Date(t).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
    ui.onOverlayInfo('dwdradar', tr(`DWD-Radar · Stand ${at} · Deutschland, 1 km`, `DWD radar · as of ${at} · Germany, 1 km`));
  }

  function clear() {
    clearInterval(timer);
    timer = null;
    if (layer) layers.remove(layer, true);
    layer = null;
    stamp = null;
    ui.onOverlayInfo('dwdradar', null);
  }

  return {
    set(value) {
      clear();
      on = value;
      if (!on) return false;
      load();
      timer = setInterval(load, 60_000); // jede Minute prüfen, ob ein neuer Termin fällig ist
      return true;
    },
    destroy() { on = false; clear(); },
  };
}

// ── Blitze: Blitzflächen des Lightning Imager auf MTG-I1 (EUMETSAT), alle fünf Minuten ──
// Sichtbereich des Satelliten über 0° Länge: Europa, Afrika, Atlantik, Osten Südamerikas.
export function createLightning(viewer, ui) {
  const layers = viewer.imageryLayers;
  let layer = null;
  let on = false;
  let timer = null;
  let stamp = null;

  async function load() {
    const r = await api('/api/lightning');
    if (!on || r.time === stamp) return;
    const [w, s, e, n] = r.bounds;
    const provider = new C.WebMapServiceImageryProvider({
      url: r.url, layers: r.layer,
      parameters: { format: 'image/png', transparent: true, styles: '', time: r.time },
      tilingScheme: new C.GeographicTilingScheme(), rectangle: C.Rectangle.fromDegrees(w, s, e, n), maximumLevel: 7,
      credit: new C.Credit(tr('Blitze: EUMETSAT MTG Lightning Imager', 'Lightning: EUMETSAT MTG Lightning Imager')),
    });
    if (!on) return;
    const next = new C.ImageryLayer(provider, { alpha: 1 });
    next.wbRank = 6;
    layers.add(next);
    if (layer) layers.remove(layer, true);
    layer = next;
    stamp = r.time;
    const t = new Date(r.time).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
    ui.onOverlayInfo('lightning', tr(`MTG-Blitzsensor · Stand ${t} · Europa, Afrika, Atlantik`, `MTG lightning imager · as of ${t} · Europe, Africa, Atlantic`));
  }

  function clear() {
    clearInterval(timer);
    timer = null;
    if (layer) layers.remove(layer, true);
    layer = null;
    stamp = null;
    ui.onOverlayInfo('lightning', null);
  }

  return {
    async set(value) {
      clear();
      on = value;
      if (!on) return false;
      timer = setInterval(() => load().catch(() => {}), 2.5 * 60_000);
      try { await load(); } catch (err) { ui.toast(`${tr('Blitze', 'Lightning')}: ${err.message}`); }
      return true;
    },
    destroy() { on = false; clear(); },
  };
}

// ── Satellitenkarten der NASA (GIBS): Echtfarben, Lichter bei Nacht, Meerestemperatur, … ──
// Immer nur eine Karte; sie liegt direkt über der Grundkarte. Die Karten sind grob (Stufe 6–9, also
// etwa 2,5 km bis 300 m je Bildpunkt). Näher am Boden würde Cesium sie nur noch hochrechnen: Ein
// grauer Schleier aus Wolken läge über der scharfen Grundkarte. Deshalb blendet die Karte unterhalb
// der Höhe, bei der ihre Auflösung erreicht ist, aus und beim Herauszoomen wieder ein.
const GIBS_FADE_K = 2e8; // ausgeblendet unter K / 2^Stufe Meter: Stufe 9 ≈ 390 km, Stufe 6 ≈ 3.100 km
const GIBS_FADE_SPAN = 2; // ab dem Doppelten dieser Höhe wieder voll sichtbar

export function createGibs(viewer, ui) {
  const layers = viewer.imageryLayers;
  const camera = viewer.camera;
  let layer = null;
  let current = null;
  let baseText = null;
  let hidden = false;
  let fadeLow = 0;
  // Jeder Aufruf bekommt eine Nummer; ein überholter (A, dann B vor der Antwort) fügt nichts mehr hinzu.
  let ticket = 0;
  let wanted = 'off';

  // In jedem Bild: Deckkraft nach Kamerahöhe. Ganz ausgeblendet lädt die Ebene auch keine Kacheln.
  function fade() {
    if (!layer) return;
    const h = camera.positionCartographic.height;
    const a = Math.max(0, Math.min(1, (h - fadeLow) / (fadeLow * (GIBS_FADE_SPAN - 1))));
    layer.alpha = a;
    layer.show = a > 0;
    const nowHidden = a === 0;
    if (nowHidden !== hidden) {
      hidden = nowHidden;
      ui.onOverlayInfo('gibs', hidden ? `${baseText} · ${tr('beim Heranzoomen ausgeblendet', 'hidden when zoomed in')}` : baseText);
    }
  }
  const removeFade = viewer.scene.preRender.addEventListener(fade);

  function clear() {
    if (layer) layers.remove(layer, true);
    layer = null;
    current = null;
    baseText = null;
    hidden = false;
    ui.onOverlayInfo('gibs', null);
  }

  return {
    /** key aus /api/gibs oder 'off'. Gibt den Schlüssel zurück, der tatsächlich gilt. */
    async set(key) {
      if (key === current) { ticket++; wanted = key; return key; }
      const my = ++ticket;
      clear();
      if (!key || key === 'off') { wanted = 'off'; return 'off'; }
      wanted = key;
      try {
        const all = await api('/api/gibs');
        if (my !== ticket) return wanted; // überholt: der neuere Aufruf meldet seinen Stand selbst
        const g = all[key];
        if (!g) throw new Error(tr('Karte nicht verfügbar', 'Map unavailable'));
        const next = new C.ImageryLayer(new C.UrlTemplateImageryProvider({
          url: g.url, maximumLevel: g.maxLevel, credit: new C.Credit(tr('Satellitenkarte: NASA GIBS', 'Satellite map: NASA GIBS')),
        }), { alpha: 1, brightness: g.brightness ?? 1 });
        next.wbRank = 1;
        layers.add(next);
        layer = next;
        current = key;
        fadeLow = GIBS_FADE_K / 2 ** g.maxLevel;
        const when = /^\d{4}-\d\d-\d\d$/.test(g.time) ? ` · ${tr('Stand', 'as of')} ${new Date(g.time).toLocaleDateString(LOCALE)}` : '';
        baseText = `${g.name}${when} · NASA`;
        hidden = false;
        ui.onOverlayInfo('gibs', baseText);
        fade();
        return key;
      } catch (err) {
        if (my !== ticket) return wanted;
        ui.toast(`${tr('NASA-Karte', 'NASA map')}: ${err.message}`);
        wanted = 'off';
        return 'off';
      }
    },
    destroy() { ticket++; removeFade(); clear(); },
  };
}

// ── Polarlicht: Vorhersage der NOAA (OVATION) als Wahrscheinlichkeit je Gradfeld ──
export function createAurora(viewer, ui) {
  let layer = null;
  let on = false;
  let timer = null;
  let stamp = null;

  function paint(cells) {
    const canvas = document.createElement('canvas');
    canvas.width = 360;
    canvas.height = 181;
    const g = canvas.getContext('2d');
    const img = g.createImageData(360, 181);
    for (let i = 0; i < cells.length; i += 3) {
      const lon = cells[i], lat = cells[i + 1], v = cells[i + 2];
      const x = (lon + 180) % 360;
      const y = 90 - lat;
      const o = (y * 360 + x) * 4;
      const t = Math.min(1, v / 60);
      // schwach = grün, stark = gelb bis rot
      img.data[o] = t < 0.5 ? 40 + 300 * t : 255;
      img.data[o + 1] = t < 0.7 ? 255 : 255 - (t - 0.7) * 600;
      img.data[o + 2] = 110 * (1 - t);
      img.data[o + 3] = Math.min(220, v * 5);
    }
    g.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }

  async function load() {
    const r = await api('/api/aurora');
    if (!on || r.forecast === stamp) return;
    const provider = await C.SingleTileImageryProvider.fromUrl(paint(r.cells), {
      rectangle: C.Rectangle.fromDegrees(-180, -90, 180, 90),
      credit: new C.Credit(tr('Polarlicht: NOAA SWPC', 'Aurora: NOAA SWPC')),
    });
    if (!on) return;
    const next = new C.ImageryLayer(provider, { alpha: 0.75 });
    next.wbRank = 3;
    viewer.imageryLayers.add(next);
    if (layer) viewer.imageryLayers.remove(layer, true);
    layer = next;
    stamp = r.forecast;
  }

  function clear() {
    clearInterval(timer);
    timer = null;
    if (layer) viewer.imageryLayers.remove(layer, true);
    layer = null;
    stamp = null;
  }

  return {
    async set(value) {
      clear();
      on = value;
      if (!on) return false;
      timer = setInterval(() => load().catch(() => {}), 10 * 60_000);
      try { await load(); } catch (err) { ui.toast(`${tr('Polarlicht', 'Aurora')}: ${err.message}`); }
      return true;
    },
    destroy() { on = false; clear(); },
  };
}
