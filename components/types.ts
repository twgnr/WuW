export type Config = {
  ionToken: string | null;
  googleKey: string | null;
  ships: boolean;
  /** AISSTREAM_API_KEY gesetzt: Schiffe weltweit (sonst nur Ostsee über Digitraffic). */
  aisstream: boolean;
  /** WINDY_API_KEY gesetzt: weltweite Webcams beim Heranzoomen. */
  windy: boolean;
  /** OpenSky-Konto hinterlegt: weltweite Flüge alle zwei statt alle zwanzig Minuten. */
  openskyAccount: boolean;
  satGroups: Record<string, string>;
  /** Sprache der Oberfläche (Cookie wb-lang bzw. Accept-Language) */
  lang: 'de' | 'en';
};

export type Settings = {
  base: 'google' | 'sat' | 'dark' | 'osm';
  /** Amtliche Luftbilder der Bundesländer beim Heranzoomen */
  dop: boolean;
  labels: boolean;
  light: boolean;
  terrain: boolean;
  tiles3d: boolean;
  civil: boolean;
  mil: boolean;
  sats: boolean;
  quakes: boolean;
  events: boolean;
  ships: boolean;
  cams: boolean;
  fires: boolean;
  launches: boolean;
  airports: boolean;
  storms: boolean;
  volcanoes: boolean;
  tsunami: boolean;
  /** Frontverlauf Ukraine (DeepStateMap) */
  front: boolean;
  /** Orte mit Kampf- und Gewaltmeldungen (GDELT) */
  conflict: boolean;
  /** Handelsverflechtung (CIA World Factbook) */
  trade: boolean;
  /** GPS-Störungen aus ADS-B-Genauigkeit */
  gpsjam: boolean;
  /** Kreisflüge von Militärflugzeugen */
  orbits: boolean;
  /** Luftalarm Ukraine */
  airalert: boolean;
  /** Wärmesignaturen an der Front (FIRMS) */
  frontfire: boolean;
  /** Militärstützpunkte (Wikidata) */
  bases: boolean;
  /** Länderfarben: Kennzahl (lib/globe/metrics.js) oder 'off' */
  choro: string;
  /** Meerengen (IMF PortWatch) */
  chokepoints: boolean;
  /** Unterseekabel und Pipelines */
  cables: boolean;
  /** Stromflüsse in Europa */
  power: boolean;
  /** Züge in Finnland live (Digitraffic) */
  trains: boolean;
  /** Feuerkugeln (NASA/JPL CNEOS) */
  fireballs: boolean;
  /** Autobahn: Staus, Sperrungen, Baustellen */
  autobahn: boolean;
  /** Lawinenwarnstufen (EAWS) */
  avalanche: boolean;
  /** Satelliten-Annäherungen (CelesTrak SOCRATES) */
  conjunctions: boolean;
  /** Wiedereintritte (Space-Track TIP, sonst CelesTrak) */
  reentries: boolean;
  /** SIGMETs (aviationweather.gov) */
  sigmet: boolean;
  /** Seewarnungen (NGA MSI) */
  navwarn: boolean;
  /** Piraterie (NGA ASAM) */
  asam: boolean;
  /** Radioaktivität: Ortsdosisleistung (BfS, EURDEP) */
  radiation: boolean;
  /** Pegelstände (PEGELONLINE) */
  gauges: boolean;
  /** Internet-Ausfälle je Land (IODA, Cloudflare Radar) */
  internet: boolean;
  /** Nachrichtentisch: verortete Meldungen */
  news: boolean;
  /** Wetterwarnungen des DWD als Flächen */
  dwd: boolean;
  /** Warnungen des Bevölkerungsschutzes (NINA) */
  nina: boolean;
  /** Sonnensystem beim Herauszoomen */
  space: boolean;
  /** Weltraumwetter auf der Erde (Kp-Grenze, Funkausfall, Strahlung) */
  spacewx: boolean;
  radar: boolean;
  /** Radar des DWD (Deutschland, 1 km) */
  dwdradar: boolean;
  clouds: boolean;
  wind: boolean;
  currents: boolean;
  lightning: boolean;
  aurora: boolean;
  /** NASA-Satellitenkarte (Schlüssel aus GIBS_LAYERS) oder 'off' */
  gibs: string;
  /** Dichtekarte der Flüge aus großer Höhe */
  density: boolean;
  hud: boolean;
  detect: boolean;
  mode: string;
  layersOpen: boolean;
};

export type HudCount = { key: string; value: number | string; error: string | null };

export type HudSnapshot = {
  /** Zeitreise: Uhrzeiten zeigen den gewählten Zeitpunkt */
  replay: boolean;
  utc: string;
  local: string;
  lat: string;
  lon: string;
  alt: string;
  heading: number;
  pitch: number;
  counts: HudCount[];
  layer: {
    civil: number; mil: number; sats: number; quakes: number; events: number; ships: number; cams: number; fires: number; launches: number;
    airports: number; storms: number; volcanoes: number; tsunami: number; front: number; conflict: number; trade: number;
    gpsjam: number; orbits: number; airalert: number; frontfire: number; bases: number;
    chokepoints: number; cables: number; power: number; dwd: number; nina: number; space: number;
    trains: number; fireballs: number; autobahn: number; avalanche: number; conjunctions: number; reentries: number;
    sigmet: number; navwarn: number; asam: number; radiation: number; gauges: number; internet: number; news: number;
  };
};

export type ObjectInfo = {
  kind: string;
  title: string;
  subtitle?: string;
  alert?: string | null;
  rows: [string, string][];
  link?: string;
  canCockpit?: boolean;
  /** Webcam: Standbild, optional kurzer Videoclip, Bildwechsel in Sekunden. */
  image?: string | null;
  video?: string | null;
  refresh?: number | null;
  /** Bild ist ein Live-Kamerabild (zeigt die LIVE-Marke). */
  live?: boolean;
  /** Seite, auf die das Bild verlinken muss (Windy). */
  imageLink?: string | null;
  /** Ort für das Wetter in der Infoleiste (fehlt bei Satelliten). */
  at?: { lat: number; lon: number } | null;
  /** Bildnachweis unter dem Bild, etwa „Foto: airport-data.com“. */
  imageCredit?: string | null;
  /** Längerer Text unter den Angaben (Vulkanbericht, Hinweis einer Meldung). */
  note?: string | null;
  /** Weiterführende Artikel (Kampfmeldungen). */
  links?: { title: string; url?: string; sub?: string; text?: string; select?: { layer: string; id: string } }[];
  /** Satellit: Überflüge lassen sich berechnen. */
  passes?: boolean;
  layer?: string;
  id?: string;
};

export type TrackMode = 'none' | 'follow' | 'cockpit';
export type TrackState = { info: ObjectInfo | null; lost: boolean; mode: TrackMode };

/** Zustand des Regenradars: Zeit des gezeigten Bildes, Zeitraffer läuft, zeigt das aktuelle Bild. */
export type RadarState = { time: number; playing: boolean; live: boolean };

/** Stand-Texte der Bildebenen, etwa „Satellitenbild von Mi., 21:00“. */
export type OverlayKey = 'clouds' | 'wind' | 'currents' | 'lightning' | 'gibs' | 'dwdradar' | 'spacewx';
export type OverlayInfo = Partial<Record<OverlayKey, string | null>>;

/** Meldung der Merkliste (lib/globe/alerts.js). */
export type Alert = {
  id: string; time: number; level: 'high' | 'mid' | 'info'; title: string; text: string; layer?: string; objId?: string;
  /** oben einblenden (Regel „popup“); sonst nur im Verlauf und als Zahl am ALARM-Knopf */
  popup?: boolean;
};
export type AlertRules = {
  quake: number | null; emergency: boolean; callsigns: string; launch: boolean; tsunami: boolean;
  storm: boolean; volcano: boolean; notify: boolean; fly: boolean;
  /** Meldungen oben einblenden */
  popup: boolean;
  /** DWD-Warnung ab dieser Stufe (1–4), null = aus */
  dwd: number | null;
  /** NINA-Meldung mit hoher oder extremer Gefahr */
  nina: boolean;
  /** Weltraumwetter (Flares, Stürme, CMEs) */
  spacewx: boolean;
  conflict: number | null; milCountries: string; milCats: string[]; milRegion: [number, number, number, number] | null;
};

export type TourState = { active: boolean; title?: string; why?: string; index?: number; total?: number };
/** Sonnensystem (lib/globe/layers/space.js); null = Kamera in Erdnähe, Leiste aus. */
export type SpaceState = {
  engaged: boolean; focusId: string | null; focus: string | null; free: boolean;
  time: number; rate: number; replay: boolean;
  loading: boolean; error: string | null; counts: { bodies: number; comets: number; craft: number };
  show: { bodies: boolean; comets: boolean; craft: boolean; orbits: boolean; sun: boolean; moons: boolean };
  /** Bahnrechnung der Kleinkörper: kepler | sync (erster Abgleich) | nbody | sun (außerhalb 1950–2100) | catching (rechnet hinterher) */
  orbits: { progress: number | null; error: string | null; mode: string; lag: number | null };
  sun: {
    channel: string; channels: [string, string][]; xray: string | null; regions: number | null;
    cmes: number; cmesEarth: number; kp: number | null; g: number | null; error: string | null;
  };
  /** Nahe Vorbeiflüge an der Erde (JPL CAD) */
  neo?: { list: NeoBrief[]; closest: NeoBrief | null; total: number; upcoming: number; moon: number; loading: boolean; error: string | null };
} | null;
export type NeoBrief = { id: string | null; name: string; t: number; ld: number; km: number; v: number; moon: boolean; size: string | null };
export type MeasureState = { active: boolean; total: number; points: number; segments: { dist: number; brg: number }[] } | null;
export type TimelineState = {
  open: boolean; live: boolean; t: number; from: number | null; to: number; playing: boolean; speed: number;
  frames: number; loading: boolean; error: string | null;
};
export type Pass = { start: number; end: number; maxEl: number; maxAt: number; startAz: number; endAz: number; visible: boolean };

export type Tip ={ title: string; kind: string; x: number; y: number };

/** Wirtschaft eines Landes (CIA World Factbook, lib/server/economy.js). */
export type TradePartner = { code: string | null; en: string; name: string; pct: number | null; value?: number };
export type EconomyCountry = {
  code: string; iso: string | null; name: string; nameEn: string; lat: number; lon: number;
  gdp: number | null; gdpYear: number | null; gdpPc: number | null; growth: number | null; inflation: number | null; unemployment: number | null;
  exports: number | null; imports: number | null; tradeYear: number | null; current: number | null; sectors: (number | null)[];
  expPartners: TradePartner[]; impPartners: TradePartner[]; partnerYear: number | null; expGoods: string[]; impGoods: string[];
};
export type TradeSummary = {
  on: boolean; loaded: boolean; error: string | null; year: number | null; network: boolean; deps: boolean; source: 'comtrade' | 'factbook';
  cmd: string; commodities: Record<string, string> | null; commodityList: [string, string][] | null;
  countries: { code: string; name: string }[];
  selected: (EconomyCountry & {
    dependents: { code: string; iso: string | null; name: string; exp: number | null; imp: number | null }[];
    trade: {
      source: string; year: number | null; exports: number | null; imports: number | null; exp: TradePartner[]; imp: TradePartner[];
      status: 'ok' | 'loading' | 'fallback' | 'factbook'; reason?: string;
    };
  }) | null;
  hubs: { code: string; iso: string | null; name: string; buyer: number; supplier: number; first: number }[];
};

/** Militär-Übersicht (engine.military()). */
export type MilAircraft = { id: string; name: string; type: string | null; cc: string | null; mcat: string; alt: number | null; lat: number; lon: number };
export type MilCountry = { cc: string | null; name: string; flag: string; n: number; cats: Record<string, number>; list: MilAircraft[] };
export type Hotspot = {
  id: string; name: string; region: string | null; country: string; lat: number; lon: number; reports: number;
  kind: 'war' | 'violence' | 'acled'; kinds: [string, number][]; last: number | null; fatalities?: number;
};
export type MilitarySummary = {
  flights: { on: boolean; total: number; error: string | null; byCountry: MilCountry[]; byCat: { key: string; name: string; color: string; n: number }[] };
  front: { t: number; km2: Record<string, number>; attacks: number; areas: number; on: boolean; archive: boolean; loading: boolean } | null;
  frontError: string | null;
  hotspots: {
    on: boolean; loaded: boolean; error: string | null; list: Hotspot[];
    source: 'gdelt' | 'acled' | 'both'; acled: { enabled: boolean; error: string | null; fetched: number | null };
  };
  filter: { cats: string[] | null; cc: string | null };
  gps: {
    on: boolean; loaded: boolean; error: string | null; scan: { points: number; round: number; last: number | null } | null; samples: number;
    total: number; mid: number; high: number; regions: { name: string; cells: number; high: number; n: number; bad: number; id: string }[];
  };
  orbits: { on: boolean; loaded: boolean; error: string | null; tracked: number; list: Orbit[] };
  airalert: { on: boolean; loaded: boolean; error: string | null; t: number | null; active: { id: string; name: string; since: number | null }[]; permanent: string[]; total: number };
  frontfire: { on: boolean; loaded: boolean; error: string | null; total: number; last24: number; days: [string, number][] };
  bases: {
    on: boolean; loaded: boolean; loading: boolean; error: string | null; total: number;
    kinds: { name: string; color: string; n: number }[]; countries: { cc: string | null; name: string; n: number; kinds: number[] }[];
  };
  naval: { enabled: boolean; total: number; byCountry: { cc: string | null; name: string; n: number; list: { id: string; name: string; sog: number | null }[] }[] };
  choro: ChoroSummary;
};
export type Orbit = {
  id: string; cs: string | null; type: string | null; name: string; mcat: string; catName: string; cc: string | null; country: string | null;
  laps: number; dir: string; minutes: number; lat: number; lon: number; radiusKm: number; alt: number | null;
};
export type ChoroSummary = {
  metric: string | null; name?: string; short?: string; source?: string; loading?: boolean; error?: string | null; note?: string | null;
  legend?: { color: string; label: string }[]; year?: number | null; count?: number;
  top?: { iso: string; name: string; value: number; text: string; year: number | null }[];
};

export type Contact = {
  layer: string;
  id: string;
  label: string;
  sub?: string;
  cls: string;
  dist: number;
  brg: number;
};

export type SearchResult = {
  label: string;
  sub?: string;
  layer?: string;
  id?: string;
  lat?: number;
  lon?: number;
  h?: number;
  bbox?: number[];
};

export type CockpitFrame = { pitch: number; gs: number; alt: number; vr: number };

export type SourceHealth = Record<string, { ok: boolean | null; error?: string | null; info?: string }>;

// Rückrufe, über die die Cesium-Engine die React-Oberfläche informiert.
export type EngineUi = {
  toast: (msg: string, ms?: number) => void;
  onTrack: (patch: Partial<TrackState>) => void;
  onHover: (tip: Tip | null) => void;
  onRadar: (state: RadarState | null) => void;
  /** Kurzer Stand-Text einer Bildebene (Wolken, Wind, …); null = Ebene aus. */
  onOverlayInfo: (key: OverlayKey, text: string | null) => void;
  onCockpitFrame: (frame: CockpitFrame) => void;
  onAlert: (alert: Alert) => void;
  onTour: (state: TourState) => void;
  onMeasure: (state: MeasureState) => void;
  onTimeline: (state: TimelineState) => void;
  onSpace: (state: SpaceState) => void;
  /** Die Engine hat eine Einstellung selbst geändert (z. B. Rückfall auf Esri, wenn Google ausfällt). */
  onSetting: (key: keyof Settings, value: unknown) => void;
};
