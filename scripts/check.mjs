// "npm run check": prüft, welche Datenquellen von diesem Rechner aus erreichbar sind.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(join(ROOT, '.env')); } catch { /* keine .env */ }

const UA = 'WhatsUpWorld/0.1 (lokale Lagebild-App)';
const probes = [
  ['Flüge (adsb.lol)', 'https://api.adsb.lol/v2/lat/50/lon/8.5/dist/25'],
  ['Militärflüge (adsb.lol)', 'https://api.adsb.lol/v2/mil'],
  ['Flüge Rückfall (OpenSky)', 'https://opensky-network.org/api/states/all?lamin=49.5&lomin=8&lamax=50.5&lomax=9'],
  ['Satelliten (CelesTrak)', 'https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=csv'],
  ['Erdbeben (USGS)', 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_hour.geojson'],
  ['Naturereignisse (NASA EONET)', 'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=1'],
  ['Ortssuche (Nominatim)', 'https://nominatim.openstreetmap.org/search?q=Berlin&format=json&limit=1'],
  ['Satellitenbild (Esri)', 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/1/0/0'],
  ['Dunkle Karte (CARTO)', 'https://a.basemaps.cartocdn.com/dark_all/1/0/0.png'],
  ['Flugroute (adsbdb)', 'https://api.adsbdb.com/v0/callsign/DLH400'],
  ['Flughafenwetter (aviationweather)', 'https://aviationweather.gov/data/cache/metars.cache.csv.gz'],
  ['Tropenstürme (GDACS)', 'https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC'],
  ['Vulkane (Smithsonian GVP)', 'https://volcano.si.edu/news/WeeklyVolcanoRSS.xml'],
  ['Tsunami (NOAA)', 'https://www.tsunami.gov/events/xml/PHEBAtom.xml'],
  ['Wetterwarnungen (DWD)', 'https://maps.dwd.de/geoserver/dwd/ows?service=WFS&version=2.0.0&request=GetFeature&typeName=dwd:Warnungen_Kueste&outputFormat=application/json'],
  ['Bevölkerungsschutz (NINA)', 'https://warnung.bund.de/api31/mowas/mapData.json'],
  ['Asteroiden, Kometen (JPL SBDB)', 'https://ssd-api.jpl.nasa.gov/sbdb_query.api?fields=full_name&limit=1'],
  ['Weltraumwetter (NOAA SWPC)', 'https://services.swpc.noaa.gov/products/noaa-scales.json'],
  ['Sonnenstürme (NASA DONKI)', `https://api.nasa.gov/DONKI/CMEAnalysis?startDate=${new Date(Date.now() - 86400_000).toISOString().slice(0, 10)}&api_key=${process.env.NASA_API_KEY || 'DEMO_KEY'}`],
  ['Sonnenbilder (NASA SDO)', 'https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_HMIIC.jpg'],
  ['Raumsonden (JPL Horizons)', "https://ssd.jpl.nasa.gov/api/horizons.api?format=json&COMMAND='-31'&OBJ_DATA=YES&MAKE_EPHEM=NO"],
  ['Luftqualität (Open-Meteo)', 'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=50&longitude=8&current=european_aqi'],
  ['Meeresströmung (CoastWatch)', 'https://coastwatch.noaa.gov/erddap/griddap/noaacwBLENDEDNRTcurrentsDaily.das'],
  ['Blitze (EUMETSAT MTG)', 'https://view.eumetsat.int/geoserver/mtg_fd/li_afa/ows?service=WMS&version=1.3.0&request=GetCapabilities'],
  ['Wirtschaft (CIA World Factbook, Abzug)', 'https://raw.githubusercontent.com/factbook/factbook.json/master/europe/gm.json'],
  ['Handelsdaten (UN Comtrade)', 'https://comtradeapi.un.org/files/v1/app/reference/Reporters.json'],
  ['Frontverlauf (DeepStateMap)', 'https://deepstatemap.live/api/history/last'],
  ['Kampfmeldungen (GDELT)', 'https://data.gdeltproject.org/gdeltv2/lastupdate.txt'],
  ['Luftalarm Ukraine (ubilling)', 'https://ubilling.net.ua/aerialalerts/'],
  ['Oblastgrenzen (geoBoundaries)', 'https://www.geoboundaries.org/api/current/gbOpen/UKR/ADM1/'],
  ['Brände an der Front (NASA FIRMS, VIIRS)', 'https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Europe_24h.csv'],
  ['Militärausgaben (Weltbank)', 'https://api.worldbank.org/v2/country/de/indicator/MS.MIL.XPND.GD.ZS?format=json&per_page=1'],
  ['Militärstützpunkte (Wikidata)', 'https://query.wikidata.org/sparql?format=json&query=ASK%20%7B%7D'],
  ['Ländergrenzen (Natural Earth)', 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson'],
  ['Meerengen (IMF PortWatch)', 'https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services/PortWatch_chokepoints_database/FeatureServer/0?f=json'],
  ['Unterseekabel (TeleGeography)', 'https://www.submarinecablemap.com/api/v3/cable/cable-geo.json'],
  ['Stromflüsse (energy-charts.info)', 'https://api.energy-charts.info/cbpf?country=at'],
  ['Sanktionen (OpenSanctions)', 'https://data.opensanctions.org/datasets/latest/sanctions/index.json'],
  ['Webcams Island (Vegagerðin)', 'https://gagnaveita.vegagerdin.is/api/vefmyndavelar2014_1'],
  ['Webcams Alpen (foto-webcam.eu)', 'https://www.foto-webcam.eu/webcam/include/metadata.php'],
  ['NASA-Karten (GIBS)', 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/0/0/0.png'],
  ['Erdbeben (EMSC)', 'https://www.seismicportal.eu/fdsnws/event/1/query?format=json&limit=1'],
  ['Seegang (Open-Meteo Marine)', 'https://marine-api.open-meteo.com/v1/marine?latitude=54&longitude=7&current=wave_height'],
  ['Züge Finnland (Digitraffic)', 'https://rata.digitraffic.fi/api/v1/train-locations/latest/'],
  ['Schiffe Ostsee (Digitraffic)', 'https://meri.digitraffic.fi/api/ais/v1/locations'],
  ['Feuerkugeln (NASA/JPL CNEOS)', 'https://ssd-api.jpl.nasa.gov/fireball.api?limit=1'],
  ['Nahe Vorbeiflüge (NASA/JPL CAD)', 'https://ssd-api.jpl.nasa.gov/cad.api?dist-max=0.01&date-min=2026-01-01&date-max=2026-02-01'],
  ['Autobahn (Autobahn GmbH)', 'https://verkehr.autobahn.de/o/autobahn/A1/services/warning'],
  ['Lawinenwarnungen (EAWS)', 'https://static.avalanche.report/eaws_bulletins/'],
  ['Lawinen-Regionen (EAWS Regions)', 'https://regions.avalanches.org/micro-regions_names/de.json'],
  ['Annäherungen (CelesTrak SOCRATES)', 'https://celestrak.org/SOCRATES/jsonDir.php'],
  ['Wiedereintritte (CelesTrak)', 'https://celestrak.org/NORAD/elements/table-last.php?SPECIAL=impending'],
  ['SIGMETs (aviationweather)', 'https://aviationweather.gov/api/data/sigmet?format=json'],
  ['Seewarnungen (NGA MSI)', 'https://msi.nga.mil/api/publications/broadcast-warn?output=json&status=active'],
  ['Seewarnungen Tagesübersicht (NGA)', 'https://msi.nga.mil/apology_objects/DailyMemPAC.txt'],
  ['Radioaktivität (BfS ODL)', 'https://www.imis.bfs.de/ogc/opendata/ows?service=WFS&version=1.1.0&request=GetFeature&typeName=opendata:odlinfo_odl_1h_latest&outputFormat=application/json&maxFeatures=1'],
  ['Pegel (PEGELONLINE)', 'https://www.pegelonline.wsv.de/webservices/rest-api/v2/stations.json?limit=1'],
  ['Strompreise (energy-charts.info)', 'https://api.energy-charts.info/v2/price_current?bzn=DE-LU'],
  ['Gasspeicher (GIE AGSI+, Firmenliste)', 'https://agsi.gie.eu/api/about?show=listing'],
  ['Internet-Ausfälle (IODA)', 'https://api.ioda.inetintel.cc.gatech.edu/v2/datasources'],
  ['Nachrichten (tagesschau-API)', 'https://www.tagesschau.de/api2u/news?ressort=ausland'],
  ['Nachrichten (DW)', 'https://rss.dw.com/xml/rss-de-all'],
  ['Nachrichten (SPIEGEL)', 'https://www.spiegel.de/ausland/index.rss'],
  ['Nachrichten (BBC)', 'https://feeds.bbci.co.uk/news/world/rss.xml'],
  ['Nachrichten (Al Jazeera)', 'https://www.aljazeera.com/xml/rss/all.xml'],
  ['Nachrichten (France 24)', 'https://www.france24.com/en/rss'],
  ['Nachrichten (NPR)', 'https://feeds.npr.org/1004/rss.xml'],
  ['Nachrichten (Guardian)', 'https://www.theguardian.com/world/rss'],
  ['Ortsverzeichnis (GeoNames)', 'https://download.geonames.org/export/dump/readme.txt'],
];

console.log(`Node ${process.version}${Number(process.versions.node.split('.')[0]) < 22 ? '  ✗ Node 22 oder neuer nötig' : '  ✓'}`);
console.log(`Cesium installiert: ${existsSync(join(ROOT, 'node_modules', 'cesium')) ? '✓' : '✗ – "npm install" ausführen'}`);
console.log('');

let bad = 0;
await Promise.all(probes.map(async ([name, url]) => {
  const t = performance.now();
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    await res.arrayBuffer();
    const ms = Math.round(performance.now() - t);
    if (!res.ok) { bad++; console.log(`✗ ${name.padEnd(34)} HTTP ${res.status}`); }
    else console.log(`✓ ${name.padEnd(34)} ${ms} ms`);
  } catch (err) {
    bad++;
    console.log(`✗ ${name.padEnd(34)} ${err.cause?.code ?? err.message}`);
  }
}));

console.log('');
const keys = [
  ['CESIUM_ION_TOKEN', 'Gelände + 3D-Städte über Cesium ion'],
  ['GOOGLE_MAPS_API_KEY', '3D-Städte direkt bei Google'],
  ['AISSTREAM_API_KEY', 'Live-Schiffe weltweit (Ostsee auch ohne)'],
  ['WINDY_API_KEY', 'Webcams weltweit'],
  ['ACLED_EMAIL', 'geprüfte Konfliktereignisse (mit ACLED_PASSWORD)'],
  ['COMTRADE_API_KEY', 'mehr Abrufe bei UN Comtrade'],
  ['TRAFIKVERKET_API_KEY', 'Webcams in Schweden'],
  ['OPENSKY_CLIENT_ID', 'weltweite Flüge alle 2 statt 20 Minuten'],
  ['NASA_API_KEY', 'Sonnenstürme (NASA DONKI) ohne die Grenzen des DEMO_KEY'],
  ['SPACETRACK_USER', 'amtliche Wiedereintrittsvorhersagen (mit SPACETRACK_PASSWORD)'],
  ['GIE_API_KEY', 'Länderfarben „Füllstand der Gasspeicher“ (GIE AGSI+)'],
  ['CLOUDFLARE_API_TOKEN', 'Ursachen der Internet-Ausfälle (Cloudflare Radar)'],
];
for (const [k, what] of keys) console.log(`${process.env[k] ? '✓' : '·'} ${k.padEnd(22)} ${what}${process.env[k] ? '' : ' (optional, nicht gesetzt)'}`);
console.log(`${(process.env.HISTORY ?? '').toLowerCase() === 'off' ? '·' : '✓'} ${'Zeitreise'.padEnd(22)} ${(process.env.HISTORY ?? '').toLowerCase() === 'off' ? 'abgeschaltet (HISTORY=off)' : `Aufzeichnung der letzten ${Number(process.env.HISTORY_HOURS) || 24} h in data/history`}`);
process.exitCode = bad ? 1 : 0;
