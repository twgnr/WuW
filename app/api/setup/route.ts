// Einrichtungsassistent: zeigt, welche Zugänge gesetzt sind, prüft neue und schreibt sie in die .env.
// Geheime Werte verlassen den Server nie – der Browser sieht nur „gesetzt“ und die letzten Zeichen.
// Liegt neben dem Sammel-Handler api/[...path]; feste Pfade haben in Next Vorrang.
import { FIELD, FIELDS, STEPS, TESTABLE, hint } from '@/lib/setup/catalog';
import { readEnv, writeEnv, invalid } from '@/lib/setup/envfile';
import { checkStep } from '@/lib/setup/checks';
import { checkRequest, setupMode } from '@/lib/setup/guard';
import { shared } from '@/lib/server/sources';
import { restartShips } from '@/lib/server/ships';
import { L, langFrom, resolve } from '@/lib/i18n-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROOT = process.cwd();

// Texte aus L() (Katalog, Prüfungen, Fehlermeldungen) in der Sprache der Anfrage ausliefern
function json(req: Request, status: number, body: unknown) {
  const lang = langFrom(req.headers.get('cookie'), req.headers.get('accept-language'));
  return new Response(resolve(JSON.stringify(body), lang), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

type FieldState = { set: boolean; value?: string; hint?: string; src: 'file' | 'env' | 'override' | null };

function status() {
  const { exists, values } = readEnv(ROOT) as { exists: boolean; values: Record<string, string> };
  const fields: Record<string, FieldState> = {};
  for (const f of FIELDS) {
    const inFile = values[f.key] ?? '';
    const live = process.env[f.key] ?? '';
    const v = live || inFile;
    // file: steht so in der .env · env: kommt von außen (Umgebung, .env.local) · override: .env wird überstimmt
    const src = !v ? null : !inFile ? 'env' : live && live !== inFile ? 'override' : 'file';
    fields[f.key] = { set: v !== '', src, ...(v ? (f.type === 'secret' ? { hint: hint(v) } : { value: v }) : {}) };
  }
  const mode = setupMode();
  return { envExists: exists, writable: mode.writable, reason: mode.reason, fields };
}

// Zwischengespeicherte Anmeldungen und Ergebnisse verwerfen, damit neue Schlüssel sofort greifen.
function forget(keys: string[]) {
  const s = shared as Record<string, any>;
  const has = (...k: string[]) => k.some((x) => keys.includes(x));
  if (has('OPENSKY_CLIENT_ID', 'OPENSKY_CLIENT_SECRET') && s.openskyToken) Object.assign(s.openskyToken, { value: null, exp: 0 });
  if (has('ACLED_EMAIL', 'ACLED_PASSWORD') && s.acledToken) Object.assign(s.acledToken, { access: null, refresh: null, exp: 0, refreshExp: 0 });
  if (has('SPACETRACK_USER', 'SPACETRACK_PASSWORD') && s.spacetrackAuth) {
    Object.assign(s.spacetrackAuth, { cookie: null, exp: 0, failT: 0, error: null, sig: null, blockedUntil: 0 });
  }
  for (const k of [...s.cache.keys()] as string[]) {
    if ((has('TRAFIKVERKET_API_KEY') && k === 'webcams') || (has('WINDY_API_KEY') && k.startsWith('windy:'))
      || (has('ACLED_EMAIL', 'ACLED_PASSWORD') && k === 'acled')
      || (has('SPACETRACK_USER', 'SPACETRACK_PASSWORD') && k.startsWith('reentries:'))
      || (has('GIE_API_KEY') && k === 'gasstorage')
      || (has('CLOUDFLARE_API_TOKEN') && (k === 'internet' || k === 'internet:cf'))) s.cache.delete(k);
  }
  if (has('AISSTREAM_API_KEY')) restartShips(process.env.AISSTREAM_API_KEY);
}

export async function GET(req: Request) {
  const bad = checkRequest(req, { write: false });
  if (bad) return json(req, bad.status, { error: bad.error });
  return json(req, 200, status());
}

export async function POST(req: Request) {
  const bad = checkRequest(req, { write: true });
  if (bad) return json(req, bad.status, { error: bad.error });
  let body: { action?: string; step?: string; values?: Record<string, unknown> };
  try { body = await req.json(); } catch { return json(req, 400, { error: L('Ungültiges JSON', 'Invalid JSON') }); }
  const values = body.values && typeof body.values === 'object' ? body.values : {};

  // Nur bekannte Namen, nur Text
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    if (!FIELD[k]) return json(req, 400, { error: L(`Unbekannter Eintrag: ${k}`, `Unknown entry: ${k}`) });
    if (typeof v !== 'string') return json(req, 400, { error: L(`${k}: Text erwartet`, `${k}: text expected`) });
    const f = FIELD[k] as { label: string; type: string; options?: [string, string][] };
    const val = f.type === 'secret' && /PASSWORD$/.test(k) ? v : v.trim(); // Passwörter nicht beschneiden
    const err = invalid(val);
    if (err) return json(req, 400, { error: `${f.label}: ${err}` });
    if (f.type === 'select' && !f.options?.some(([o]) => o === val)) return json(req, 400, { error: `${f.label}: ${L('unbekannte Auswahl', 'unknown option')}` });
    clean[k] = val;
  }

  if (body.action === 'test') {
    const step = STEPS.find((s) => s.id === body.step);
    if (!step || !TESTABLE.has(step.id)) return json(req, 400, { error: L('Unbekannter Schritt', 'Unknown step') });
    // Leere Felder: den schon gespeicherten Wert nehmen (der Browser kennt ihn nicht)
    const env: Record<string, string> = {};
    for (const f of step.fields) env[f.key] = clean[f.key] || process.env[f.key] || '';
    const host = req.headers.get('host') ?? '127.0.0.1:4848';
    return json(req, 200, await checkStep(step.id, env, { origin: `http://${host}` }));
  }

  if (body.action === 'save') {
    let result;
    try {
      result = writeEnv(ROOT, clean);
    } catch (err) {
      const e = err as { status?: number; message?: string };
      return json(req, e.status ?? 500, { error: L(`Konnte die .env nicht schreiben: ${e.message}`, `Could not write the .env: ${e.message}`) });
    }
    // Sofort wirksam machen; der Entwicklungsserver liest die .env danach ohnehin neu ein.
    for (const [k, v] of Object.entries(clean)) process.env[k] = v;
    forget(Object.keys(clean));
    return json(req, 200, { ...result, keys: Object.keys(clean), status: status() });
  }

  return json(req, 400, { error: L('action: test oder save', 'action: test or save') });
}
