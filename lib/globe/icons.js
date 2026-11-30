// Symbole werden einmal auf Canvas gezeichnet und von allen Billboards geteilt.
import { tr } from '../i18n.js';
const cache = new Map();

function canvas(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size);
  return c;
}

function memo(key, make) {
  if (!cache.has(key)) cache.set(key, named(make(), key));
  return cache.get(key);
}

// Cesium erkennt ein schon geladenes Bild nur an einer Kennung (Adresse bzw. `src`). Ein Canvas
// ohne Kennung bekommt bei JEDER Zuweisung an ein Billboard eine neue – und damit einen eigenen
// Platz im Textur-Atlas der Sammlung. Bei Tausenden Flugzeugen wuchs der Atlas so auf Tausende
// Kopien desselben Symbols; jedes Vergrößern packt alle neu, das fror die Seite sekundenlang ein.
// Mit `src` teilen sich alle Billboards einer Sammlung einen Eintrag je Symbol.
export function named(canvasEl, key) {
  canvasEl.src = `wuw-icon:${key}`;
  return canvasEl;
}

// Flugzeug von oben, Nase nach oben.
export function planeIcon(color) {
  return memo(`plane:${color}`, () => canvas(48, (g) => {
    g.translate(24, 24);
    g.beginPath();
    g.moveTo(0, -20);
    g.lineTo(3, -12); g.lineTo(3, -4);
    g.lineTo(19, 5); g.lineTo(19, 9); g.lineTo(3, 4);
    g.lineTo(2.5, 13); g.lineTo(8, 17); g.lineTo(8, 20); g.lineTo(0, 18);
    g.lineTo(-8, 20); g.lineTo(-8, 17); g.lineTo(-2.5, 13);
    g.lineTo(-3, 4); g.lineTo(-19, 9); g.lineTo(-19, 5); g.lineTo(-3, -4);
    g.lineTo(-3, -12);
    g.closePath();
    g.shadowColor = color; g.shadowBlur = 6;
    g.fillStyle = color; g.fill();
    g.shadowBlur = 0;
    g.lineWidth = 1.2; g.strokeStyle = 'rgba(0,0,0,0.7)'; g.stroke();
  }));
}

// Schiff als Pfeilspitze, Bug nach oben.
export function shipIcon(color) {
  return memo(`ship:${color}`, () => canvas(32, (g) => {
    g.translate(16, 16);
    g.beginPath();
    g.moveTo(0, -13); g.lineTo(7, 11); g.lineTo(0, 6); g.lineTo(-7, 11);
    g.closePath();
    g.shadowColor = color; g.shadowBlur = 4;
    g.fillStyle = color; g.fill();
    g.shadowBlur = 0;
    g.lineWidth = 1; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.stroke();
  }));
}

export function dotIcon(color, size = 14) {
  return memo(`dot:${color}:${size}`, () => canvas(size, (g, s) => {
    g.beginPath(); g.arc(s / 2, s / 2, s / 2 - 2, 0, Math.PI * 2);
    g.fillStyle = color; g.fill();
    g.lineWidth = 1.5; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.stroke();
  }));
}

// Kamera: Gehäuse mit Objektiv.
// Stecknadel für den Wetterpunkt (Spitze unten in der Mitte)
export function pinIcon(color) {
  return memo(`pin:${color}`, () => canvas(40, (g) => {
    g.shadowColor = color; g.shadowBlur = 8;
    g.fillStyle = color; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(20, 14, 10, Math.PI * 0.82, Math.PI * 0.18); g.lineTo(20, 38); g.closePath(); g.fill(); g.stroke();
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(0,0,0,0.75)';
    g.beginPath(); g.arc(20, 14, 4, 0, Math.PI * 2); g.fill();
  }));
}

export function camIcon(color) {
  return memo(`cam:${color}`, () => canvas(40, (g) => {
    g.shadowColor = color; g.shadowBlur = 6;
    g.fillStyle = color; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.lineWidth = 1.5;
    g.beginPath(); g.roundRect(6, 12, 20, 16, 3); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(26, 17); g.lineTo(35, 12); g.lineTo(35, 28); g.lineTo(26, 23); g.closePath(); g.fill(); g.stroke();
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(0,0,0,0.75)';
    g.beginPath(); g.arc(16, 20, 4, 0, Math.PI * 2); g.fill();
  }));
}

// Rakete, senkrecht stehend.
export function rocketIcon(color) {
  return memo(`rocket:${color}`, () => canvas(40, (g) => {
    g.shadowColor = color; g.shadowBlur = 6;
    g.fillStyle = color; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(20, 3); g.bezierCurveTo(27, 10, 27, 20, 25, 28); g.lineTo(31, 36); g.lineTo(24, 33);
    g.lineTo(16, 33); g.lineTo(9, 36); g.lineTo(15, 28); g.bezierCurveTo(13, 20, 13, 10, 20, 3);
    g.closePath(); g.fill(); g.stroke();
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(0,0,0,0.7)';
    g.beginPath(); g.arc(20, 16, 3, 0, Math.PI * 2); g.fill();
  }));
}

// Vulkan als Dreieck; aktiv mit Glut und Rauchwolke.
export function volcanoIcon(active) {
  return memo(`volcano:${active}`, () => canvas(active ? 36 : 18, (g, s) => {
    const col = active ? '#ff5a36' : '#c26a5a';
    g.fillStyle = col; g.strokeStyle = 'rgba(0,0,0,0.85)'; g.lineWidth = 1.5;
    if (active) { g.shadowColor = '#ff7b2e'; g.shadowBlur = 8; }
    const top = active ? s * 0.42 : 3;
    g.beginPath(); g.moveTo(s / 2 - s * 0.12, top); g.lineTo(s / 2 + s * 0.12, top); g.lineTo(s - 2, s - 2); g.lineTo(2, s - 2); g.closePath();
    g.fill(); g.stroke();
    if (active) {
      g.shadowBlur = 0;
      g.fillStyle = 'rgba(220,220,220,0.85)';
      g.beginPath(); g.arc(s / 2 - 3, s * 0.28, 4, 0, 7); g.arc(s / 2 + 3, s * 0.2, 5, 0, 7); g.arc(s / 2 + 1, s * 0.1, 3.5, 0, 7); g.fill();
    }
  }));
}

// Tsunami-Meldung: Welle in einem Kreis.
export function waveIcon(color) {
  return memo(`wave:${color}`, () => canvas(36, (g) => {
    g.shadowColor = color; g.shadowBlur = 6;
    g.strokeStyle = color; g.lineWidth = 2.5;
    g.beginPath(); g.arc(18, 18, 15, 0, 7); g.stroke();
    g.beginPath(); g.moveTo(7, 22);
    g.bezierCurveTo(10, 12, 18, 10, 22, 15); g.bezierCurveTo(19, 15, 18, 19, 21, 21); g.bezierCurveTo(24, 23, 27, 21, 29, 19);
    g.stroke();
  }));
}

// Symbole für Naturereignisse.
export function eventIcon(cat) {
  return memo(`event:${cat}`, () => canvas(40, (g) => {
    const col = EVENT_COLORS[cat] ?? EVENT_COLORS.other;
    g.translate(20, 20);
    g.lineWidth = 2.5;
    g.strokeStyle = col; g.fillStyle = col;
    g.shadowColor = col; g.shadowBlur = 6;
    if (cat === 'wildfires') {
      // Flamme
      g.beginPath();
      g.moveTo(0, -15);
      g.bezierCurveTo(10, -5, 12, 4, 9, 9);
      g.bezierCurveTo(6, 15, -6, 15, -9, 9);
      g.bezierCurveTo(-12, 3, -6, -2, -4, -7);
      g.bezierCurveTo(-2, -2, 0, -1, 1, -3);
      g.closePath(); g.globalAlpha = 0.9; g.fill();
    } else if (cat === 'severeStorms') {
      // Wirbel
      for (let k = 0; k < 2; k++) {
        g.save(); g.rotate(k * Math.PI);
        g.beginPath(); g.arc(0, 0, 7, Math.PI * 0.1, Math.PI * 1.1); g.stroke();
        g.beginPath(); g.moveTo(7, 2); g.quadraticCurveTo(14, -2, 14, -12); g.stroke();
        g.restore();
      }
      g.beginPath(); g.arc(0, 0, 2.5, 0, Math.PI * 2); g.fill();
    } else if (cat === 'volcanoes') {
      g.beginPath(); g.moveTo(-14, 12); g.lineTo(-4, -8); g.lineTo(4, -8); g.lineTo(14, 12); g.closePath(); g.fill();
      g.fillStyle = '#ffd34d';
      g.beginPath(); g.arc(-4, -13, 2.5, 0, 7); g.arc(3, -15, 3, 0, 7); g.fill();
    } else if (cat === 'seaLakeIce' || cat === 'snow') {
      for (let k = 0; k < 3; k++) {
        g.save(); g.rotate((k * Math.PI) / 3);
        g.beginPath(); g.moveTo(0, -14); g.lineTo(0, 14); g.stroke();
        g.restore();
      }
    } else if (cat === 'floods') {
      for (let k = -1; k <= 1; k++) {
        g.beginPath(); g.moveTo(-13, k * 7);
        g.bezierCurveTo(-6, k * 7 - 5, -1, k * 7 + 5, 6, k * 7);
        g.quadraticCurveTo(10, k * 7 - 3, 13, k * 7); g.stroke();
      }
    } else {
      g.beginPath(); g.moveTo(0, -14); g.lineTo(14, 0); g.lineTo(0, 14); g.lineTo(-14, 0); g.closePath(); g.stroke();
      g.beginPath(); g.arc(0, 0, 3, 0, 7); g.fill();
    }
  }));
}

export const EVENT_COLORS = {
  wildfires: '#ff7b2e',
  severeStorms: '#c58cff',
  volcanoes: '#ff3b3b',
  seaLakeIce: '#9fe8ff',
  snow: '#e8f6ff',
  floods: '#3d9bff',
  dustHaze: '#d9b27a',
  drought: '#d9a13d',
  earthquakes: '#ffda44',
  landslides: '#b88a5a',
  manmade: '#ff5fa8',
  tempExtremes: '#ff4d6d',
  waterColor: '#40e0d0',
  other: '#e6e6e6',
};

export const EVENT_NAMES = {
  wildfires: tr('Waldbrand', 'Wildfire'), severeStorms: tr('Sturm', 'Storm'), volcanoes: tr('Vulkan', 'Volcano'), seaLakeIce: tr('Meereis', 'Sea ice'),
  snow: tr('Schnee', 'Snow'), floods: tr('Flut', 'Flood'), dustHaze: tr('Staub/Dunst', 'Dust/haze'), drought: tr('Dürre', 'Drought'), earthquakes: tr('Erdbeben', 'Earthquake'),
  landslides: tr('Erdrutsch', 'Landslide'), manmade: tr('Menschgemacht', 'Man-made'), tempExtremes: tr('Temperaturextrem', 'Temperature extreme'), waterColor: tr('Wasserfärbung', 'Water color'),
  other: tr('Ereignis', 'Event'),
};

// Markierung für das ausgewählte Objekt: vier Ecken.
export function reticleIcon(color = '#7cffb2') {
  return memo(`reticle:${color}`, () => canvas(64, (g) => {
    g.strokeStyle = color; g.lineWidth = 2.5; g.shadowColor = color; g.shadowBlur = 6;
    const a = 6, b = 20;
    for (const [x, y, dx, dy] of [[a, a, 1, 1], [64 - a, a, -1, 1], [a, 64 - a, 1, -1], [64 - a, 64 - a, -1, -1]]) {
      g.beginPath(); g.moveTo(x, y + dy * (b - a)); g.lineTo(x, y); g.lineTo(x + dx * (b - a), y); g.stroke();
    }
  }));
}

// Gefecht / Angriffsrichtung: zwei gekreuzte Klingen in einem Ring.
export function clashIcon(color) {
  return memo(`clash:${color}`, () => canvas(28, (g) => {
    g.translate(14, 14);
    g.beginPath(); g.arc(0, 0, 11, 0, Math.PI * 2);
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fill();
    g.lineWidth = 2; g.strokeStyle = color; g.stroke();
    g.lineCap = 'round';
    for (const s of [1, -1]) {
      g.beginPath(); g.moveTo(-6 * s, -6); g.lineTo(6 * s, 6);
      g.moveTo(3 * s, 7); g.lineTo(7 * s, 3); // Parierstange
      g.lineWidth = 2.4; g.strokeStyle = '#fff'; g.stroke();
    }
  }));
}
