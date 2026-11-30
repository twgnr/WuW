// Flüssigkeit messen: öffnet die laufende Seite in einem Chrome ohne Fenster, zoomt per Mausrad
// an drei Stellen hinein und heraus und prüft Bildzeiten, lange Blockaden und die Textur-Atlanten.
//
//   npm run dev            (oder: npm run build && npm start)
//   npm run perf           [-- --url=http://127.0.0.1:4848 --set=wind,currents --top --profile=datei.cpuprofile]
//
// --set=a,b   Einstellungen vor der Messung einschalten (Namen wie in DEFAULTS in components/WhatsUpWorld.tsx)
// --init=js   JavaScript vor dem Laden der Seite ausführen (Schalter zum Ausprobieren)
// --quick     nur eine Stelle und kürzere Ladezeit (schneller Vergleich beim Ausprobieren)
// --cold      mit leerem Browserprofil messen (wie beim allerersten Besuch)
// --top       die teuersten Funktionen ausgeben (gesamt und innerhalb langer Blockaden)
// --shot=x.png  Bildschirmfoto nach dem ersten Hineinzoomen speichern (Sichtkontrolle)
// --profile   CPU-Profil speichern (in den Chrome-Entwicklerwerkzeugen unter "Performance" ladbar)
//
// Chrome wird über CHROME_PATH gesucht, sonst an den üblichen Orten. Endet mit Fehlercode 1,
// wenn eine Grenze gerissen wird – so fällt ein Rückschritt auf, bevor man ihn spürt.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Grenzen. Der Atlas ist der wichtigste Wächter: Bekommt ein Canvas-Symbol keine Kennung
// (siehe named() in lib/globe/icons.js), legt Cesium je Billboard eine Kopie an – Tausende Einträge.
const MAX_ATLAS_IMAGES = 300; // je Sammlung; Schriftzeichen der Beschriftungen zählen mit
// Beim allerersten Lauf übersetzt die Grafikkarte noch Shader (einzelne Blockaden um 150 ms);
// danach liegen sie im Zwischenspeicher des Messprofils. Die Grenzen lassen dafür Luft.
const MAX_LONG_TASK_MS = 250;
const MAX_FRAMES_OVER_50 = 8;

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
const URL_ = args.url ?? 'http://127.0.0.1:4848/';
const PORT = 9300 + Math.floor(Math.random() * 500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  const list = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ];
  return list.find((p) => p && existsSync(p));
}

const chromePath = findChrome();
if (!chromePath) { console.error('Kein Chrome gefunden – Pfad in CHROME_PATH angeben.'); process.exit(2); }
try { await fetch(URL_); } catch { console.error(`${URL_} antwortet nicht – erst "npm run dev" oder "npm start" starten.`); process.exit(2); }

// Eigenes Browserprofil, das zwischen den Läufen bleibt (Shader-Zwischenspeicher wie im echten Gebrauch).
// --cold löscht es vorher.
const profileDir = path.join(os.tmpdir(), 'wuw-perf-profile');
if (args.cold) rmSync(profileDir, { recursive: true, force: true });
mkdirSync(profileDir, { recursive: true });
const chrome = spawn(chromePath, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profileDir}`,
  '--window-size=1600,900', '--enable-gpu', '--ignore-gpu-blocklist', 'about:blank',
], { stdio: 'ignore' });

let ws;
let closeBrowser = null;
let failed = [];
try {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(250);
    try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page'); } catch { /* startet noch */ }
  }
  if (!target) throw new Error('Chrome ließ sich nicht steuern.');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result ?? d); pending.delete(d.id); }
  };
  const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const evalJs = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;

  // Sauber schließen statt abschießen: nur dann schreibt Chrome seinen Shader-Zwischenspeicher.
  closeBrowser = () => Promise.race([send('Browser.close'), sleep(3000)]);
  await send('Page.enable');
  // Einstellungen wie von Hand gewählt: aus dem Speicher der Seite gelesen (lib/store). Immer setzen,
  // damit ein früherer Lauf im selben Messprofil nichts hinterlässt – ohne --set gelten die Vorgaben.
  const on = args.set ? Object.fromEntries(String(args.set).split(',').map((k) => [k.trim(), true])) : {};
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('wuw:settings', ${JSON.stringify(JSON.stringify(on))}); } catch {}` });
  if (typeof args.init === 'string') await send('Page.addScriptToEvaluateOnNewDocument', { source: args.init });
  await send('Page.navigate', { url: URL_ });
  for (let i = 0; i < 120; i++) { await sleep(500); if (await evalJs('!!window.wuw')) break; }
  if (!(await evalJs('!!window.wuw'))) throw new Error('Die Engine ist nicht gestartet (window.wuw fehlt).');
  console.log(`Grafik: ${await evalJs('window.wuw.gpu')}`);
  await sleep(args.quick ? 10_000 : 20_000); // Daten laden lassen
  const counts = JSON.parse(await evalJs('JSON.stringify(window.wuw.hud.snapshot().layer)'));
  console.log('Objekte:', Object.entries(counts).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(', '));

  await evalJs(`(() => {
    window.__frames = []; window.__long = []; window.__byHeight = {};
    let last = 0;
    const cam = window.wuw.viewer.camera;
    const loop = (t) => {
      if (last) {
        const dt = +(t - last).toFixed(1);
        window.__frames.push(dt);
        // je Zehnerpotenz der Kamerahöhe: [Bilder, Summe ms, Bilder über 50 ms]
        const k = Math.max(0, Math.floor(Math.log10(Math.max(1, cam.positionCartographic.height))));
        const b = (window.__byHeight[k] ??= [0, 0, 0]);
        b[0]++; b[1] += dt; if (dt > 50) b[2]++;
      }
      last = t;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ entryTypes: ['longtask'] });
  })()`);
  const profiling = args.top || args.profile;
  if (profiling) {
    await send('Profiler.enable');
    await send('Profiler.setSamplingInterval', { interval: 500 });
    await send('Profiler.start');
  }
  const t0 = await evalJs('performance.now()');

  const wheel = (dy, x, y) => send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy });
  const burst = async (n, dy, x, y, pause) => { for (let i = 0; i < n; i++) { await wheel(dy, x, y); await sleep(70); } await sleep(pause); };
  let shot = typeof args.shot === 'string' ? args.shot : null;
  for (const [x, y] of [[800, 450], [700, 380], [900, 420]].slice(0, args.quick ? 1 : 3)) {
    await burst(45, -120, x, y, 2500); // weit hinein
    if (shot) {
      writeFileSync(shot, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      console.log(`Bildschirmfoto: ${shot}`);
      shot = null;
    }
    await burst(20, 120, x, y, 1500);
    await burst(20, -120, x, y, 2500);
    await burst(50, 120, x, y, 2500); // ganz heraus
  }

  const profile = profiling ? (await send('Profiler.stop')).profile : null;
  const frames = JSON.parse(await evalJs('JSON.stringify(window.__frames)')).sort((a, b) => a - b);
  const long = JSON.parse(await evalJs('JSON.stringify(window.__long)'));
  const byHeight = JSON.parse(await evalJs('JSON.stringify(window.__byHeight)'));
  const atlas = JSON.parse(await evalJs(`(() => {
    const out = [];
    const prims = window.wuw.viewer.scene.primitives;
    for (let i = 0; i < prims.length; i++) {
      const p = prims.get(i);
      const a = p._textureAtlas ?? p._billboardCollection?._textureAtlas;
      if (a) out.push([a.numberOfImages, a.texture ? a.texture.width + 'x' + a.texture.height : '-']);
    }
    return JSON.stringify(out);
  })()`));

  // ── Auswertung ──
  const q = (p) => frames[Math.min(frames.length - 1, Math.floor(frames.length * p))];
  const over = (ms) => frames.filter((x) => x > ms).length;
  const worstLong = Math.max(0, ...long.map((l) => l[1]));
  const worstAtlas = atlas.reduce((a, b) => (b[0] > a[0] ? b : a), [0, '-']);
  console.log(`\nBilder ${frames.length} · Median ${q(0.5)} ms · p95 ${q(0.95)} ms · p99 ${q(0.99)} ms · längstes ${frames.at(-1)} ms`);
  console.log(`Bilder über 20 ms: ${over(20)} · über 50 ms: ${over(50)} · über 100 ms: ${over(100)}`);
  const km = (k) => (k < 3 ? `${10 ** k} m` : `${(10 ** (k - 3)).toLocaleString('de-DE')} km`);
  console.log('Nach Kamerahöhe: ' + Object.entries(byHeight).sort((a, b) => a[0] - b[0]).map(([k, [n, sum, slow]]) => `ab ${km(+k)}: ∅ ${(sum / n).toFixed(1)} ms${slow ? ` (${slow}× über 50 ms)` : ''}`).join(' · '));
  console.log(`Lange Blockaden: ${long.length}, zusammen ${long.reduce((a, b) => a + b[1], 0)} ms, längste ${worstLong} ms`);
  console.log(`Textur-Atlanten (Bilder@Größe): ${atlas.filter((a) => a[0]).map((a) => `${a[0]}@${a[1]}`).join(' ')}`);

  if (worstAtlas[0] > MAX_ATLAS_IMAGES) failed.push(`Ein Textur-Atlas hat ${worstAtlas[0]} Bilder (${worstAtlas[1]}), erlaubt sind ${MAX_ATLAS_IMAGES} – bekommt ein Symbol keine Kennung? (named() in lib/globe/icons.js)`);
  if (worstLong > MAX_LONG_TASK_MS) failed.push(`Längste Blockade ${worstLong} ms, erlaubt sind ${MAX_LONG_TASK_MS} ms.`);
  if (over(50) > MAX_FRAMES_OVER_50) failed.push(`${over(50)} Bilder über 50 ms, erlaubt sind ${MAX_FRAMES_OVER_50}.`);

  if (profile) {
    if (typeof args.profile === 'string') { writeFileSync(args.profile, JSON.stringify(profile)); console.log(`CPU-Profil: ${args.profile}`); }
    const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
    const parent = new Map();
    for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
    const name = (n) => `${n.callFrame.functionName || '(anonym)'} ${n.callFrame.url.split('/').slice(-2).join('/').split('?')[0]}:${n.callFrame.lineNumber + 1}`;
    const inLong = (t) => long.some(([s, dur]) => t >= s - 2 && t <= s + dur + 2);
    const self = new Map(), incl = new Map(), inclLong = new Map();
    let t = 0;
    profile.samples.forEach((id, i) => {
      const dt = profile.timeDeltas[i] / 1000;
      t += dt;
      const isLong = inLong(t0 + t);
      const k = name(nodes.get(id));
      self.set(k, (self.get(k) ?? 0) + dt);
      const seen = new Set();
      for (let cur = id; cur != null; cur = parent.get(cur)) {
        const kk = name(nodes.get(cur));
        if (seen.has(kk)) continue;
        seen.add(kk);
        incl.set(kk, (incl.get(kk) ?? 0) + dt);
        if (isLong) inclLong.set(kk, (inclLong.get(kk) ?? 0) + dt);
      }
    });
    const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `  ${v.toFixed(0).padStart(6)} ms  ${k}`).join('\n');
    if (args.top) {
      console.log(`\nGesamt ${t.toFixed(0)} ms – Eigenzeit:\n${top(self, 25)}`);
      console.log(`\nMit Aufrufen:\n${top(incl, 40)}`);
      if (long.length) console.log(`\nInnerhalb langer Blockaden (mit Aufrufen):\n${top(inclLong, 30)}`);
    }
  }
} catch (err) {
  failed.push(err.message);
} finally {
  try { await closeBrowser?.(); await sleep(1500); ws?.close(); } catch { /* schon zu */ }
  chrome.kill();
}

if (failed.length) { console.error(`\n✗ ${failed.join('\n✗ ')}`); process.exit(1); }
console.log('\n✓ Alle Grenzen eingehalten.');
