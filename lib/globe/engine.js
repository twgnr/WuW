// WUW-Engine: baut den Cesium-Viewer, startet die Ebenen und bietet der React-Oberfläche
// eine kleine Schnittstelle. Darf erst importiert werden, wenn window.Cesium geladen ist
// (siehe loadCesium.ts) – util.js liest die Bibliothek beim Laden des Moduls.
import { C, RAD, clock, debounce, viewCenter, horizonOccluder, cullCollection } from './util.js';
import { tr } from '../i18n.js';
import { createFx } from './fx.js';
import { MODES } from './constants.js';
import { createFlights } from './layers/flights.js';
import { createSatellites } from './layers/satellites.js';
import { createQuakes } from './layers/quakes.js';
import { createEvents } from './layers/events.js';
import { createShips } from './layers/ships.js';
import { createWebcams } from './layers/webcams.js';
import { createFires } from './layers/fires.js';
import { createLaunches } from './layers/launches.js';
import { createWeatherPin } from './layers/weather.js';
import { createAirports } from './layers/airports.js';
import { createStorms } from './layers/storms.js';
import { createVolcanoes } from './layers/volcanoes.js';
import { createTsunami } from './layers/tsunami.js';
import { createReplay } from './layers/replay.js';
import { createFrontline } from './layers/frontline.js';
import { createConflicts } from './layers/conflicts.js';
import { createTrade } from './layers/trade.js';
import { createGpsJam } from './layers/gpsjam.js';
import { createOrbits } from './layers/orbits.js';
import { createAirAlert } from './layers/airalert.js';
import { createFrontFire } from './layers/frontfire.js';
import { createBases } from './layers/bases.js';
import { createChoro } from './layers/choro.js';
import { createChokepoints } from './layers/chokepoints.js';
import { createCables } from './layers/cables.js';
import { createPower } from './layers/power.js';
import { createDwdWarnings, createNinaWarnings } from './layers/warnings.js';
import { createSpace } from './layers/space.js';
import { createSpaceWx } from './layers/spacewx.js';
import { createTrains } from './layers/trains.js';
import { createFireballs } from './layers/fireballs.js';
import { createAutobahn } from './layers/autobahn.js';
import { createAvalanche } from './layers/avalanche.js';
import { createConjunctions } from './layers/conjunctions.js';
import { createReentries } from './layers/reentries.js';
import { createSigmets } from './layers/sigmet.js';
import { createNavWarnings, createAsam } from './layers/navwarn.js';
import { createRadiation } from './layers/radiation.js';
import { createGauges } from './layers/gauges.js';
import { createInternet } from './layers/internet.js';
import { createNews } from './layers/news.js';
import { MIL_CATS } from './miltypes.js';
import { countryName, flag } from './icao.js';
import { createRadar, createDwdRadar, createAurora, createClouds, createLightning, createGibs } from './overlays.js';
import { createWind } from './wind.js';
import { createHud } from './hud.js';
import { createTracker } from './track.js';
import { createTimeline } from './timeline.js';
import { createAlerts } from './alerts.js';
import { createTour } from './tour.js';
import { createMeasure } from './measure.js';
import { createDensity } from './density.js';
import { createDop } from './dop.js';
import { createPan } from './pan.js';

// satellite.js als ES-Modul direkt aus public/vendor laden. Der Paket-Einstieg zieht eine
// WASM-Variante mit, die der Bundler nicht braucht – deshalb am Bundler vorbei.
const nativeImport = new Function('u', 'return import(u)');
let sgp4Lib = null;
async function loadSgp4() {
  if (!sgp4Lib) {
    const [io, prop, tf, sun, shadow, ext] = await Promise.all([
      nativeImport('/vendor/satellite/io.js'),
      nativeImport('/vendor/satellite/propagation.js'),
      nativeImport('/vendor/satellite/transforms.js'),
      nativeImport('/vendor/satellite/sun.js'),
      nativeImport('/vendor/satellite/shadow.js'),
      nativeImport('/vendor/satellite/ext.js'),
    ]);
    sgp4Lib = {
      twoline2satrec: io.twoline2satrec, json2satrec: io.json2satrec, propagate: prop.propagate, gstime: prop.gstime, eciToEcf: tf.eciToEcf,
      // für die Überflugberechnung: Blickwinkel vom Boden, Sonnenstand, Erdschatten
      ecfToLookAngles: tf.ecfToLookAngles, sunPos: sun.sunPos, shadowFraction: shadow.shadowFraction, jday: ext.jday,
    };
  }
  return sgp4Lib;
}

// Grundkarten. Google kommt über Cesium ion (Token nötig, im kostenlosen Tarif 1.000 Sitzungen im Monat).
const GOOGLE_SATELLITE_ASSET = 3830182;
const BASEMAPS = {
  google: () => C.IonImageryProvider.fromAssetId(GOOGLE_SATELLITE_ASSET),
  sat: () => new C.UrlTemplateImageryProvider({
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maximumLevel: 19, credit: new C.Credit(tr('Bilder: Esri, Maxar, Earthstar Geographics, GIS User Community', 'Imagery: Esri, Maxar, Earthstar Geographics, GIS User Community')),
  }),
  dark: () => new C.UrlTemplateImageryProvider({
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png', subdomains: 'abcd',
    maximumLevel: 19, credit: new C.Credit(tr('© OpenStreetMap-Mitwirkende, © CARTO', '© OpenStreetMap contributors, © CARTO')),
  }),
  osm: () => new C.OpenStreetMapImageryProvider({ url: 'https://tile.openstreetmap.org/' }),
};
const labelsProvider = () => new C.UrlTemplateImageryProvider({
  url: 'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
  maximumLevel: 19, credit: new C.Credit(tr('Beschriftung: Esri', 'Labels: Esri')),
});

function gpuName(scene) {
  try {
    const gl = scene.context._gl;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  } catch {
    return tr('unbekannt', 'unknown');
  }
}

export async function createEngine({ container, detectCanvas, cfg, ui }) {
  const sgp4 = await loadSgp4();
  if (cfg.ionToken) C.Ion.defaultAccessToken = cfg.ionToken;

  // ── Viewer ──
  const viewer = new C.Viewer(container, {
    baseLayer: false,
    baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false,
    navigationHelpButton: false, animation: false, timeline: false, fullscreenButton: false,
    infoBox: false, selectionIndicator: false, scene3DOnly: true,
    terrainProvider: new C.EllipsoidTerrainProvider(),
    msaaSamples: 4,
  });
  const scene = viewer.scene;
  const globe = scene.globe;
  const camera = viewer.camera;
  viewer.clock.shouldAnimate = true;
  globe.baseColor = C.Color.fromCssColorString('#030a07');
  globe.showGroundAtmosphere = true;
  globe.depthTestAgainstTerrain = false;
  // Sichtweite bis weit hinter Neptun und die Voyager-Sonden (Standard: 10 Mio. km). Kostet in Erdnähe
  // nichts: Cesium begrenzt die Tiefe auf das, was tatsächlich gezeichnet wird.
  camera.frustum.far = 1e14;
  scene.fog.enabled = true;
  scene.skyAtmosphere.show = true;
  scene.backgroundColor = C.Color.BLACK;
  // adsb.fi verlangt eine sichtbare Quellennennung mit Link.
  viewer.creditDisplay.addStaticCredit(new C.Credit(tr('Flugdaten', 'Flight data') + ': <a href="https://adsb.fi" target="_blank" rel="noopener">adsb.fi</a>, <a href="https://adsb.lol" target="_blank" rel="noopener">adsb.lol</a>, <a href="https://opensky-network.org" target="_blank" rel="noopener">OpenSky</a>', true));

  // ── Ebenen ──
  const layers = {
    flights: createFlights(viewer),
    sats: createSatellites(viewer, cfg.satGroups, sgp4),
    quakes: createQuakes(viewer),
    events: createEvents(viewer),
    ships: createShips(viewer, cfg.ships),
    fires: createFires(viewer),
    cams: createWebcams(viewer, cfg.windy),
    launches: createLaunches(viewer),
    airports: createAirports(viewer),
    storms: createStorms(viewer),
    volcanoes: createVolcanoes(viewer),
    tsunami: createTsunami(viewer),
    front: createFrontline(viewer),
    conflict: createConflicts(viewer),
    trade: createTrade(viewer),
    gpsjam: createGpsJam(viewer),
    orbits: createOrbits(viewer),
    airalert: createAirAlert(viewer),
    frontfire: createFrontFire(viewer),
    bases: createBases(viewer),
    choro: createChoro(viewer),
    chokepoints: createChokepoints(viewer),
    cables: createCables(viewer),
    power: createPower(viewer),
    dwd: createDwdWarnings(viewer),
    nina: createNinaWarnings(viewer),
    space: createSpace(viewer, ui),
    spacewx: createSpaceWx(viewer, ui),
    trains: createTrains(viewer),
    fireballs: createFireballs(viewer),
    autobahn: createAutobahn(viewer),
    avalanche: createAvalanche(viewer),
    conjunctions: createConjunctions(viewer, sgp4),
    reentries: createReentries(viewer, sgp4),
    sigmet: createSigmets(viewer),
    navwarn: createNavWarnings(viewer),
    asam: createAsam(viewer),
    radiation: createRadiation(viewer),
    gauges: createGauges(viewer),
    internet: createInternet(viewer),
    replay: createReplay(viewer),
    wx: createWeatherPin(viewer),
  };
  // Nachrichtentisch braucht die übrigen Ebenen („In der Nähe“) – deshalb erst danach
  layers.news = createNews(viewer, layers);
  // Kameraflüge rechnen in erdfesten Koordinaten. Hängt die Kamera gerade am Bezugssystem des
  // Sonnensystems, vorher loslassen – sonst flöge sie an eine ganz falsche Stelle.
  // (flyToBoundingSphere ruft intern flyTo auf und ist damit abgedeckt.)
  const cameraFlyTo = camera.flyTo.bind(camera);
  camera.flyTo = (options) => { layers.space.release(); return cameraFlyTo(options); };

  const radar = createRadar(viewer, ui);
  const dwdRadar = createDwdRadar(viewer, ui);
  const aurora = createAurora(viewer, ui);
  const clouds = createClouds(viewer, ui);
  const lightning = createLightning(viewer, ui);
  const gibs = createGibs(viewer, ui);
  const wind = createWind(viewer, ui, 'wind');
  const currents = createWind(viewer, ui, 'currents');
  const fx = createFx(viewer);
  const hud = createHud(viewer, layers, detectCanvas);
  const tracker = createTracker(viewer, layers, ui);
  const measure = createMeasure(viewer, ui);
  tracker.intercept = measure;
  const density = createDensity(viewer, layers.flights);
  const pan = createPan(viewer, { tracker, space: layers.space });
  const dop = createDop(viewer);

  // Reihenfolge der Bildebenen nach wbRank: Grundkarte 0, NASA-Karte 1, Wolken 2, Polarlicht 3,
  // Radar 4, DWD-Radar 5, Blitze 6, Beschriftung 9. Neue Ebenen werden nach dem Hinzufügen einsortiert.
  const imagery = viewer.imageryLayers;
  function sortImagery() {
    const all = [];
    for (let i = 0; i < imagery.length; i++) all.push(imagery.get(i));
    const sorted = [...all].sort((a, b) => (a.wbRank ?? 5) - (b.wbRank ?? 5));
    sorted.forEach((layer, target) => {
      let at = imagery.indexOf(layer);
      while (at > target) { imagery.lower(layer); at--; }
      while (at < target) { imagery.raise(layer); at++; }
    });
  }
  // Erst nach dem laufenden Code sortieren: wbRank wird oft direkt nach dem Hinzufügen gesetzt.
  const removeSort = imagery.layerAdded.addEventListener(() => queueMicrotask(sortImagery));

  // ── Karte ──
  let baseLayer = null;
  let labelLayer = null;
  let tileset = null;

  // Cesium liest bei jedem Mausrad-Schritt die Tiefe unter dem Mauszeiger von der Grafikkarte
  // zurück (readPixels). Das hält die Darstellung jedes Mal an, bis die Grafikkarte fertig ist –
  // beim Zoomen ruckelt es dadurch. Über dem Globus genügt der gerechnete Schnittpunkt mit der
  // Erdoberfläche; nur die 3D-Städte (Globus aus) brauchen die Tiefe wirklich.
  const depthPicking = scene.pickPositionSupported;
  Object.defineProperty(scene, 'pickPositionSupported', { configurable: true, get: () => depthPicking && Boolean(tileset?.show) });
  // Mehr Kacheln behalten: Beim Zurückzoomen muss dann nichts neu geladen werden.
  globe.tileCacheSize = 400;

  function setBase(key) {
    if (!BASEMAPS[key] || (key === 'google' && !cfg.ionToken)) key = 'sat';
    if (baseLayer) viewer.imageryLayers.remove(baseLayer, true);
    if (key === 'google') {
      // Asynchron: erst den Zugang bei Cesium ion holen. Klappt das nicht, Esri als Rückfall.
      const layer = C.ImageryLayer.fromProviderAsync(BASEMAPS.google());
      layer.errorEvent.addEventListener((err) => {
        if (dead || baseLayer !== layer) return;
        ui.toast(tr(`Google-Satellitenbild nicht verfügbar (${err?.message ?? 'Fehler'}) – zurück zu Esri.`, `Google satellite imagery unavailable (${err?.message ?? 'error'}) – back to Esri.`), 5000);
        ui.onSetting?.('base', setBase('sat'));
      });
      baseLayer = layer;
      viewer.imageryLayers.add(baseLayer, 0);
    } else baseLayer = viewer.imageryLayers.addImageryProvider(BASEMAPS[key](), 0);
    baseLayer.wbRank = 0;
    if (key === 'dark') baseLayer.brightness = 1.15;
    dop.base(key);
    return key;
  }
  function setLabels(on) {
    if (on && !labelLayer) { labelLayer = viewer.imageryLayers.addImageryProvider(labelsProvider()); labelLayer.wbRank = 9; }
    if (!on && labelLayer) { viewer.imageryLayers.remove(labelLayer, true); labelLayer = null; }
    return on;
  }
  function setLight(on) {
    globe.enableLighting = on;
    globe.dynamicAtmosphereLighting = on;
    return on;
  }
  async function setTerrain(on) {
    if (!cfg.ionToken) on = false;
    try {
      if (on) scene.setTerrain(C.Terrain.fromWorldTerrain());
      else viewer.terrainProvider = new C.EllipsoidTerrainProvider();
    } catch (err) { ui.toast(`${tr('Gelände', 'Terrain')}: ${err.message}`); on = false; }
    return on;
  }
  // Schnelles An/Aus/An während des Ladens: nur ein Tileset laden, der letzte Wunsch gilt.
  let tilesetLoading = null;
  let want3d = false;
  async function set3d(on) {
    if (!cfg.googleKey && !cfg.ionToken) on = false;
    want3d = on;
    if (on && !tileset) {
      try {
        // Mit eigenem Google-Schlüssel direkt, sonst über Cesium ion.
        tilesetLoading ??= C.createGooglePhotorealistic3DTileset(cfg.googleKey ? { key: cfg.googleKey } : {}, { maximumScreenSpaceError: 16 });
        const loaded = await tilesetLoading;
        if (dead) return false;
        if (!tileset) tileset = scene.primitives.add(loaded);
      } catch (err) {
        if (dead) return false;
        ui.toast(`${tr('3D-Städte', '3D cities')}: ${err.message}`);
        want3d = false;
      } finally {
        tilesetLoading = null;
      }
    }
    if (tileset) tileset.show = want3d;
    globe.show = !want3d;
    return want3d;
  }

  // ── Ansicht als Link (#@breite,länge,höhe,kurs,neigung&m=modus) ──
  function writeHash() {
    const c = camera.positionCartographic;
    const h = `#@${(c.latitude / RAD).toFixed(4)},${(c.longitude / RAD).toFixed(4)},${Math.round(c.height)},${Math.round(camera.heading / RAD)},${Math.round(camera.pitch / RAD)}&m=${fx.mode}`;
    history.replaceState(history.state, '', h);
  }
  function readHash() {
    const m = location.hash.match(/^#@(-?[\d.]+),(-?[\d.]+),(\d+),(-?\d+),(-?\d+)(?:&m=(\w+))?/);
    if (!m) return null;
    camera.setView({
      destination: C.Cartesian3.fromDegrees(+m[2], +m[1], +m[3]),
      orientation: { heading: +m[4] * RAD, pitch: +m[5] * RAD, roll: 0 },
    });
    return { mode: MODES.some((x) => x.key === m[6]) ? m[6] : null };
  }
  const HOME = { destination: C.Cartesian3.fromDegrees(10, 38, 16_000_000), orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 } };
  const fromHash = readHash();
  if (!fromHash) camera.setView(HOME);
  camera.moveEnd.addEventListener(debounce(() => { if (!dead && tracker.mode === 'none') writeHash(); }, 400));

  // ── Bildschleife ──
  const ticks = Object.values(layers);
  let dead = false;
  let lastDetect = 0;
  // Horizontprüfung für alle Symbole, die eine Ebene unter `cull` anmeldet (siehe cullCollection).
  // Auf manchen Grafikkarten verdeckt der Globus Symbole nicht, dann schiene die Erdrückseite durch.
  // Während sich die Kamera bewegt rund 30-mal pro Sekunde, sonst fünfmal. Nicht in jedem Bild:
  // Bei 120 Hz und Zehntausenden Symbolen kostete das spürbar Bildrate, ohne dass man es sähe.
  const layerCulls = ticks.flatMap((l) => l.cull ?? []);
  const nonLayerCulls = [...tracker.cull, ...measure.cull];
  const cullables = [...layerCulls, ...nonLayerCulls];
  // Weit draußen im Sonnensystem schrumpft die Erde auf einen Punkt; Symbole und Beschriftungen ihrer
  // Ebenen (Beben, Tsunami, Flüge …) lägen dort als Knäuel über den Planetennamen. Dann ganz aus.
  const EARTH_DETAIL_MAX = 1e9;
  let earthDetail = true;
  const SWEEP_MS = 30;
  let lastSweep = 0;
  let wasMoving = false;
  let lastCull = 0;
  const lastCamPos = new C.Cartesian3();
  const lastCamDir = new C.Cartesian3();
  scene.preUpdate.addEventListener(() => {
    const now = performance.now();
    const moving = !C.Cartesian3.equalsEpsilon(camera.positionWC, lastCamPos, 0, 0.5)
      || !C.Cartesian3.equalsEpsilon(camera.directionWC, lastCamDir, 1e-7);
    C.Cartesian3.clone(camera.positionWC, lastCamPos);
    C.Cartesian3.clone(camera.directionWC, lastCamDir);
    // sweep: in diesem Bild die Horizontprüfungen nachziehen (Ebenen bekommen es als "moving").
    // Auch im ersten ruhigen Bild nach einer Bewegung, damit der Endstand genau stimmt.
    const sweep = moving ? now - lastSweep >= SWEEP_MS : wasMoving;
    wasMoving = moving;
    if (sweep) lastSweep = now;
    timeline.tick(now);
    for (const l of ticks) l.tick(now, sweep);
    wind.tick(now);
    currents.tick(now);
    density.tick(now);
    tour.tick(now);
    tracker.frame();
    const near = C.Cartesian3.magnitudeSquared(camera.positionWC) < EARTH_DETAIL_MAX ** 2;
    if (near !== earthDetail) {
      earthDetail = near;
      for (const c of layerCulls) c.show = near;
    }
    if (sweep || now - lastCull >= 200) {
      lastCull = now;
      const horizon = horizonOccluder(viewer);
      // Feste Orte ändern ihre Sichtbarkeit nur mit der Kamera oder wenn die Ebene es meldet.
      // Weit draußen nur noch Auswahlrahmen und Messpunkte – die Ebenen sind dann ohnehin aus.
      for (const c of near ? cullables : nonLayerCulls) if (sweep || !c.wbStatic || c.wbDirty) cullCollection(c, horizon);
    }
    if (now - lastDetect > 100) { lastDetect = now; hud.drawDetect(); }
  });

  const engine = {
    viewer, layers, fx, hud, tracker, measure, dop,
    overlays: { radar, dwdRadar, aurora, clouds, wind, currents, lightning, gibs },
    /** Name der Grafikkarte laut WebGL – hilft bei Darstellungsfehlern, die nur auf manchen Geräten auftreten. */
    gpu: gpuName(scene),
    /** Bildmodus aus dem Link, falls die Seite mit einer geteilten Ansicht geöffnet wurde. */
    hashMode: fromHash?.mode ?? null,
    setBase, setLabels, setLight, setTerrain, set3d,
    setRadar: (on) => radar.set(on),
    playRadar: (on) => radar.play(on),
    setDwdRadar: (on) => dwdRadar.set(on),
    setAurora: (on) => aurora.set(on),
    setClouds: (on) => clouds.set(on),
    setWind: (on) => wind.set(on),
    setCurrents: (on) => currents.set(on),
    setLightning: (on) => lightning.set(on),
    setGibs: (key) => gibs.set(key),
    setDensity: (on) => density.set(on),
    setDop: (on) => dop.set(on),
    setChoro: (key) => layers.choro.setMetric(key),
    /** Sonnensystem: Fokus, Zeitraffer, Sichtbarkeit (lib/globe/layers/space.js). */
    space: {
      overview() {
        if (tracker.mode !== 'none') tracker.escape(); // Verfolgen/Cockpit beenden, sie halten die Kamera
        layers.space.overview();
      },
      focus: (id) => layers.space.focusOn(id),
      /** Auswählen mit Infoleiste und Hinflug (Liste „Nahe Vorbeiflüge“) */
      select: (id) => tracker.select('space', id, { fly: true }),
      home: () => layers.space.home(),
      free: () => layers.space.free(),
      rate: (r) => layers.space.setRate(r),
      now: () => layers.space.now(),
      show: (key, on) => layers.space.setShow(key, on),
      sunChannel: (ch) => layers.space.setSunChannel(ch),
      majors: () => layers.space.majors(),
    },
    /** Überflüge eines Satelliten über einem Ort (Grad). */
    satPasses: (id, lat, lon) => layers.sats.passes(id, lat, lon),
    /** ISS auswählen; lädt bei Bedarf die Gruppe der Raumstationen. */
    findIss() {
      const go = () => { if (layers.sats.position('25544')) { tracker.select('sats', '25544', { fly: true }); return true; } return false; };
      if (go()) return;
      layers.sats.setGroup('stations', true);
      let tries = 0;
      const timer = setInterval(() => { if (go() || ++tries > 20) clearInterval(timer); }, 500);
    },
    /** Militär-Übersicht: Militärflüge nach Land und Art, Frontverlauf, Orte mit Kampfmeldungen. */
    military() {
      const byCountry = new Map();
      const byCat = new Map();
      const list = layers.flights.milList();
      for (const a of list) {
        const key = a.cc ?? '??';
        let c = byCountry.get(key);
        if (!c) { c = { cc: a.cc, name: a.cc ? countryName(a.cc) : tr('Land unbekannt', 'Country unknown'), flag: flag(a.cc), n: 0, cats: {}, list: [] }; byCountry.set(key, c); }
        c.n++;
        c.cats[a.mcat] = (c.cats[a.mcat] ?? 0) + 1;
        c.list.push(a);
        byCat.set(a.mcat, (byCat.get(a.mcat) ?? 0) + 1);
      }
      for (const c of byCountry.values()) c.list.sort((x, y) => x.mcat.localeCompare(y.mcat) || x.name.localeCompare(y.name));
      return {
        flights: {
          on: layers.flights.state.mil, total: list.length, error: layers.flights.state.milError,
          byCountry: [...byCountry.values()].sort((a, b) => b.n - a.n),
          byCat: Object.entries(MIL_CATS).map(([key, c]) => ({ key, name: c.name, color: c.color, n: byCat.get(key) ?? 0 })).filter((c) => c.n),
        },
        front: layers.front.summary(),
        frontError: layers.front.state.error,
        hotspots: {
          on: layers.conflict.state.on, loaded: layers.conflict.state.loaded, error: layers.conflict.state.error,
          source: layers.conflict.state.source, acled: layers.conflict.state.acled, list: layers.conflict.list().slice(0, 25),
        },
        filter: layers.flights.milFilter,
        gps: layers.gpsjam.summary(),
        orbits: { on: layers.orbits.state.on, loaded: layers.orbits.state.loaded, error: layers.orbits.state.error, tracked: layers.orbits.state.tracked, list: layers.orbits.list() },
        airalert: layers.airalert.summary(),
        frontfire: layers.frontfire.summary(),
        bases: layers.bases.summary(),
        naval: layers.ships.navalSummary(),
        choro: layers.choro.summary(),
      };
    },
    /** Sichtbarer Ausschnitt als [West, Süd, Ost, Nord] in Grad (für Alarm-Regionen). */
    viewRect() {
      const r = camera.computeViewRectangle(globe.ellipsoid);
      if (!r) { const c = viewCenter(viewer); return [c.lon - 10, c.lat - 10, c.lon + 10, c.lat + 10]; }
      return [r.west, r.south, r.east, r.north].map((v) => Math.round((v / RAD) * 100) / 100);
    },
    /** Kamera über das Kriegsgebiet in der Ukraine. */
    flyToFront() {
      tracker.close();
      camera.flyTo({ destination: C.Rectangle.fromDegrees(28, 43.5, 41, 52.5), duration: 1.8 });
    },
    /** Wetter an der Bildmitte (Taste W). */
    weatherHere() { const c = viewCenter(viewer); tracker.weatherAt(c.lat, c.lon); },
    setMode(key) { fx.set(key); writeHash(); return fx.mode; },
    start() { for (const l of ticks) l.start(); alerts.start(); },
    shareUrl() { writeHash(); return location.href; },
    resetView() { tracker.close(); camera.flyTo({ ...HOME, duration: 1.6 }); },
    northUp() {
      if (tracker.mode !== 'none') return;
      camera.flyTo({ destination: camera.positionWC.clone(), orientation: { heading: 0, pitch: camera.pitch, roll: 0 }, duration: 0.6 });
    },
    toggleFps() { scene.debugShowFramesPerSecond = !scene.debugShowFramesPerSecond; },
    /** Treffer in den geladenen Ebenen (Flüge, Satelliten, …). */
    searchLocal(q) {
      const out = [];
      for (const l of ticks) out.push(...l.search(q));
      return out;
    },
    /** Zu einem Suchtreffer fliegen: Objekt auswählen oder Ort ansteuern. */
    goTo(r) {
      if (r.layer) { tracker.select(r.layer, r.id, { fly: true }); return; }
      tracker.close();
      if (r.bbox) {
        const [s, n, w, e] = r.bbox;
        camera.flyTo({ destination: C.Rectangle.fromDegrees(w, s, e, n), duration: 1.8 });
      } else {
        camera.flyTo({ destination: C.Cartesian3.fromDegrees(r.lon, r.lat, r.h ?? 40_000), duration: 1.8 });
      }
    },
    destroy() {
      if (dead) return;
      dead = true;
      for (const l of ticks) l.stop();
      alerts.stop();
      tour.destroy();
      radar.destroy();
      dwdRadar.destroy();
      aurora.destroy();
      clouds.destroy();
      lightning.destroy();
      gibs.destroy();
      wind.destroy();
      currents.destroy();
      density.destroy();
      pan.destroy();
      removeSort();
      tracker.destroy();
      hud.destroy();
      delete document.body.dataset.mode;
      // Die Uhr liegt auf Modulebene: sonst startete eine neue Engine noch in der Zeitreise
      clock.replay = null;
      viewer.destroy();
    },
  };
  // Teile, die die fertige Engine brauchen (Ebenen, Tracker, Bildebenen)
  const timeline = createTimeline(viewer, engine, ui);
  const alerts = createAlerts(engine, ui);
  const tour = createTour(viewer, engine, ui);
  Object.assign(engine, { timeline, alerts, tour });
  return engine;
}
