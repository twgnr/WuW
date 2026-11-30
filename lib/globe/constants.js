// Konstanten ohne Cesium-Abhängigkeit – dürfen auch von React-Komponenten direkt importiert werden.
import { tr } from '../i18n.js';
export const MODES = [
  { key: 'normal', name: 'NORMAL' },
  { key: 'nvg', name: tr('NACHTSICHT', 'NIGHT VISION') },
  { key: 'flir', name: tr('FLIR WEISS-HEISS', 'FLIR WHITE-HOT') },
  { key: 'thermal', name: tr('WÄRMEBILD', 'THERMAL') },
  { key: 'crt', name: tr('RÖHRE', 'CRT') },
  { key: 'noir', name: 'NOIR' },
];

// Satellitenkarten der NASA (GIBS) – Schlüssel wie in lib/server/weather.js
export const GIBS_LAYERS = [
  ['off', tr('keine', 'none')],
  ['truecolor', tr('Echtfarben (Vortag)', 'True color (previous day)')],
  ['night', tr('Lichter bei Nacht', 'Lights at night')],
  ['sst', tr('Meerestemperatur', 'Sea surface temperature')],
  ['sstanom', tr('Abweichung Meerestemperatur', 'Sea surface temperature anomaly')],
  ['snow', tr('Schneedecke', 'Snow cover')],
  ['aerosol', tr('Rauch, Staub, Dunst', 'Smoke, dust, haze')],
  ['lst', tr('Bodentemperatur (Tag)', 'Land surface temperature (day)')],
];

export const CLASS_COLORS = {
  civil: '#5fe3ff', mil: '#ff8a3d', gnd: '#8796a3', emg: '#ff3355',
  sat: '#ffe066', quake: '#ff4d4d', event: '#ff7b2e', ship: '#6dff9a', cam: '#ff5fd2', launch: '#9dff6a',
  train: '#ff6ec7',
};

// Nachrichtentisch (lib/globe/layers/news.js, components/News.tsx): Themen mit Farbe, Quellenkürzel
export const NEWS_TOPICS = {
  quake: { name: tr('Erdbeben / Vulkan', 'Earthquake / Volcano'), color: '#ffd43b' },
  disaster: { name: tr('Katastrophe / Unwetter', 'Disaster / Severe weather'), color: '#ff922b' },
  conflict: { name: tr('Konflikt / Militär', 'Conflict / Military'), color: '#ff4d4f' },
  transport: { name: tr('Luftfahrt / Verkehr', 'Aviation / Transport'), color: '#4dabf7' },
  economy: { name: tr('Wirtschaft', 'Economy'), color: '#38d9a9' },
  politics: { name: tr('Politik', 'Politics'), color: '#b197fc' },
  other: { name: tr('Sonstiges', 'Other'), color: '#ced4da' },
};
export const NEWS_SHORT = { tagesschau: 'tagesschau', dw: 'DW', spiegel: 'SPIEGEL', bbc: 'BBC', aljazeera: 'Al Jazeera', france24: 'France 24', npr: 'NPR', guardian: 'Guardian' };

export const SAT_GROUP_COLORS = {
  stations: '#ffffff', visual: '#ffe066', 'gps-ops': '#7cffb2', galileo: '#4dabff', glo: '#ff6b6b',
  beidou: '#ffa94d', weather: '#63e6be', resource: '#da77f2', geo: '#ff8787', military: '#ff922b',
  starlink: '#a5d8ff', oneweb: '#b197fc',
};
