// Prüft Zugangsdaten mit einem kleinen echten Abruf beim jeweiligen Dienst.
// Ergebnis: { ok: true | false | null, msg } – null heißt „angenommen, aber mit Einschränkung“.
import { L } from '../i18n-core.js';

const UA = 'WhatsUpWorld/0.1 (lokale Lagebild-App)';
const TIMEOUT = 15000;

async function call(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: { 'User-Agent': UA, Accept: 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(init.timeout ?? TIMEOUT),
  });
  let body = null;
  const text = await res.text().catch(() => '');
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, ok: res.ok, body, headers: res.headers };
}

// Fehlermeldung des Dienstes kurz wiedergeben, falls er eine schickt.
const reason = (body) => {
  const m = typeof body === 'object' && body
    ? body.error?.message ?? body.error_description ?? body.message ?? body.msg ?? (typeof body.error === 'string' ? body.error : null)
    : null;
  return m ? ` – ${String(m).slice(0, 220)}` : '';
};
const day = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
const need = (...vals) => vals.every((v) => typeof v === 'string' && v.trim() !== '');

const CHECKS = {
  async cesium(env) {
    // Asset 1 ist das Geländemodell „Cesium World Terrain“ – genau das nutzt WUW.
    const r = await call(`https://api.cesium.com/v1/assets/1/endpoint?access_token=${encodeURIComponent(env.CESIUM_ION_TOKEN)}`);
    if (r.ok) return { ok: true, msg: L('Token gültig, Geländemodell freigegeben.', 'Token valid, terrain model enabled.') };
    if (r.status === 401) return { ok: false, msg: L(`Token ungültig oder widerrufen${reason(r.body)}`, `Token invalid or revoked${reason(r.body)}`) };
    return { ok: false, msg: L(`Cesium antwortet mit HTTP ${r.status}${reason(r.body)} – fehlt dem Token das Recht „assets:read“?`, `Cesium responds with HTTP ${r.status}${reason(r.body)} – is the token missing the “assets:read” scope?`) };
  },

  async google(env, { origin }) {
    // Ein auf die Website beschränkter Schlüssel braucht den Referer der App.
    const r = await call(`https://tile.googleapis.com/v1/3dtiles/root.json?key=${encodeURIComponent(env.GOOGLE_MAPS_API_KEY)}`, {
      headers: { Referer: `${origin}/` },
    });
    if (r.ok) return { ok: true, msg: L('Schlüssel gültig, Map Tiles API erreichbar.', 'Key valid, Map Tiles API reachable.') };
    return { ok: false, msg: L(`Google antwortet mit HTTP ${r.status}${reason(r.body)}`, `Google responds with HTTP ${r.status}${reason(r.body)}`) };
  },

  async opensky(env) {
    const r = await call('https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env.OPENSKY_CLIENT_ID, client_secret: env.OPENSKY_CLIENT_SECRET }),
    });
    if (r.ok && r.body?.access_token) return { ok: true, msg: L('Anmeldung erfolgreich – weltweite Flüge alle 2 Minuten.', 'Sign-in successful – worldwide flights every 2 minutes.') };
    if (r.status === 400 || r.status === 401) return { ok: false, msg: L(`Client-ID oder Secret falsch${reason(r.body)}`, `Wrong client ID or secret${reason(r.body)}`) };
    return { ok: false, msg: L(`OpenSky antwortet mit HTTP ${r.status}${reason(r.body)}`, `OpenSky responds with HTTP ${r.status}${reason(r.body)}`) };
  },

  aisstream(env) {
    // Kurz verbinden: Bei falschem Schlüssel schickt AISStream einen Fehler und trennt,
    // sonst kommen nach wenigen Sekunden Positionsmeldungen.
    if (typeof WebSocket !== 'function') return { ok: null, msg: L('Node ohne WebSocket – Prüfung nicht möglich (Node 22 nötig).', 'Node without WebSocket – check not possible (Node 22 required).') };
    // Der Verbindungsaufbau dauert bei AISStream oft 20 s und mehr – erst danach zählt die Wartezeit.
    return new Promise((resolve) => {
      const ws = new WebSocket('wss://stream.aisstream.io/v0/stream');
      let done = false, opened = false;
      const finish = (res) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { ws.close(); } catch { /* schon zu */ }
        resolve(res);
      };
      let timer = setTimeout(() => finish({ ok: false, msg: L('Zeitüberschreitung beim Verbinden mit stream.aisstream.io (45 s).', 'Timed out connecting to stream.aisstream.io (45 s).') }), 45000);
      ws.addEventListener('open', () => {
        opened = true;
        clearTimeout(timer);
        timer = setTimeout(() => finish({ ok: null, msg: L('Verbunden, aber in 15 s keine Meldung – der Schlüssel ist vermutlich gültig.', 'Connected, but no message within 15 s – the key is probably valid.') }), 15000);
        ws.send(JSON.stringify({
          APIKey: env.AISSTREAM_API_KEY,
          BoundingBoxes: [[[-90, -180], [90, 180]]],
          FilterMessageTypes: ['PositionReport'],
        }));
      });
      ws.addEventListener('message', async (ev) => {
        let msg = null;
        try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : await new Response(ev.data).text()); } catch { /* egal */ }
        if (msg?.error) finish({ ok: false, msg: `AISStream: ${String(msg.error).slice(0, 200)}` });
        else finish({ ok: true, msg: L('Schlüssel gültig, Schiffsmeldungen kommen an.', 'Key valid, ship reports are arriving.') });
      });
      // Nach dem Anmelden trennt AISStream bei falschem Schlüssel sofort (ohne Fehlermeldung).
      const dropped = () => finish(opened
        ? { ok: false, msg: L('AISStream hat die Verbindung nach der Anmeldung getrennt – Schlüssel ungültig oder schon drei Verbindungen offen.', 'AISStream closed the connection after sign-in – key invalid or three connections already open.') }
        : { ok: false, msg: L('Keine Verbindung zu stream.aisstream.io.', 'No connection to stream.aisstream.io.') });
      ws.addEventListener('close', dropped);
      ws.addEventListener('error', dropped);
    });
  },

  async windy(env) {
    const r = await call('https://api.windy.com/webcams/api/v3/webcams?limit=1', { headers: { 'x-windy-api-key': env.WINDY_API_KEY } });
    if (r.ok) return { ok: true, msg: L('Schlüssel gültig.', 'Key valid.') };
    if (r.status === 401 || r.status === 403) return { ok: false, msg: L(`Schlüssel abgelehnt${reason(r.body)}`, `Key rejected${reason(r.body)}`) };
    return { ok: false, msg: L(`Windy antwortet mit HTTP ${r.status}${reason(r.body)}`, `Windy responds with HTTP ${r.status}${reason(r.body)}`) };
  },

  async trafikverket(env) {
    const key = env.TRAFIKVERKET_API_KEY.replace(/[^\w-]/g, '');
    const r = await call('https://api.trafikinfo.trafikverket.se/v2/data.json', {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml' },
      body: `<REQUEST><LOGIN authenticationkey="${key}"/><QUERY objecttype="Camera" schemaversion="1" limit="1"></QUERY></REQUEST>`,
    });
    const result = r.body?.RESPONSE?.RESULT?.[0];
    if (r.ok && result && !result.ERROR) return { ok: true, msg: L('Schlüssel gültig.', 'Key valid.') };
    const err = result?.ERROR?.MESSAGE ?? r.body?.RESPONSE?.RESULT?.[0]?.ERROR?.SOURCE;
    return { ok: false, msg: `Trafikverket: ${err ?? `HTTP ${r.status}`}` };
  },

  async acled(env) {
    const t = await call('https://acleddata.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: env.ACLED_EMAIL, password: env.ACLED_PASSWORD, grant_type: 'password', client_id: 'acled', scope: 'authenticated' }),
      timeout: 20000,
    });
    if (!t.ok || !t.body?.access_token) return { ok: false, msg: L(`Anmeldung fehlgeschlagen (HTTP ${t.status})${reason(t.body)}`, `Sign-in failed (HTTP ${t.status})${reason(t.body)}`) };
    // Anmeldung klappt – reicht die Zugangsstufe für aktuelle Daten?
    const q = new URLSearchParams({ _format: 'json', limit: '1', event_date: `${day(Date.now() - 21 * 86400_000)}|${day()}`, event_date_where: 'BETWEEN', fields: 'event_id_cnty' });
    const r = await call(`https://acleddata.com/api/acled/read?${q}`, { headers: { Authorization: `Bearer ${t.body.access_token}` }, timeout: 30000 });
    if (r.ok) return { ok: true, msg: L('Anmeldung erfolgreich, aktuelle Ereignisse abrufbar.', 'Sign-in successful, current events available.') };
    if (r.status === 403) return { ok: null, msg: L('Anmeldung klappt, aber die Zugangsstufe erlaubt keine aktuellen Daten (HTTP 403). Bei ACLED höheren Zugang beantragen.', 'Sign-in works, but the access level does not allow current data (HTTP 403). Request a higher access level from ACLED.') };
    return { ok: null, msg: L(`Anmeldung klappt, der Datenabruf meldet HTTP ${r.status}${reason(r.body)}`, `Sign-in works, the data request returns HTTP ${r.status}${reason(r.body)}`) };
  },

  async comtrade(env) {
    const q = new URLSearchParams({ reporterCode: '276', period: String(new Date().getUTCFullYear() - 3), partnerCode: '0', cmdCode: 'TOTAL', flowCode: 'X' });
    const r = await call(`https://comtradeapi.un.org/data/v1/get/C/A/HS?${q}`, { headers: { 'Ocp-Apim-Subscription-Key': env.COMTRADE_API_KEY }, timeout: 30000 });
    if (r.ok) return { ok: true, msg: L('Schlüssel gültig.', 'Key valid.') };
    if (r.status === 401 || r.status === 403) return { ok: false, msg: L(`Schlüssel abgelehnt (HTTP ${r.status})${reason(r.body)} – ist das kostenlose Produkt abonniert?`, `Key rejected (HTTP ${r.status})${reason(r.body)} – are you subscribed to the free product?`) };
    if (r.status === 429) return { ok: null, msg: L('Schlüssel angenommen, aber das Tageslimit ist erreicht.', 'Key accepted, but the daily limit has been reached.') };
    return { ok: false, msg: L(`UN Comtrade antwortet mit HTTP ${r.status}${reason(r.body)}`, `UN Comtrade responds with HTTP ${r.status}${reason(r.body)}`) };
  },

  async nasa(env) {
    const r = await call(`https://api.nasa.gov/DONKI/CME?startDate=${day(Date.now() - 86400_000)}&endDate=${day()}&api_key=${encodeURIComponent(env.NASA_API_KEY)}`, { timeout: 40000 });
    const left = r.headers.get('x-ratelimit-remaining');
    if (r.ok) return { ok: true, msg: L(`Schlüssel gültig${left ? ` (${left} Abrufe übrig in dieser Stunde)` : ''}.`, `Key valid${left ? ` (${left} requests left this hour)` : ''}.`) };
    if (r.status === 403) return { ok: false, msg: L(`Schlüssel ungültig${reason(r.body)}`, `Key invalid${reason(r.body)}`) };
    if (r.status === 429) return { ok: null, msg: L('Schlüssel angenommen, aber das Stundenlimit ist erreicht.', 'Key accepted, but the hourly limit has been reached.') };
    return { ok: false, msg: L(`NASA antwortet mit HTTP ${r.status}${reason(r.body)}`, `NASA responds with HTTP ${r.status}${reason(r.body)}`) };
  },

  async cloudflare(env) {
    const r = await call('https://api.cloudflare.com/client/v4/radar/annotations/outages?limit=1&dateRange=7d&format=JSON', {
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN.trim()}` },
    });
    const m = r.body?.errors?.[0]?.message;
    if (r.ok && r.body?.success) return { ok: true, msg: L('Token gültig, Radar-Daten abrufbar.', 'Token valid, Radar data available.') };
    // Falscher Token: HTTP 400 mit Code 9106; Token ohne Radar-Recht: HTTP 403
    if (r.status === 400 || r.status === 401) return { ok: false, msg: L(`Token ungültig${m ? ` – ${m}` : ''}`, `Token invalid${m ? ` – ${m}` : ''}`) };
    if (r.status === 403) return { ok: false, msg: L(`Token abgelehnt – fehlt die Berechtigung „Konto → Radar → Lesen“?${m ? ` (${m})` : ''}`, `Token rejected – is the permission “Account → Radar → Read” missing?${m ? ` (${m})` : ''}`) };
    return { ok: false, msg: L(`Cloudflare antwortet mit HTTP ${r.status}${m ? ` – ${m}` : ''}`, `Cloudflare responds with HTTP ${r.status}${m ? ` – ${m}` : ''}`) };
  },

  async gie(env) {
    const r = await call('https://agsi.gie.eu/api?type=eu&size=1', { headers: { 'x-key': env.GIE_API_KEY.trim() }, timeout: 30000 });
    // AGSI meldet einen falschen Schlüssel mit HTTP 200 und „error“ im Text
    if (r.ok && r.body?.error) return { ok: false, msg: `${L('Schlüssel abgelehnt', 'Key rejected')} – ${String(r.body.message ?? r.body.error).slice(0, 200)}` };
    if (r.ok && r.body?.data?.length) return { ok: true, msg: L(`Schlüssel angenommen, letzter Gastag ${r.body.gas_day ?? r.body.data[0].gasDayStart}.`, `Key accepted, latest gas day ${r.body.gas_day ?? r.body.data[0].gasDayStart}.`) };
    if (r.status === 429) return { ok: null, msg: L('AGSI drosselt gerade (60 Abrufe pro Minute) – in einer Minute erneut prüfen.', 'AGSI is throttling (60 requests per minute) – check again in a minute.') };
    return { ok: false, msg: L(`AGSI antwortet mit HTTP ${r.status}${reason(r.body)}`, `AGSI responds with HTTP ${r.status}${reason(r.body)}`) };
  },

  async spacetrack(env) {
    // Eine einzelne Anmeldung. Fehlschlag: {"Login": "Failed"} mit HTTP 401 (früher 200);
    // Erfolg: HTTP 200 mit leerer Antwort und Sitzungs-Cookie.
    const r = await call('https://www.space-track.org/ajaxauth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ identity: env.SPACETRACK_USER, password: env.SPACETRACK_PASSWORD }),
      timeout: 20000,
    });
    const login = typeof r.body === 'object' && r.body ? r.body.Login : null;
    if (r.ok && !login) return { ok: true, msg: L('Anmeldung erfolgreich – Wiedereintrittsmeldungen (TIP) abrufbar.', 'Sign-in successful – reentry messages (TIP) available.') };
    if (login || r.status === 401) return { ok: false, msg: `${L('Anmeldung fehlgeschlagen', 'Sign-in failed')} – ${login === 'Failed' ? L('Benutzername oder Passwort falsch', 'wrong username or password') : login ?? 'HTTP 401'}` };
    return { ok: false, msg: L(`Space-Track antwortet mit HTTP ${r.status}${reason(r.body)}`, `Space-Track responds with HTTP ${r.status}${reason(r.body)}`) };
  },
};

// Welche Felder eine Prüfung braucht.
const NEEDS = {
  cesium: ['CESIUM_ION_TOKEN'], google: ['GOOGLE_MAPS_API_KEY'], opensky: ['OPENSKY_CLIENT_ID', 'OPENSKY_CLIENT_SECRET'],
  aisstream: ['AISSTREAM_API_KEY'], windy: ['WINDY_API_KEY'], trafikverket: ['TRAFIKVERKET_API_KEY'],
  acled: ['ACLED_EMAIL', 'ACLED_PASSWORD'], comtrade: ['COMTRADE_API_KEY'], nasa: ['NASA_API_KEY'],
  spacetrack: ['SPACETRACK_USER', 'SPACETRACK_PASSWORD'], gie: ['GIE_API_KEY'],
  cloudflare: ['CLOUDFLARE_API_TOKEN'],
};

export async function checkStep(id, env, ctx = { origin: 'http://127.0.0.1:4848' }) {
  const fn = CHECKS[id];
  if (!fn) return { ok: null, msg: L('Für diesen Schritt gibt es keine Prüfung.', 'There is no check for this step.') };
  if (!need(...NEEDS[id].map((k) => env[k]))) return { ok: false, msg: L('Bitte zuerst alle Felder dieses Schritts ausfüllen.', 'Please fill in all fields of this step first.') };
  try {
    return await fn(env, ctx);
  } catch (err) {
    const e = /** @type {Error} */ (err);
    if (e.name === 'TimeoutError' || e.name === 'AbortError') return { ok: false, msg: L('Zeitüberschreitung – der Dienst antwortet nicht.', 'Timed out – the service is not responding.') };
    return { ok: false, msg: L(`Dienst nicht erreichbar (${e.message})`, `Service unreachable (${e.message})`) };
  }
}
