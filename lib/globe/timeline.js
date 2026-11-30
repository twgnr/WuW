// Zeitreise: zurückspulen und abspielen. Steuert die gemeinsame Uhr (util.clock), blendet die
// Live-Flüge und -Schiffe aus und zeigt stattdessen die Aufzeichnung (layers/replay.js).
// Satelliten, Erdbeben, Brände, Wolken und die Tag/Nacht-Grenze folgen dem gewählten Zeitpunkt.
import { C, api, clock } from './util.js';
import { tr } from '../i18n.js';

export const SPEEDS = [1, 10, 60, 300, 900];

export function createTimeline(viewer, engine, ui) {
  const { layers, overlays } = engine;
  const state = { open: false, playing: false, speed: 60, from: null, to: null, frames: 0, error: null };
  let lastTick = 0;
  let lastReport = 0;
  let seeking = false;

  function report(force) {
    const now = performance.now();
    if (!force && now - lastReport < 250) return;
    lastReport = now;
    ui.onTimeline({
      open: state.open, live: clock.live, t: clock.now(), from: state.from, to: Date.now(),
      playing: state.playing, speed: state.speed, frames: state.frames,
      loading: layers.replay.state.loading, error: state.error ?? layers.replay.state.error,
    });
  }

  async function refreshIndex() {
    const idx = await api('/api/history');
    if (!idx.enabled) throw new Error(tr('Aufzeichnung ist abgeschaltet (HISTORY=off).', 'Recording is switched off (HISTORY=off).'));
    state.frames = idx.frames.length;
    state.from = idx.frames[0]?.[0] ?? null;
    layers.replay.setIndex(idx.frames);
    return idx;
  }

  // Zeitpunkt t (ms) zeigen; null = zurück zur Gegenwart.
  async function seek(t) {
    if (t == null || t >= Date.now() - 30_000) { goLive(); return; }
    const wasLive = clock.live;
    clock.replay = Math.max(state.from ?? t, t);
    if (wasLive) {
      layers.flights.suspend(true);
      layers.ships.suspend?.(true);
      layers.trains?.suspend?.(true); // Züge werden nicht aufgezeichnet
      layers.quakes.setReplay?.(true);
      layers.fires.setReplay?.(true);
      layers.replay.activate(true);
      engine.tracker.close();
    }
    viewer.clock.shouldAnimate = false;
    viewer.clock.currentTime = C.JulianDate.fromDate(new Date(clock.replay));
    overlays.clouds.setTime(clock.replay);
    layers.sats.refresh();
    seeking = true;
    try { await layers.replay.seek(clock.replay); } finally { seeking = false; }
    report(true);
  }

  function goLive() {
    const was = !clock.live;
    clock.replay = null;
    state.playing = false;
    if (was) {
      layers.flights.suspend(false);
      layers.ships.suspend?.(false);
      layers.trains?.suspend?.(false);
      layers.quakes.setReplay?.(false);
      layers.fires.setReplay?.(false);
      layers.replay.activate(false);
      overlays.clouds.setTime(null);
      engine.tracker.close();
    }
    viewer.clock.currentTime = C.JulianDate.now();
    viewer.clock.shouldAnimate = true;
    layers.sats.refresh();
    report(true);
  }

  return {
    get state() { return state; },
    async open() {
      state.open = true;
      try {
        await refreshIndex();
        state.error = state.frames ? null : tr('Noch keine Aufzeichnung – der Server legt alle paar Minuten einen Schnappschuss an.', 'No recording yet – the server saves a snapshot every few minutes.');
      } catch (err) { state.error = err.message; }
      report(true);
    },
    close() {
      goLive();
      state.open = false;
      layers.replay.setIndex(null);
      report(true);
    },
    seek,
    live: goLive,
    play(on) {
      if (on && clock.live) {
        // Aus der Gegenwart heraus: eine Stunde zurück und von dort abspielen
        if (!state.from) return;
        seek(Math.max(state.from, Date.now() - 3600_000)).then(() => { state.playing = true; report(true); });
        return;
      }
      state.playing = on;
      report(true);
    },
    setSpeed(x) { state.speed = SPEEDS.includes(x) ? x : 60; report(true); },
    /** Jedes Bild: beim Abspielen die Uhr vorstellen. */
    tick(now) {
      const dt = lastTick ? now - lastTick : 0;
      lastTick = now;
      if (!state.open) return;
      if (!clock.live && state.playing && !seeking && dt > 0 && dt < 1000) {
        const next = clock.replay + dt * state.speed;
        if (next >= Date.now() - 30_000) { goLive(); return; }
        clock.replay = next;
        viewer.clock.currentTime = C.JulianDate.fromDate(new Date(next));
        overlays.clouds.setTime(next);
        // Neue Schnappschüsse erst laden, wenn der Zeitpunkt sie braucht (seek lädt nach).
        layers.replay.seek(next);
      }
      // Index ab und zu auffrischen, damit neue Schnappschüsse erscheinen
      if (now - (state.indexAt ?? 0) > 60_000) { state.indexAt = now; refreshIndex().catch(() => {}); }
      report(false);
    },
  };
}
