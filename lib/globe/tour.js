// Tour (Kiosk-Modus): Die Kamera fliegt nacheinander die gerade spannendsten Orte an – stärkstes
// Beben, Notfälle in der Luft, laufende oder nächste Raketenstarts, Tropenstürme, ausbrechende
// Vulkane, Tsunami-Warnungen, Unwetter und Gefahren in Deutschland, die ISS, den stärksten Brand –
// und kreist dort langsam.
// Jede Eingabe (Klick, Mausrad, Taste) beendet die Tour.
import { tr } from '../i18n.js';

const DWELL_MS = 18_000;
const FLY_MS = 2600;
const SPIN = 0.0016; // Drehung je Bild (Bogenmaß)

export function createTour(viewer, engine, ui) {
  const { layers, tracker } = engine;
  let active = false;
  let stops = [];
  let index = -1;
  let stepAt = 0;
  let phase = 'fly'; // fly | orbit
  const canvas = viewer.scene.canvas;

  function collect() {
    const out = [];
    const add = (layer, id, title, why) => { if (id != null && layers[layer]?.position(id)) out.push({ layer, id, title, why }); };
    const quakes = (layers.quakes.list?.() ?? []).filter((q) => Date.now() - q.time < 86400_000).sort((a, b) => (b.mag ?? 0) - (a.mag ?? 0));
    if (quakes[0]) add('quakes', quakes[0].id, `M ${quakes[0].mag.toFixed(1)} ${quakes[0].place ?? ''}`, tr('Stärkstes Beben der letzten 24 Stunden', 'Strongest earthquake in the last 24 hours'));
    for (const f of layers.flights.emergencies().slice(0, 2)) add('flights', f.id, f.name, tr(`Notfall in der Luft (${f.emg ?? `Squawk ${f.sq}`})`, `In-flight emergency (${f.emg ?? `Squawk ${f.sq}`})`));
    const launches = (layers.launches.list?.() ?? []).filter((l) => Date.parse(l.net) > Date.now() - 3600_000);
    const live = launches.find((l) => l.live);
    const next = live ?? launches[0];
    if (next) add('launches', next.pad, next.name, live ? tr('Raketenstart – Übertragung läuft', 'Rocket launch – livestream running') : tr('Nächster Raketenstart', 'Next rocket launch'));
    for (const s of (layers.storms.list?.() ?? []).slice(0, 2)) add('storms', s.id, s.name, tr('Tropensturm', 'Tropical storm'));
    for (const t of (layers.tsunami.list?.() ?? []).filter((x) => x.level !== 'information').slice(0, 1)) add('tsunami', t.id, t.title, tr(`Tsunami-${t.levelText}`, `Tsunami ${t.levelText}`));
    // Schwerste Unwetterwarnung des DWD (ab Stufe 3) und schwerste Meldung des Bevölkerungsschutzes
    const dwd = (layers.dwd.state.on ? layers.dwd.list() : []).find((w) => w.level >= 3);
    if (dwd) add('dwd', dwd.id, dwd.headline, `DWD: ${dwd.levelText}`);
    const nina = (layers.nina.state.on ? layers.nina.list() : []).find((w) => w.level >= 3);
    if (nina) add('nina', nina.id, nina.title, tr(`Warnung des Bevölkerungsschutzes (${nina.srcName})`, `Civil protection warning (${nina.srcName})`));
    const erupting = (layers.volcanoes.active?.() ?? []).filter((v) => /Eruptive/.test(v.kind));
    for (const v of erupting.slice(0, 3)) add('volcanoes', v.id, v.name, /New/.test(v.kind) ? tr('Neuer Vulkanausbruch', 'New volcanic eruption') : tr('Vulkan im Ausbruch', 'Volcano erupting'));
    const hot = (layers.conflict?.state.on ? layers.conflict.list() : []).find((s) => s.kind === 'war' || s.kind === 'acled');
    if (hot) add('conflict', hot.id, `${hot.name}, ${hot.country}`, tr(`Die meisten Kampfmeldungen der letzten 24 Stunden (${hot.reports} Artikel)`, `Most combat reports in the last 24 hours (${hot.reports} articles)`));
    add('sats', '25544', 'ISS', tr('Internationale Raumstation', 'International Space Station'));
    const fire = layers.fires.strongest?.();
    if (fire) add('fires', fire.id, tr('Stärkster Brandherd', 'Strongest fire hotspot'), tr(`Stärkster Brand der letzten 24 Stunden (${Math.round(fire.frp)} MW)`, `Strongest fire in the last 24 hours (${Math.round(fire.frp)} MW)`));
    const fast = layers.flights.fastest();
    if (fast) add('flights', fast.id, fast.name, tr(`Schnellstes Flugzeug (${Math.round(fast.gs)} kt über Grund)`, `Fastest aircraft (${Math.round(fast.gs)} kt ground speed)`));
    return out;
  }

  function report() {
    const s = stops[index];
    ui.onTour(active ? { active, title: s?.title ?? '', why: s?.why ?? '', index: index + 1, total: stops.length } : { active: false });
  }

  function next() {
    stops = collect();
    if (!stops.length) { stop(); ui.toast(tr('Tour: gerade nichts Besonderes geladen.', 'Tour: nothing notable loaded right now.')); return; }
    index = (index + 1) % stops.length;
    const s = stops[index];
    tracker.select(s.layer, s.id, { fly: true });
    phase = 'fly';
    stepAt = performance.now();
    report();
  }

  // Eine Eingabe des Nutzers beendet die Tour.
  const interrupt = () => { if (active) { stop(); ui.toast(tr('Tour beendet.', 'Tour ended.')); } };
  const onKey = (ev) => { if (ev.key !== 'g' && ev.key !== 'G') interrupt(); };

  function start() {
    if (active) return;
    active = true;
    index = -1;
    canvas.addEventListener('pointerdown', interrupt);
    canvas.addEventListener('wheel', interrupt, { passive: true });
    addEventListener('keydown', onKey);
    next();
  }

  function stop() {
    if (!active) return;
    active = false;
    canvas.removeEventListener('pointerdown', interrupt);
    canvas.removeEventListener('wheel', interrupt);
    removeEventListener('keydown', onKey);
    if (tracker.mode === 'follow') tracker.follow(); // Verfolgen beenden, Auswahl bleibt
    report();
  }

  return {
    start, stop,
    toggle() { if (active) stop(); else start(); },
    get active() { return active; },
    tick(now) {
      if (!active) return;
      if (phase === 'fly' && now - stepAt > FLY_MS) {
        // Angekommen: am Ziel festmachen und langsam kreisen
        if (tracker.mode !== 'follow') tracker.follow();
        phase = 'orbit';
      } else if (phase === 'orbit') {
        if (tracker.mode === 'follow') viewer.camera.rotateRight(SPIN);
        if (now - stepAt > DWELL_MS) next();
      }
    },
    destroy() { stop(); },
  };
}
