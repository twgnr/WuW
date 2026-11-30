// Alle Daten-Endpunkte in einem Route Handler: reicht öffentliche Quellen mit Zwischenspeicher
// weiter, damit der Browser keine CORS-Probleme hat und die Quellen nicht überlastet werden.
import { join } from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { L, langFrom, resolve } from '@/lib/i18n-core';
import { health, satellites, earthquakes, naturalEvents, geocode } from '@/lib/server/sources';
import { flightsInView, militaryFlights, globalFlights, globalInterval, withAge, budgets, gpsScan, orbits } from '@/lib/server/flights';
import { gpsCells } from '@/lib/server/gpsjam';
import { startShips, shipsIn, shipsEnabled, navalShips } from '@/lib/server/ships';
import { webcams, webcamsNear, webcamImage, fires, radar, launches, aurora } from '@/lib/server/extras';
import { pointWeather, clouds, wind, currents, lightning, gibs } from '@/lib/server/weather';
import { flightRoute, aircraftInfo, metars } from '@/lib/server/aviation';
import { storms, volcanoes, tsunamis } from '@/lib/server/hazards';
import { dwdWarnings, ninaWarnings } from '@/lib/server/warnings';
import { smallBodies, spacecraft, planetEphemeris, smallBodyEphemeris, moons } from '@/lib/server/space';
import { spaceWeather, drap, sdoImage, SDO_CHANNELS } from '@/lib/server/spaceweather';
import { startHistory, historyIndex, historyFrame } from '@/lib/server/history';
import { frontline, frontHistory, frontSeries, conflicts, acledEvents, acledEnabled } from '@/lib/server/conflict';
import { tradePartners, COMMODITY_LIST, pairYear } from '@/lib/server/comtrade';
import { chokepoints, cables, cableInfo, pipelines, powerFlows, sanctions, tradeSeries } from '@/lib/server/infra';
import { airAlerts, frontFires, milSpending, militaryBases } from '@/lib/server/military';
import { countryShapes } from '@/lib/server/countries';
import { dopTile, dopList } from '@/lib/server/dop';
import { economy } from '@/lib/server/economy';
import { fireballs, closeApproaches, nextApproach } from '@/lib/server/neo';
import { trains } from '@/lib/server/trains';
import { conjunctions, reentries } from '@/lib/server/orbital';
import { sigmets } from '@/lib/server/sigmet';
import { radiation, radiationSeries } from '@/lib/server/radiation';
import { gauges, gaugeSeries } from '@/lib/server/gauges';
import { powerPrices, gasStorage } from '@/lib/server/energy';
import { internetOutages } from '@/lib/server/internet';
import { news } from '@/lib/server/news';
import { navWarnings, asamIncidents } from '@/lib/server/maritime';
import { autobahn } from '@/lib/server/autobahn';
import { avalanche, avalancheRegions, avalancheBulletin } from '@/lib/server/avalanche';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DATA_DIR = join(process.cwd(), 'data');
const CACHE_DIR = join(DATA_DIR, 'cache');

type Cached = { data: any; age: number; stale?: boolean };

// Sprache der laufenden Anfrage (Cookie wb-lang, sonst Accept-Language). Daten und Meldungen der
// Server-Module enthalten zweisprachige Marken aus L() – aufgelöst wird erst hier beim Antworten.
const langStore = new AsyncLocalStorage<string>();

function json(status: number, body: unknown, extra: Record<string, string> = {}) {
  const text = resolve(JSON.stringify(body) ?? 'null', langStore.getStore() ?? 'de');
  return new Response(text, { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });
}
const reply = (r: Cached) =>
  json(200, r.data, { 'X-Data-Age': String(Math.round(r.age / 1000)), ...(r.stale ? { 'X-Stale': '1' } : {}) });

// Schutz gegen DNS-Rebinding: nur bekannte Hostnamen annehmen.
function hostAllowed(req: Request) {
  const extra = (process.env.ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (extra.includes('*')) return true;
  const host = (req.headers.get('host') ?? '').toLowerCase().replace(/:\d+$/, '');
  return ['localhost', '127.0.0.1', '[::1]', ...extra].includes(host);
}

const fin = (v: string | null, lo: number, hi: number) => {
  const n = Number(v);
  return v != null && v !== '' && Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};

async function handle(url: URL) {
  const q = url.searchParams;
  switch (url.pathname) {
    case '/api/status':
      return json(200, { health, budgets: budgets(), ships: shipsEnabled() });
    case '/api/flights/view': {
      const [w, s, e, n] = (q.get('bbox') ?? '').split(',').map(Number);
      const lat = fin(q.get('lat'), -90, 90), lon = fin(q.get('lon'), -180, 180), h = fin(q.get('h'), 0, 1e9);
      if (![w, s, e, n].every(Number.isFinite) || lat == null || lon == null || h == null) {
        return json(400, { error: L('bbox, lat, lon, h nötig', 'bbox, lat, lon, h required') });
      }
      return reply(await flightsInView(w, s, e, n, lat, lon, h));
    }
    case '/api/flights/global': {
      // Unveränderter Schnappschuss: nur den Zeitstempel zurückgeben, nicht noch einmal alle Flugzeuge.
      const r: Cached = await globalFlights();
      const same = Number(q.get('since')) === r.data.t;
      return json(200, { t: r.data.t, interval: globalInterval(), rows: same ? null : r.data.rows });
    }
    case '/api/military': {
      const r: Cached = await militaryFlights();
      return reply({ ...r, data: withAge(r.data, r.age) });
    }
    case '/api/military/orbits':
      return json(200, orbits());
    case '/api/gpsjam':
      return json(200, { ...gpsCells(), scan: gpsScan() });
    case '/api/airalerts':
      return reply(await airAlerts(CACHE_DIR));
    case '/api/frontfires':
      return reply(await frontFires(CACHE_DIR));
    case '/api/milspending':
      return reply(await milSpending(CACHE_DIR));
    case '/api/bases':
      return reply(await militaryBases(CACHE_DIR));
    case '/api/dop/list':
      return json(200, dopList());
    case '/api/dop': {
      const t = await dopTile(q.get('s') ?? '', Number(q.get('z')), Number(q.get('x')), Number(q.get('y')));
      // Gute Kacheln eine Woche im Browser behalten, leere nur kurz (der Dienst war vielleicht nur gestört)
      return new Response(new Uint8Array(t.body), {
        headers: { 'Content-Type': t.type, 'Cache-Control': t.ok ? 'public, max-age=604800' : 'public, max-age=300' },
      });
    }
    case '/api/countries':
      return reply(await countryShapes(CACHE_DIR));
    case '/api/ships/naval':
      return json(200, navalShips());
    case '/api/sats':
      return reply(await satellites(CACHE_DIR, q.get('group') ?? 'visual'));
    case '/api/quakes':
      return reply(await earthquakes(q.get('range') === 'week'));
    case '/api/events':
      return reply(await naturalEvents());
    case '/api/webcams':
      return reply(await webcams());
    case '/api/webcams/near': {
      const lat = fin(q.get('lat'), -90, 90), lon = fin(q.get('lon'), -180, 180);
      if (lat == null || lon == null) return json(400, { error: L('lat, lon nötig', 'lat, lon required') });
      return reply(await webcamsNear(lat, lon));
    }
    case '/api/webcams/image': {
      const r: Cached = await webcamImage(q.get('id') ?? '');
      return new Response(new Uint8Array(r.data.body), { headers: { 'Content-Type': r.data.type, 'Cache-Control': 'private, max-age=30' } });
    }
    case '/api/launches':
      return reply(await launches());
    case '/api/aurora':
      return reply(await aurora());
    case '/api/fires':
      return reply(await fires());
    case '/api/radar':
      return reply(await radar());
    case '/api/weather': {
      const lat = fin(q.get('lat'), -90, 90), lon = fin(q.get('lon'), -180, 180);
      if (lat == null || lon == null) return json(400, { error: L('lat, lon nötig', 'lat, lon required') });
      return reply(await pointWeather(lat, lon));
    }
    case '/api/clouds':
      return reply(await clouds());
    case '/api/wind':
      return reply(await wind());
    case '/api/currents':
      return reply(await currents());
    case '/api/lightning':
      return reply(await lightning());
    case '/api/gibs':
      return reply(await gibs());
    case '/api/route': {
      const cs = (q.get('cs') ?? '').trim();
      if (!cs) return json(400, { error: L('cs nötig', 'cs required') });
      return reply(await flightRoute(cs));
    }
    case '/api/aircraft': {
      const hex = (q.get('hex') ?? '').trim();
      if (!hex) return json(400, { error: L('hex nötig', 'hex required') });
      return reply(await aircraftInfo(hex));
    }
    case '/api/airports': {
      const r: Cached = await metars();
      const id = (q.get('id') ?? '').trim().toUpperCase();
      // Mit Kennung: alle Angaben einer Station, sonst die kompakte Liste für die Karte.
      if (id) {
        const st = r.data.find((m: { id: string }) => m.id === id);
        return st ? reply({ ...r, data: st }) : json(404, { error: L('Station unbekannt', 'Unknown station') });
      }
      return reply({ ...r, data: r.data.map((m: { id: string; name: string; iata: string | null; lat: number; lon: number; cat: string | null }) => [m.id, m.name, m.iata, m.lat, m.lon, m.cat]) });
    }
    case '/api/storms':
      return reply(await storms(q.get('past') === '1'));
    case '/api/volcanoes':
      return reply(await volcanoes());
    case '/api/frontline':
      return reply(await frontline(CACHE_DIR, q.get('id')));
    case '/api/frontline/history':
      return reply(await frontHistory());
    case '/api/frontline/series':
      return reply(await frontSeries(CACHE_DIR));
    case '/api/conflicts':
      return reply(await conflicts(CACHE_DIR));
    case '/api/conflicts/acled': {
      if (!acledEnabled()) return json(200, { enabled: false, list: [] });
      const r: Cached & { error?: string } = await acledEvents();
      return reply({ ...r, data: { enabled: true, list: r.data, error: r.error ?? null } });
    }
    case '/api/trade':
      return reply(await tradePartners(q.get('iso'), q.get('cmd') ?? 'TOTAL'));
    case '/api/trade/commodities':
      return json(200, COMMODITY_LIST);
    case '/api/trade/series':
      return json(200, await tradeSeries(q.get('iso'), q.get('partner'), pairYear));
    case '/api/chokepoints':
      return reply(await chokepoints());
    case '/api/cables':
      return reply(await cables(CACHE_DIR));
    case '/api/cables/info':
      return reply(await cableInfo(q.get('id') ?? ''));
    case '/api/pipelines':
      return reply(await pipelines(DATA_DIR));
    case '/api/power':
      return reply(await powerFlows());
    case '/api/sanctions':
      return reply(await sanctions());
    case '/api/economy':
      return reply(await economy(CACHE_DIR));
    case '/api/tsunami':
      return reply(await tsunamis());
    case '/api/warnings/dwd':
      return reply(await dwdWarnings());
    case '/api/warnings/nina':
      return reply(await ninaWarnings());
    case '/api/space/bodies':
      return reply(await smallBodies(CACHE_DIR));
    case '/api/space/craft':
      return reply(await spacecraft(CACHE_DIR));
    case '/api/space/moons':
      return reply(await moons(CACHE_DIR));
    case '/api/space/planets':
      return reply(await planetEphemeris(CACHE_DIR));
    case '/api/space/ephem':
      return reply(await smallBodyEphemeris(q.get('name')));
    case '/api/fireballs':
      return reply(await fireballs());
    case '/api/neo/approaches':
      return reply(await closeApproaches());
    case '/api/neo/approach':
      return reply(await nextApproach(q.get('des')));
    case '/api/trains':
      return reply(await trains());
    case '/api/news':
      return reply(await news(CACHE_DIR));
    case '/api/internet':
      return reply(await internetOutages(CACHE_DIR));
    case '/api/power/prices':
      return reply(await powerPrices(CACHE_DIR));
    case '/api/gas/storage':
      return reply(await gasStorage(CACHE_DIR));
    case '/api/radiation':
      return reply(await radiation());
    case '/api/radiation/series':
      return reply(await radiationSeries(q.get('id') ?? ''));
    case '/api/gauges':
      return reply(await gauges());
    case '/api/gauges/series':
      return reply(await gaugeSeries(q.get('id') ?? ''));
    case '/api/sigmet':
      return reply(await sigmets());
    case '/api/navwarn':
      return reply(await navWarnings());
    case '/api/asam':
      return reply(await asamIncidents(CACHE_DIR));
    case '/api/conjunctions':
      return reply(await conjunctions(CACHE_DIR));
    case '/api/reentries':
      return reply(await reentries(CACHE_DIR));
    case '/api/autobahn':
      return reply(await autobahn());
    case '/api/avalanche':
      return reply(await avalanche());
    case '/api/avalanche/regions':
      return reply(await avalancheRegions(CACHE_DIR));
    case '/api/avalanche/bulletin':
      return reply(await avalancheBulletin(q.get('region')));
    case '/api/spacewx':
      return reply(await spaceWeather());
    case '/api/spacewx/drap':
      return reply(await drap());
    case '/api/sun/channels':
      return json(200, SDO_CHANNELS);
    case '/api/sun/image': {
      const r: Cached = await sdoImage(q.get('ch') ?? 'HMIIC');
      return new Response(new Uint8Array(r.data), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=600' } });
    }
    case '/api/history':
      return json(200, historyIndex());
    case '/api/history/frame': {
      const t = fin(q.get('t'), 0, 1e15);
      if (t == null) return json(400, { error: L('t nötig', 't required') });
      return json(200, historyFrame(t), { 'Cache-Control': 'private, max-age=86400' });
    }
    case '/api/ships': {
      const [w, s, e, n] = (q.get('bbox') ?? '-180,-90,180,90').split(',').map(Number);
      if (![w, s, e, n].every(Number.isFinite)) return json(400, { error: 'bbox=w,s,e,n' });
      return json(200, shipsIn(w, s, e, n));
    }
    case '/api/geocode': {
      const term = (q.get('q') ?? '').trim().slice(0, 200);
      if (!term) return json(400, { error: L('q nötig', 'q required') });
      return reply(await geocode(term));
    }
    default:
      return json(404, { error: L('unbekannter Endpunkt', 'Unknown endpoint') });
  }
}

export async function GET(req: Request) {
  const lang = langFrom(req.headers.get('cookie'), req.headers.get('accept-language'));
  return langStore.run(lang, async () => {
    if (!hostAllowed(req)) return json(421, { error: L('Host nicht erlaubt', 'Host not allowed') });
    startShips(process.env.AISSTREAM_API_KEY); // öffnet die AIS-Verbindung beim ersten Abruf, danach wirkungslos
    startHistory(); // Aufzeichnung für die Zeitreise, ebenso nur beim ersten Abruf
    try {
      return await handle(new URL(req.url));
    } catch (err) {
      const e = err as { status?: number; message?: string };
      return json(e.status ?? 502, { error: e.message ?? L('Quelle nicht erreichbar', 'Source unreachable') });
    }
  });
}
