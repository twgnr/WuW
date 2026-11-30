// Aktuelle Warenströme zwischen Ländern aus der UN-Handelsstatistik (UN Comtrade).
// Ohne Schlüssel über die öffentliche Vorschau (höchstens 500 Zeilen, etwa ein Abruf je Sekunde),
// mit COMTRADE_API_KEY (kostenlos bei comtradedeveloper.un.org) über die reguläre Schnittstelle.
// Gemeldet sind Warenexporte und -importe in US-Dollar; Dienstleistungen fehlen.
import { cached, fetchWithTimeout, mark } from './sources.js';
import { regionEn } from './countries.js';
import { L } from '../i18n-core.js';

const BASE = 'https://comtradeapi.un.org';
const REF = `${BASE}/files/v1/app/reference`;
const keyed = () => Boolean(process.env.COMTRADE_API_KEY);

// Abrufe nacheinander mit Abstand, sonst antwortet die Vorschau mit „Retry-After“.
let queue = Promise.resolve();
function politely(fn) {
  const job = queue.then(fn).finally(() => new Promise((res) => setTimeout(res, keyed() ? 400 : 1300)));
  queue = job.catch(() => {});
  return job;
}

// Länderverzeichnisse: ISO-Code ↔ Comtrade-Nummer
function reference() {
  return cached('comtrade:ref', 7 * 86400_000, async () => {
    const [rep, par] = await Promise.all([
      fetchWithTimeout(`${REF}/Reporters.json`, { timeout: 30000 }),
      fetchWithTimeout(`${REF}/partnerAreas.json`, { timeout: 30000 }),
    ]);
    const reporters = new Map();
    for (const r of rep.results ?? []) if (!r.isGroup && r.reporterCodeIsoAlpha2) reporters.set(r.reporterCodeIsoAlpha2.toLowerCase(), r.reporterCode);
    const partners = new Map();
    for (const p of par.results ?? []) if (!p.isGroup) partners.set(p.PartnerCode, p.PartnerCodeIsoAlpha2?.toLowerCase() ?? (p.PartnerCode === 490 ? 'tw' : null));
    return { reporters, partners };
  });
}

let names = null;
function nameDe(iso, fallback) {
  try {
    names ??= new Intl.DisplayNames(['de'], { type: 'region' });
    if (iso === 'hk') return 'Hongkong';
    const n = names.of(iso.toUpperCase());
    return n && n !== iso.toUpperCase() ? n : fallback;
  } catch { return fallback; }
}

// Mit Schlüssel die reguläre Schnittstelle; lehnt sie ab (Schlüssel ungültig, Dienst gestört),
// geht es über die öffentliche Vorschau weiter.
let keyFailed = 0;
const useKey = () => keyed() && Date.now() - keyFailed > 30 * 60_000;

async function query(reporter, year, cmd = 'TOTAL') {
  const params = `reporterCode=${reporter}&period=${year}&cmdCode=${cmd}&flowCode=X,M&customsCode=C00&motCode=0&partner2Code=0`;
  // Bei „zu viele Anfragen“ (429) oder kurzer Störung (503) kurz warten und erneut versuchen.
  for (let attempt = 0; ; attempt++) {
    const withKey = useKey();
    try {
      return await politely(() => fetchWithTimeout(`${BASE}${withKey ? '/data/v1/get/C/A/HS' : '/public/v1/preview/C/A/HS'}?${params}`, {
        timeout: 60000, headers: withKey ? { 'Ocp-Apim-Subscription-Key': process.env.COMTRADE_API_KEY } : {},
      }));
    } catch (err) {
      if (withKey && /HTTP (401|403|503)/.test(err.message)) {
        keyFailed = Date.now();
        mark('comtrade', false, L(`Schlüssel abgelehnt (${err.message}) – weiter über die öffentliche Vorschau`, `key rejected (${err.message}) – falling back to the public preview`));
        continue;
      }
      // Zeitüberschreitung: einmal neu versuchen (die Schnittstelle ist zeitweise sehr langsam)
      if (/abort/i.test(err.message) && attempt < 1) continue;
      if (!/HTTP (429|503)/.test(err.message) || attempt >= 3) throw err;
      await new Promise((res) => setTimeout(res, 2500 * (attempt + 1)));
    }
  }
}

// Warengruppen (HS-Kapitel bzw. -Positionen), die die Oberfläche anbietet.
// Als Liste, damit die Reihenfolge erhalten bleibt (Zahlen als Objektschlüssel würden sortiert).
export const COMMODITY_LIST = [
  ['TOTAL', L('alle Waren', 'all goods')], ['27', L('Öl, Gas, Kohle, Strom', 'Oil, gas, coal, electricity')], ['2709', L('Rohöl', 'Crude oil')],
  ['2711', L('Erdgas (auch LNG)', 'Natural gas (incl. LNG)')], ['10', L('Getreide', 'Cereals')], ['26', L('Erze', 'Ores')],
  ['72', L('Eisen und Stahl', 'Iron and steel')], ['71', L('Gold, Edelmetalle, Edelsteine', 'Gold, precious metals, gems')],
  ['84', L('Maschinen', 'Machinery')], ['85', L('Elektrotechnik', 'Electrical equipment')], ['8542', L('Mikrochips', 'Microchips')],
  ['87', L('Fahrzeuge', 'Vehicles')], ['88', L('Luft- und Raumfahrzeuge', 'Aircraft and spacecraft')], ['30', L('Arzneimittel', 'Pharmaceuticals')],
  ['93', L('Waffen und Munition', 'Arms and ammunition')],
];
export const COMMODITIES = Object.fromEntries(COMMODITY_LIST);

/** Handelspartner eines Landes (ISO-Code) für das neueste gemeldete Jahr, wahlweise für eine Warengruppe. */
export function tradePartners(iso, cmdCode = 'TOTAL') {
  const cc = String(iso ?? '').toLowerCase();
  if (!/^[a-z]{2}$/.test(cc)) throw Object.assign(new Error(L('iso fehlt', 'iso missing')), { status: 400 });
  const cmd = String(cmdCode ?? 'TOTAL').toUpperCase();
  if (!COMMODITIES[cmd]) throw Object.assign(new Error(L('unbekannte Warengruppe', 'unknown commodity group')), { status: 400 });
  return cached(`comtrade:${cc}:${cmd}`, 7 * 86400_000, async () => {
    try {
      const { reporters, partners } = (await reference()).data;
      const reporter = reporters.get(cc);
      if (!reporter) return { iso: cc, cmd, year: null, reason: L('meldet nicht an UN Comtrade', 'does not report to UN Comtrade') };
      const thisYear = new Date().getUTCFullYear();
      for (const year of [thisYear - 1, thisYear - 2, thisYear - 3, thisYear - 4]) {
        const j = await query(reporter, year, cmd);
        const rows = j?.data ?? [];
        if (!rows.length) continue;
        const out = { iso: cc, cmd, cmdName: COMMODITIES[cmd], year, source: 'UN Comtrade', exports: null, imports: null, expPartners: [], impPartners: [] };
        for (const r of rows) {
          if (r.partnerCode === 0) { out[r.flowCode === 'X' ? 'exports' : 'imports'] = r.primaryValue; continue; }
          const p = partners.get(r.partnerCode);
          if (!p) continue; // Sammelposten wie „Bunker“ oder „Freizonen“
          (r.flowCode === 'X' ? out.expPartners : out.impPartners).push({ iso: p, value: r.primaryValue });
        }
        for (const [list, total] of [[out.expPartners, out.exports], [out.impPartners, out.imports]]) {
          list.sort((a, b) => b.value - a.value);
          list.splice(12);
          for (const p of list) {
            p.name = L(nameDe(p.iso, p.iso.toUpperCase()), regionEn(p.iso, p.iso.toUpperCase()));
            p.pct = total ? Math.round((p.value / total) * 1000) / 10 : null;
            p.value = Math.round(p.value);
          }
        }
        out.exports = out.exports != null ? Math.round(out.exports) : null;
        out.imports = out.imports != null ? Math.round(out.imports) : null;
        mark('comtrade', true, `${cc.toUpperCase()} ${year}${useKey() ? '' : L(' (öffentliche Vorschau)', ' (public preview)')}`);
        return out;
      }
      return { iso: cc, cmd, year: null, reason: L('keine Meldung in den letzten vier Jahren', 'no report in the last four years') };
    } catch (err) {
      mark('comtrade', false, err.message);
      throw err;
    }
  });
}

/** Warenhandel zwischen zwei Ländern in einem Jahr: { x: Exporte, m: Importe } oder null (keine Meldung). */
export async function pairYear(iso, partnerIso, year) {
  const { reporters, partners } = (await reference()).data;
  const reporter = reporters.get(iso);
  if (!reporter) throw Object.assign(new Error(L('meldet nicht an UN Comtrade', 'does not report to UN Comtrade')), { code: 'NOT_REPORTING' });
  // Manche Länder haben mehrere Nummern (etwa die USA vor 1981) – die heutige ist die des Meldelands.
  let partner = reporters.get(partnerIso) ?? null;
  if (partner == null) for (const [code, p] of partners) if (p === partnerIso) { partner = code; break; }
  if (partner == null) throw new Error(L('Partner unbekannt', 'unknown partner'));
  return cached(`comtrade:pair:${reporter}:${partner}:${year}`, 30 * 86400_000, async () => {
    const params = `reporterCode=${reporter}&partnerCode=${partner}&period=${year}&cmdCode=TOTAL&flowCode=X,M&customsCode=C00&motCode=0&partner2Code=0`;
    for (let attempt = 0; ; attempt++) {
      const withKey = useKey();
      try {
        const j = await politely(() => fetchWithTimeout(`${BASE}${withKey ? '/data/v1/get/C/A/HS' : '/public/v1/preview/C/A/HS'}?${params}`, {
          timeout: 60000, headers: withKey ? { 'Ocp-Apim-Subscription-Key': process.env.COMTRADE_API_KEY } : {},
        }));
        const rows = j?.data ?? [];
        if (!rows.length) return null;
        const out = { x: null, m: null };
        for (const r of rows) out[r.flowCode === 'X' ? 'x' : 'm'] = Math.round(r.primaryValue);
        return out;
      } catch (err) {
        if (withKey && /HTTP (401|403|503)/.test(err.message)) { keyFailed = Date.now(); continue; }
        if (/abort/i.test(err.message) && attempt < 1) continue;
        if (!/HTTP (429|503)/.test(err.message) || attempt >= 3) throw err;
        await new Promise((res) => setTimeout(res, 2500 * (attempt + 1)));
      }
    }
  }).then((r) => r.data);
}
