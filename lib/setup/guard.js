// Wer darf den Einrichtungsassistenten benutzen? Nur der Rechner selbst.
//
// - Host muss localhost / 127.0.0.1 / [::1] sein (gegen DNS-Rebinding und Zugriffe aus dem Netz).
// - Schreibende Aufrufe zusätzlich nur von der eigenen Seite (Origin), sonst könnte jede Webseite,
//   die man gerade offen hat, Schlüssel in die .env schreiben.
// - Ist ALLOWED_HOSTS gesetzt, läuft die App womöglich im Heimnetz. Den Host-Kopf kann dort jeder
//   fälschen; der Assistent speichert dann nur mit SETUP=on. SETUP=off schaltet ihn ganz ab.
// Meldungen sind zweisprachig (L()) – wer sie anzeigt, löst sie mit resolve() auf.
import { L } from '../i18n-core.js';

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

export const hostName = (host) => (host ?? '').toLowerCase().replace(/:\d+$/, '');
export const isLoopbackHost = (host) => LOOPBACK.includes(hostName(host));

export function setupMode() {
  const v = (process.env.SETUP ?? '').trim().toLowerCase();
  if (v === 'off') {
    return { enabled: false, writable: false, reason: L('Der Einrichtungsassistent ist abgeschaltet (SETUP=off in der .env).', 'The setup wizard is turned off (SETUP=off in the .env).') };
  }
  const lan = (process.env.ALLOWED_HOSTS ?? '').trim() !== '';
  if (lan && v !== 'on') {
    return {
      enabled: true, writable: false,
      reason: L(
        'ALLOWED_HOSTS ist gesetzt – die App ist womöglich im Heimnetz erreichbar. Zum Schutz speichert der Assistent im Browser nicht. Im Terminal „npm run setup“ ausführen oder SETUP=on in die .env schreiben.',
        'ALLOWED_HOSTS is set – the app may be reachable from the home network. As a precaution, the wizard does not save from the browser. Run “npm run setup” in the terminal or add SETUP=on to the .env.',
      ),
    };
  }
  return { enabled: true, writable: true, reason: null };
}

// Gibt eine Fehlermeldung zurück oder null.
export function checkRequest(req, { write }) {
  const mode = setupMode();
  if (!mode.enabled) return { status: 404, error: mode.reason };
  const host = req.headers.get('host');
  if (!isLoopbackHost(host)) {
    return { status: 403, error: L('Der Einrichtungsassistent ist nur auf dem Rechner selbst erreichbar (http://127.0.0.1:…).', 'The setup wizard is only available on this computer itself (http://127.0.0.1:…).') };
  }
  if (!write) return null;
  if (!mode.writable) return { status: 403, error: mode.reason };
  if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) return { status: 415, error: L('JSON erwartet', 'JSON expected') };
  const origin = req.headers.get('origin');
  const site = req.headers.get('sec-fetch-site');
  let sameOrigin = false;
  try { sameOrigin = origin != null && new URL(origin).host.toLowerCase() === String(host).toLowerCase(); } catch { /* ungültig */ }
  if (!sameOrigin || (site && site !== 'same-origin')) return { status: 403, error: L('Nur von der eigenen Seite aus erlaubt', 'Only allowed from this app’s own page') };
  return null;
}
