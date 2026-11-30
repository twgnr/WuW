// Verschieben mit linker und rechter Maustaste gleichzeitig: die Kamera gleitet parallel zum Bildschirm
// (X/Y), statt sich zu drehen oder zu zoomen.
//
// Cesium kennt solche Tastenkombinationen nicht, und Zeigerereignisse melden sie nur halb: Die zweite
// Taste kommt nicht als pointerdown, sondern als pointermove mit geänderter Tastenmaske (buttons = 3),
// ebenso das Loslassen der ersten. Würde man Cesium danach die übrige Taste zurückgeben, käme es
// durcheinander (vertauschte Tasten, Sprünge, Nachschwingen mit dem Schwung einer früheren Geste).
// Deshalb gehört eine Geste, sobald beide Tasten gedrückt waren, bis zum Loslassen ALLER Tasten dem
// Verschieben:
// - Beim Übergang bekommt Cesium einmal ein Loslassen der Taste, die es kennt – weit außerhalb, damit
//   es nicht als Klick zählt. Danach glaubt Cesium, keine Taste sei gedrückt.
// - Alle Bewegungen bis zum Ende fangen wir in der Capture-Phase am Elternelement ab, bevor sie Cesium
//   erreichen (Cesium hört am Canvas). Lässt man eine Taste los und zieht weiter, verschiebt man weiter.
// Kein globales Abschalten, das hängen bleiben könnte.
//
// In Erdnähe: Kamera seitlich bzw. nach oben/unten, so weit, dass der Boden unter der Maus mitläuft.
// Im Sonnensystem: der Drehpunkt wandert mit (Fokus „frei“), danach dreht man um den neuen Punkt.

const BOTH = 3; // linke (1) + rechte (2) Taste

export function createPan(viewer, { tracker, space }) {
  const scene = viewer.scene;
  const camera = viewer.camera;
  const canvas = scene.canvas;
  const host = canvas.parentElement ?? canvas;
  let panning = false;      // diese Geste gehört dem Verschieben, bis alle Tasten los sind
  let lastX = 0, lastY = 0;
  let cesiumButton = -1;    // Taste, die Cesium für gedrückt hält (aus dem letzten pointerdown)
  let synthetic = false;    // gerade selbst erzeugtes Ereignis – nicht noch einmal behandeln

  const metersPerPixel = (d) => (2 * d * Math.tan(camera.frustum.fovy / 2)) / Math.max(1, canvas.clientHeight);

  function move(dx, dy) {
    if (space.pan(dx, dy)) return; // im Sonnensystem: Drehpunkt verschieben
    const h = Math.max(10, camera.positionCartographic.height);
    const m = metersPerPixel(h);
    // Maus nach rechts → Bild nach rechts → Kamera nach links
    camera.moveLeft(dx * m);
    camera.moveUp(dy * m);
  }

  // Cesium die Taste loslassen lassen – weit außerhalb, damit es kein Klick wird
  function releaseForCesium(e) {
    if (cesiumButton < 0) return;
    synthetic = true;
    try {
      canvas.dispatchEvent(new PointerEvent('pointerup', {
        bubbles: true, cancelable: true, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: true,
        button: cesiumButton, buttons: 0, clientX: e.clientX + 100000, clientY: e.clientY,
      }));
    } finally {
      synthetic = false;
    }
    cesiumButton = -1;
  }

  const onDown = (e) => {
    if (e.pointerType !== 'mouse') return;
    if (e.button === 0 || e.button === 2) cesiumButton = e.button;
  };
  const onUp = (e) => {
    if (e.pointerType !== 'mouse' || synthetic) return;
    if (panning) {
      if (e.buttons & BOTH) return; // noch eine Taste unten: Geste geht weiter
      panning = false;
      e.stopPropagation(); // Cesium weiß von dieser Geste nichts mehr
      return;
    }
    if (!(e.buttons & BOTH)) cesiumButton = -1;
  };
  const onMove = (e) => {
    if (e.pointerType !== 'mouse') return;
    const both = (e.buttons & BOTH) === BOTH;
    if (!panning) {
      if (!both || tracker.mode === 'cockpit') return;
      panning = true;
      lastX = e.clientX; lastY = e.clientY;
      if (tracker.mode === 'follow') tracker.follow(); // Verfolgen hält die Kamera fest – beenden
      releaseForCesium(e);
    } else if (!(e.buttons & BOTH)) {
      // Taste außerhalb des Fensters losgelassen: Geste ohne pointerup beendet
      panning = false;
      return;
    } else {
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      if (dx || dy) move(dx, dy);
    }
    // Cesium soll diese Bewegung nicht sehen (sonst drehte und zoomte es gleichzeitig)
    e.stopPropagation();
    e.preventDefault();
  };

  // Capture-Phase am Elternelement: läuft vor Cesiums Zuhörern am Canvas
  host.addEventListener('pointerdown', onDown, true);
  host.addEventListener('pointerup', onUp, true);
  host.addEventListener('pointercancel', onUp, true);
  host.addEventListener('pointermove', onMove, true);

  return {
    get active() { return panning; },
    destroy() {
      host.removeEventListener('pointerdown', onDown, true);
      host.removeEventListener('pointerup', onUp, true);
      host.removeEventListener('pointercancel', onUp, true);
      host.removeEventListener('pointermove', onMove, true);
    },
  };
}
