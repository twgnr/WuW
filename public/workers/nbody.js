// Web Worker: rechnet die Bahnen aller Asteroiden und Kometen mit der Anziehung von Sonne und Planeten
// (nbody-core.js), ohne die Darstellung aufzuhalten. Liegt unter public/, damit ihn der Browser direkt als
// Modul lädt – am Bundler vorbei wie Cesium selbst.
//
// Nachrichten an den Worker:
//   { type: 'init', planets, elems: Float64Array (je 7: a, e, i, Ω, ω, M zur Epoche, Epoche JD), jd }
//   { type: 'target', jd }   – auf diese Zeit hinrechnen (darf sich laufend ändern, etwa im Zeitraffer)
// Nachrichten vom Worker:
//   { type: 'progress', p }  – Anteil beim ersten Abgleich aller Epochen
//   { type: 'state', jd, pos: Float64Array (je x, y, z in AE, heliozentrisch ICRF), perturbed }
import { makePlanets, createSystem } from './nbody-core.js';

let sys = null;
let all = null;
let target = null;
let running = false;
let ready = false; // erst nach dem Abgleich aller Epochen weiterrechnen
let lastPost = 0;

function post() {
  const pos = new Float64Array(sys.n * 3);
  for (let i = 0; i < sys.n; i++) {
    pos[i * 3] = sys.state[i * 6]; pos[i * 3 + 1] = sys.state[i * 6 + 1]; pos[i * 3 + 2] = sys.state[i * 6 + 2];
  }
  self.postMessage({ type: 'state', jd: sys.time[0], pos, perturbed: sys.perturbed }, [pos.buffer]);
  lastPost = Date.now();
}

// In Stücken von höchstens 40 ms rechnen, damit neue Ziele dazwischen ankommen
function loop() {
  if (!sys || target == null) { running = false; return; }
  const done = sys.advance(all, target, 40);
  if (done || Date.now() - lastPost > 150) post();
  if (done) { running = false; return; }
  setTimeout(loop, 0);
}

function kick() {
  if (!running) { running = true; setTimeout(loop, 0); }
}

self.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === 'init') {
    const planets = makePlanets(m.planets);
    sys = createSystem(planets, m.elems);
    all = sys.all();
    // Erst alle Körper von ihrer Bahnepoche auf eine gemeinsame Zeit bringen
    const it = sys.sync(m.jd);
    let lastProgress = 0;
    const syncStep = () => {
      const r = it.next();
      if (!r.done) {
        if (Date.now() - lastProgress > 200) { self.postMessage({ type: 'progress', p: r.value }); lastProgress = Date.now(); }
        setTimeout(syncStep, 0);
        return;
      }
      self.postMessage({ type: 'progress', p: 1 });
      post();
      ready = true;
      target ??= m.jd;
      kick();
    };
    syncStep();
  } else if (m.type === 'target') {
    target = m.jd;
    if (ready) kick();
  }
};
