# Whats Up World (WUW)

A 3D situational picture in the browser: a globe with live data from public sources. Built with Next.js, React and CesiumJS. It runs without any key; individual extra layers can be unlocked with free keys.

![The globe with live flights, satellites, weather, earthquakes and more](docs/screenshots/globe-overview.jpg)

## Screenshots

| | |
| --- | --- |
| ![Selected flight with route, aircraft photo and weather](docs/screenshots/flight-details.jpg) | ![Live webcams across London with the camera image shown in the 3D scene](docs/screenshots/webcams-london.jpg) |
| **Flight details:** route, aircraft photo, live data and the weather at the aircraft's position. | **Webcams:** the selected camera's current image appears as a panel in the 3D scene. |
| ![Photorealistic 3D city view of London with live objects](docs/screenshots/3d-city-london.jpg) | ![Solar system with asteroids, comets and coronal mass ejections](docs/screenshots/solar-system.jpg) |
| **3D cities:** photorealistic buildings (needs a Cesium ion token or Google key), with live objects on top. | **Solar system:** zoom out far enough and the planets, asteroids, comets and solar storms appear. |

![Asteroid belt and planetary orbits seen from above](docs/screenshots/asteroid-belt.jpg)

## Getting started

Requires Node.js 22 or newer.

```bash
npm install
npm run dev
```

Then open http://127.0.0.1:4848. On the first start, `npm run dev` copies Cesium to `public/cesium`. On the very first visit (no `.env` yet) the **setup wizard** opens; "Start without keys" skips it.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server on port 4848 |
| `npm run build` / `npm start` | Build and start the production build |
| `npm run setup` | Setup wizard in the terminal: asks for credentials, verifies them, writes them to `.env` |
| `npm run check` | Checks which data sources are reachable from this machine |

Only one server may run per folder. For a second one (e.g. for tests), set a separate build folder: `NEXT_DIST_DIR=.next-test npx next dev -p 4850`.

## What you can see

| Layer | Source | Update |
| --- | --- | --- |
| Civil flights worldwide | OpenSky | every 20 min, every 2 min with an OpenSky account; extrapolated in between |
| Civil flights in the current view | adsb.fi, adsb.lol | every 10 s, with type and registration |
| Military flights | adsb.fi, adsb.lol | every minute |
| Satellites (twelve groups) | CelesTrak | orbital data every 2 h, position computed continuously |
| Earthquakes of the last 24 h (Europe from M 2.0) | USGS, EMSC (merged) | every minute |
| Natural events | NASA EONET | every 15 min |
| Fires of the last 24 h | NASA FIRMS (MODIS) | every 30 min |
| Webcams (London, California, Finland, Iceland) | TfL, Caltrans, Fintraffic, Vegagerðin | list hourly, images live |
| Webcams in Bavaria, Austria and South Tyrol (Alpine panoramas) | foto-webcam.eu | list hourly, images every 5–30 min |
| Webcams in Sweden | Trafikverket (key required) | list hourly, images live |
| Ukraine front line: occupied and contested areas, directions of attack, archive since April 2022 | DeepStateMap | every 30 min (the map itself usually daily) |
| Combat and violence reports of the last 24 h with articles | GDELT | every 15 min |
| Economy and trade relations: GDP, trade partners, export and import goods | CIA World Factbook (last edition) | static, loaded once and stored under `data/cache` |
| Current trade partners of a country in US dollars (goods trade) | UN Comtrade (keyless via the public preview) | on selection, cached for a week |
| Satellite imagery: Google (via Cesium ion, token required) or Esri; when zooming in over Germany, official aerial imagery (10–40 cm) | Google / Esri; state survey offices of 15 federal states (excluding Hamburg) | static |
| Verified conflict events of the last three weeks | ACLED (account with API access required) | every 3 h |
| GPS interference: share of aircraft with inaccurate position reports per 1° cell | own analysis of the ADS-B data (adsb.fi, adsb.lol) | every minute, 3 h window |
| Orbits flown by military aircraft (tankers, reconnaissance) | own analysis of the military list | every minute |
| Air-raid alerts per oblast in Ukraine | ubilling.net.ua (official alerts), boundaries from geoBoundaries | every 30 s |
| Heat signatures within 20 km of the front (7 days) | NASA FIRMS (VIIRS) | every 30 min |
| Military spending (% of GDP, US$, % of government spending) and armed forces per country | World Bank (data from SIPRI and IISS) | weekly |
| Arms trade and other commodity groups (natural gas, crude oil, grain, microchips, …) | UN Comtrade | on selection |
| Military bases (army, air force, navy) | Wikidata | monthly |
| Naval vessels by flag state | AISStream (key required) | live |
| Country colors: economic indicators, dependence on individual partners | CIA World Factbook, boundaries from Natural Earth | static |
| Sanctioned persons, companies and vessels per country | OpenSanctions (non-commercial) | daily |
| Ship traffic through 28 straits and canals with year-on-year comparison | IMF PortWatch | every 6 h (data a few days old) |
| Submarine cables; pipelines as a separate file | TeleGeography; Global Energy Monitor | weekly |
| Electricity flows between European countries | energy-charts.info (Fraunhofer ISE) | every 30 min |
| Trade between two countries over ten years | UN Comtrade | on selection, year by year |
| Webcams worldwide | Windy (key required) | on zooming in, around the screen center |
| Rocket launches | Launch Library 2 | every 30 min |
| Rain radar with time-lapse (2 h) | RainViewer | every 5 min |
| Clouds (infrared satellite image, worldwide) | EUMETSAT | every 3 h |
| Wind flow at 10 m height, animated | NOAA GFS (1° grid) | model run every 6 h, the matching forecast hour hourly |
| Weather at a point with 12 h preview | Open-Meteo | on selection, at most every 10 min |
| Aurora forecast | NOAA SWPC | every 10 min |
| Ships | Digitraffic Marine (Baltic Sea, keyless), AISStream worldwide (key required) | every minute / continuous |
| Trains in Finland, live | Digitraffic (Fintraffic, CC BY 4.0) | every 15 s |
| Flight route and aircraft photo of the selection | adsbdb, airport-data.com | on selection, route cached for 12 h |
| Airports with aviation weather (METAR, VFR/IFR) | aviationweather.gov | every 10 min |
| Tropical storms with track and uncertainty cone | GDACS | every 30 min |
| Volcanoes, with active ones from the weekly report highlighted | Smithsonian GVP / USGS | catalog weekly, report every 6 h |
| Tsunami messages | NOAA NTWC and PTWC | every 5 min |
| Weather warnings for Germany as areas (levels 1–4, including coast and inland lakes) | Deutscher Wetterdienst (Geoserver) | every 5 min |
| Civil protection warnings: MoWaS, KATWARN, BIWAPP, flood, police | NINA (BBK, warnung.bund.de) | every 3 min |
| Precipitation radar for Germany and neighboring countries, 1 km | Deutscher Wetterdienst | every 5 min |
| Solar system when zooming out: Sun, planets with surface, axis, rotation and sunlight, Saturn's rings, Moon, dwarf planets with orbits; 4 Jovian and 8 Saturnian moons with shadows on the planet (moons: Horizons, daily) | NASA/JPL ephemerides 1950–2100 (Horizons, loaded once), textures Solar System Scope (CC BY 4.0), Cesium for Earth and Moon | computed in the browser |
| About 18,000 asteroids (hazardous, main belt, Trojans, trans-Neptunian objects) and 610 periodic comets | NASA/JPL Small-Body Database; orbits by n-body integration in the browser, the selected object exactly from Horizons | orbital elements monthly |
| 14 spacecraft (Voyager, JWST, Parker, Juno, Europa Clipper …) | NASA/JPL Horizons | daily, one year ahead |
| Sun with current image (visible/sunspots, UV 19.3 / 30.4 / 17.1 nm) on the Earth-facing side | NASA SDO | every 15 min |
| Active regions (sunspots) with class and flares, X-ray flux and flares | NOAA SWPC | every 5 min |
| Coronal mass ejections as cones, with arrival forecast for Earth and probes | NASA DONKI (WSA-Enlil) | hourly |
| Space weather on Earth: aurora zone by Kp (clickable, with context), shortwave radio blackout (D-RAP), radiation at the poles | NOAA SWPC | every 5 min |
| Lightning (Europe, Africa, Atlantic) | EUMETSAT MTG Lightning Imager | every 5 min |
| Ocean surface currents, animated | NOAA CoastWatch (1° grid) | daily |
| Satellite maps: true color, night lights, sea surface temperature, snow, aerosol, land surface temperature | NASA GIBS | daily |
| Air quality, UV index and pollen at the weather point | Open-Meteo (Copernicus CAMS) | with the point weather |
| Sea state, swell and water temperature at the weather point (at sea only) | Open-Meteo Marine | with the point weather |
| SIGMETs worldwide (thunderstorms, turbulence, icing, volcanic ash …) | aviationweather.gov (NOAA AWC) | every 5 min |
| Maritime warnings (NAVAREA IV/XII, HYDROLANT, HYDROPAC, HYDROARC) with rocket exclusion zones, firing areas, mines | NGA Maritime Safety Information | every 30 min (fallback: daily overview) |
| Piracy and attacks on ships (ASAM, 12 months) | NGA Maritime Safety Information | every 12 h |
| Fireballs (bright meteors) since 1988 with energy, altitude, speed and flight direction | NASA/JPL CNEOS | every 6 h (source reports with a delay of weeks) |
| Close asteroid flybys of Earth (7 days back to 60 ahead, under 0.05 AU) in the solar system, and for every selected asteroid the next flyby until 2200 | NASA/JPL SBDB Close-Approach Data | every 3 h |
| Satellite conjunctions (the 30 most critical encounters) | CelesTrak SOCRATES | new run about every 14 h, checked hourly |
| Reentries of satellites and rocket stages with time window and ground track | Space-Track TIP (account), otherwise CelesTrak | hourly, every 10 min shortly before a reentry; every 6 h without an account |
| Motorway: traffic jams, accidents, closures, roadworks | Die Autobahn GmbH des Bundes | every 10 min |
| Avalanche warnings in Europe (danger level per micro-region, report on click) | EAWS avalanche warning services via avalanche.report, boundaries from EAWS Regions | every 30 min (reports usually at 5 pm for the following day) |
| Radioactivity (ambient dose rate) | BfS ODL network (Germany, ~1,700 probes) and EURDEP (Europe, ~3,300 stations, via the BfS) | every 15 min |
| Water levels at federal waterways with flood and storm surge classification | PEGELONLINE (WSV) | every 10 min |
| Country colors: day-ahead electricity price per country (daily mean, min/max, 30-day history) | energy-charts.info (Fraunhofer ISE) | hourly from 1 pm until tomorrow's prices are in; first build about 22 min |
| Country colors: gas storage fill level with trend and year-on-year comparison | GIE AGSI+ (key required) | every 3 h |
| News desk: current reports at the place of the event (headline, teaser, link; several sources bundled; live objects nearby to click) | tagesschau API, DW, DER SPIEGEL, BBC News, Al Jazeera, France 24, NPR, The Guardian (RSS); places: GeoNames (CC BY 4.0), CIA World Factbook. Private, non-commercial use only | every 10 min, only when enabled |
| Internet outages per country (48 h), also as country color | IODA (Georgia Tech); with a token additionally Cloudflare Radar (causes, CC BY-NC 4.0) | every 10 min (Cloudflare 15 min) |

Mouse controls: drag rotates, right-drag or mouse wheel zooms, Ctrl + drag tilts, **left and right mouse buttons together pan the view** parallel to the screen – in the solar system this also moves the pivot point (focus "free"). The gesture stays a pan until both buttons are released; afterwards left and right work as usual.

A selected webcam also shows its current image as a panel in the 3D scene, with lines to the camera location; where the viewing direction is known (foto-webcam.eu), the panel faces that direction and the lines form the view cone. The image is routed through the app's own server (`/api/webcams/image`, known cameras only) because WebGL may not use foreign images as textures without a CORS release.

In addition there are six image modes (Normal, Night Vision, FLIR, Thermal, CRT, Noir), a HUD with compass, target lock, a contact list within a 250 km radius, tracking, a cockpit view for aircraft, weather at the location of every selection (right-click the globe or `W` for any point), Google Street View at the location of the selection (button in the info panel) or at the screen center (`S`, opens Google Maps in a new tab), search by place, coordinates, flight, satellite or camera, and a shareable link to the current view. Press `?` for the keyboard shortcuts.

At the top right, **Tools** opens all tools and the ready-made **Views**: Standard, Situation (military, front, air-raid alerts, GPS interference, combat reports, hazards, civil protection), Aviation, Weather (with DWD radar and warnings), Economy (trade network, straits, submarine cables, electricity flows, night lights) and Globe only. Below the layers, **Country colors** colors the countries by an indicator (military spending, economy, dependence, sanctions). A view switches the matching layers on and all others off.

Tools:

| Key | Tool |
| --- | --- |
| `Z` | **Time travel**: rewind and play (1× to 900×). Flights, military and ships come from the server's recording and are interpolated smoothly between two snapshots; satellites, earthquakes, fires, clouds and the day/night boundary follow the point in time. |
| `G` | **Tour**: flies in turn to the strongest quake, in-flight emergencies, the next rocket launch, tropical storms, tsunami warnings, severe weather (DWD level 3 and up) and civil protection hazards in Germany, erupting volcanoes, the ISS, the strongest fire and the fastest aircraft, and circles there. Any input ends it. |
| `O` | **Solar system**: top-down view out to Saturn's orbit – or simply zoom far out; from about 30,000 km the solar system appears, from 60,000 km the camera is attached to it instead of the rotating Earth. A click on a planet, asteroid, comet or probe sets the focus on it and flies there, **Free** releases the focus, **To Earth** returns. Time-lapse up to one year per second; near Earth the clock runs at real time again. Near Earth nothing is loaded and nothing is computed. |
| `M` | **Measure**: click points, great-circle segments with length and bearing in between; right-click removes the last point. |
| `B` | **Military & conflicts**: military flights by country of origin (from the ICAO address) and type (tanker, transport, reconnaissance, helicopter, …) – a click on a type or "only this country" also filters the globe, the symbols carry the color of their type. Ukraine front line with a timeline since April 2022 (playable week by week) and a chart of the occupied area. The places with the most combat reports (GDELT, with an account also ACLED). Four tabs: **Air** (military flights, orbits, GPS interference), **Ukraine** (air-raid alerts, front with timeline, fires at the front), **Fighting**, **Armament** (military spending as country colors with history, arms trade by UN Comtrade, bases, naval vessels). |
| `E` | **Economy & trade**: select a country (list or click on the globe) – arcs to the largest buyers (green) and suppliers (blue), from UN Comtrade in US dollars (up to twelve partners, latest year) or optionally from the Factbook, bars with shares, export and import goods, the countries for which it is itself a main trade partner. Without a selection, the hubs of world trade; the "world network" connects every country with its most important export market. Optionally only one commodity group (natural gas, crude oil, grain, microchips, arms …) and the history with one partner over ten years. **Countries** tab: country colors for GDP, growth, inflation, export share, dependence on China, USA, Russia or Germany, sanctions. **Routes & energy** tab: straits with year-on-year comparison, submarine cables and pipelines, electricity flows in Europe. |
| `S` | **Street View**: opens Google Street View at the screen center in the camera's viewing direction in a new tab. For a selected object or a right-click point, the info panel has the **STREET VIEW ↗** button. Just a link to Google Maps – no key, no cost; if there is no imagery there, Google shows the map. |
| `P` | **News**: all located reports as a list (most important or latest first), search and topic filter (disaster, conflict, traffic, economy, politics …) that also filters the pins on the globe. A click flies to the report and opens the info bar with the original articles and the live objects nearby; ↗ opens the article directly. Opening enables the "News" layer. |
| `A` | **Alerts**: quakes above a magnitude, emergency squawk, watched callsigns, rocket launches, tsunami warnings, DWD warnings above a level, NINA messages with high danger, new storms and eruptions, new combat areas, military flights of certain countries or types (e.g. tankers, reconnaissance), optionally only in the currently visible area. Optionally with a system notification or an immediate fly-to. |

**Language:** The interface is available in German and English. Switch with the **EN**/**DE** button at the top right, under **Tools → Language**, or in the header of the setup wizard. The choice is stored in the `wb-lang` cookie; without a choice, the browser language applies. Texts from the sources themselves (DWD and NINA warnings, motorway reports, headlines) stay in their original language.

For satellites, the info bar computes the passes over the next four days for your own location or the screen center, with a note on when they are visible to the naked eye. The selected satellite also shows its ground track and field of view. From high altitude, a density map can appear instead of individual aircraft (switch under the military flights).

## Keys (all optional)

The easiest way is the **setup wizard**: http://127.0.0.1:4848/setup, in the globe under "Tools → Setup", or without a browser via `npm run setup`. It walks through service by service, links the pages for creating an account and key, explains the steps, verifies the credentials with a real request to the provider and writes them to `.env` (the previous version stays as `.env.bak`). It never shows stored secrets again, only the last four characters. The new values take effect immediately; the ship connection also rebuilds itself with a new key; Cesium and Google keys on the next load of the globe.

For protection, the wizard only answers on `localhost`/`127.0.0.1` and only saves from its own page (no foreign website can enter keys). If `ALLOWED_HOSTS` is set, the app may be running on a home network – then it no longer saves in the browser; `npm run setup` still works. `SETUP=off` disables it, `SETUP=on` allows saving despite `ALLOWED_HOSTS`.

**Public hosting:** If you run the app on a server, set `SETUP=off`. In particular, if a reverse proxy forwards the `Host` header as `localhost`, the wizard would count as local and could be used to change the keys. Configure the keys via environment variables or a `.env` on the server instead.

By hand: copy `.env.example` to `.env`, fill it in, then restart the server. A `$` in a value must be written as `\$`, otherwise Next.js substitutes it.

| Variable | Unlocks |
| --- | --- |
| `OPENSKY_CLIENT_ID`, `OPENSKY_CLIENT_SECRET` | worldwide flights every 2 instead of every 20 minutes |
| `WINDY_API_KEY` | webcams worldwide |
| `TRAFIKVERKET_API_KEY` | road cameras in Sweden |
| `ACLED_EMAIL`, `ACLED_PASSWORD` | verified conflict events (ACLED, non-commercial) |
| `COMTRADE_API_KEY` | more requests to UN Comtrade (without a key: public preview) |
| `NASA_API_KEY` | solar storms (DONKI) without the limits of the public DEMO_KEY |
| `AISSTREAM_API_KEY` | ships worldwide (without a key only the Baltic Sea around Finland via Digitraffic) |
| `SPACETRACK_USER`, `SPACETRACK_PASSWORD` | official reentry predictions (Space-Track TIP); without an account rough estimates from CelesTrak |
| `CLOUDFLARE_API_TOKEN` | causes of internet outages (Cloudflare Radar, non-commercial); without a token only IODA |
| `GIE_API_KEY` | country colors "gas storage fill level" (GIE AGSI+) |
| `CESIUM_ION_TOKEN` | terrain model and photorealistic 3D cities |
| `GOOGLE_MAPS_API_KEY` | 3D cities directly from Google instead of via Cesium ion |
| `ALLOWED_HOSTS` | additional hostnames when the app is opened on the LAN |
| `HISTORY_HOURS` | how many hours time travel keeps (default 24) |
| `HISTORY=off` | switches off the recording for time travel |
| `SETUP=off` / `SETUP=on` | disable the setup wizard / allow saving despite `ALLOWED_HOSTS` |

The keys for Cesium ion and Google go to the browser because it loads the tiles itself. All others stay on the server.

Time travel needs no key: as long as the server runs, it stores a snapshot every 5 to 20 minutes under `data/history` (about 250 kB each, so at most 20 to 70 MB for 24 hours). Older ones are deleted.

## Structure

```
app/
  page.tsx               reads the configuration and renders the UI
  setup/page.tsx         setup wizard (/setup)
  api/[...path]/route.ts all data endpoints (/api/…)
  api/setup/route.ts     status, verification and saving of credentials
components/              React UI: bars, HUD, search, info bar, Setup.tsx
lib/globe/               Cesium engine: viewer, layers, image modes, tracking, tools
lib/server/              fetching the sources with caching and throttling
lib/setup/               credentials (catalog.js), reading/writing .env, checks, access protection
scripts/                 copy Cesium, check sources, setup in the terminal
public/textures/         planet and sun textures (Solar System Scope, CC BY 4.0)
public/workers/          n-body integration for asteroids and comets (web worker, bypasses the bundler)
```

Four things to know before changing anything:

- **Cesium bypasses the bundler.** It is loaded as a prebuilt script from `public/cesium` (`lib/globe/loadCesium.ts`) because it brings its own workers and assets. The modules under `lib/globe/` read `window.Cesium` at load time and must therefore only be imported dynamically after the script is there. Constants that React needs directly live in `lib/globe/constants.js`.
- **The engine reports to React, not the other way around.** `lib/globe/engine.js` builds the viewer and offers methods like `setMode` or `goTo`; selection, tooltip and radar state come back via callbacks (`EngineUi` in `components/types.ts`). Values that change every frame (cockpit) bypass React and go straight to the DOM.
- **The server protects the sources.** Every source has a cache; the flight services additionally have a queue with a minimum interval and a daily budget (`lib/server/flights.js`). The state hangs on `globalThis` so that it survives reloads in development mode.
- **Texts are bilingual.** In the browser use `tr('Deutsch', 'English')` from `lib/i18n.js` (the language is fixed at load time, switching reloads). On the server use `L('Deutsch', 'English')` from `lib/i18n-core.js`: this yields a marked string with both versions so that caches stay language-neutral; `json()` in the route handler resolves the marks only when responding, in the language of the request. Never cut up or compare marked strings.

A new layer consists of a fetch function in `lib/server/`, a case in the route handler, a module in `lib/globe/layers/` with the same methods as the existing ones (`start`, `stop`, `tick`, `setVisible`, `info`, `objects`, `search`) and an entry in `engine.js`, `components/types.ts` and `components/panels.tsx`.

## Limitations

- Worldwide flight positions are up to 20 minutes old and extrapolated in a straight line. It only becomes precise when zooming in, once the data for the current view is added.
- The free flight services throttle. When they are exhausted, the source display at the bottom right shows this in red; the display keeps running with the last data.
- The OpenSky account integration is built according to the documentation but untested without a real key.
- The cloud image is an infrared image: it shows clouds at night as well, but low clouds and fog are barely warmer than the ground in it and are often missing. Cold snow and ice surfaces, on the other hand, easily appear cloudy.
- The wind is a model forecast for 10 m above ground, interpolated between the grid points (1°, about 110 km). The animation redraws a texture every frame and noticeably costs frame rate on weak machines; it is therefore off by default.
- The app hides symbols behind the Earth's horizon itself, because some graphics cards would otherwise draw them through the globe.
- Flight routes at adsbdb belong to the callsign, not the individual flight, and are maintained by volunteers; for charter and special flights they can be wrong. Photos do not exist for every aircraft.
- Time travel only knows what the server has recorded: it begins with the first start and has gaps while the server was not running. Without an OpenSky account the worldwide snapshots are 20 minutes apart; in between it averages in a straight line. Radar, wind and webcams stay live in time travel.
- Die Autobahn GmbH and most state traffic centers have not released camera images since 2022; German cameras therefore come mainly from foto-webcam.eu (Alps and foothills) and, with a key, from Windy. The foto-webcam.eu images are protected by copyright: the app shows them only with attribution and a link to the camera page. Anyone running WUW publicly should ask the operator for consent first.
- The app shows military flights only if they transmit ADS-B. Combat missions, bombers and reconnaissance over war zones mostly fly without it; what you see is mainly transports, tankers, helicopters and training flights. The type is roughly estimated from the type code.
- The front line comes from DeepStateMap, a Ukrainian OSINT project. It often lags the situation by a few days; only the areas in the war zone are taken over, not the political labels of the map. For other wars (Sudan, Myanmar, Sahel, Middle East) there is no open front-line data.
- GDELT detects combat reports automatically in news articles. This is unverified and noisy. A place counts only from two articles, pure acts of violence from four. Capitals, where often only a war is reported on or negotiated, remain only if at least five combat reports exist elsewhere in the country or a third of the reports describe attacks on site. Verified data is provided by ACLED – with a delay of a few days and only with an account.
- On first opening, the front archive loads one snapshot per month in the background (about 55 requests a few seconds apart) and stores them under `data/cache/deepstate` (about 10 MB). Older snapshots (2022/23) do not always cleanly distinguish the areas occupied since 2014.
- UN Comtrade contains only goods trade, no services. Not every country reports (Russia, for example, has not since 2022); then the Factbook figures apply. Flags come from flagcdn.com.
- The CIA discontinued the World Factbook in February 2026. WUW uses the public-domain dump of the last edition (github.com/factbook/factbook.json); the trade partners refer to 2023, GDP and trade volume mostly to 2024. For each country the Factbook names only the five largest buyers and suppliers with their share – smaller partners and goods flows between two specific countries in dollars are missing.
- GPS interference is estimated from the aircraft's accuracy reports (NACp worse than 185 m or a reported GPS failure, from three aircraft per cell). The map fills only where WUW queries flight data: in the current view and on a slow tour of 17 known interference areas while the layer is on. Spoofed positions are only partly detected by the method.
- The server detects orbits from the minute-by-minute positions of the military list; it needs about 20 minutes for this while WUW is open.
- Heat signatures near the front are not always shelling – field and forest fires look the same to the satellite, and clouds block the view.
- Military spending is missing for countries that do not report (e.g. North Korea); the app hides values older than six years. Arms trade by UN Comtrade (HS 93) contains weapons and ammunition but no fighter jets, tanks or warships; some countries do not report armaments at all.
- The bases from Wikidata are incomplete; secret or new installations are missing. Naval vessels can only be seen if they transmit AIS – many switch it off on deployment.
- Partner shares in the Factbook exist only for the five largest partners; "China's share of imports" is therefore 0 if China is not among the five largest.
- Pipelines: Global Energy Monitor releases the routes only via a form (free, CC BY 4.0). Anyone who puts the GeoJSON files of the gas and oil tracker under `data/pipelines` sees them together with the submarine cables. The cable routes from TeleGeography are schematic.
- Electricity flows exist only for the countries that energy-charts.info covers; the values lag by a few hours. The interface throttles; the first request takes about 30 seconds.
- OpenSanctions, TeleGeography and ACLED permit use only non-commercially.
- The "Google" base map runs via Cesium ion: every start and every switch to this map counts as a session, with 1,000 per month in the free tier. If the request fails, WUW switches back to Esri.
- Official aerial imagery (orthophotos) comes from the open services of the state survey offices and appears from about 40 km altitude over Germany. Hamburg offers no freely accessible service; Bavaria releases only 40 cm freely, the other states 20 cm, NRW and Bremen 10 cm. Depending on the state, the images are one to three years old, and the services are partly slow.
- The lightning sensor sits on a geostationary satellite at 0° longitude and sees only Europe, Africa, the Atlantic and the east of South America.
- The ocean current is a daily mean from satellite measurements (usually two days old); the NASA satellite maps show the previous day or a fixed year (night lights 2016). They are coarse (250 m to 2.5 km per pixel) and therefore fade out when zooming in – depending on the map below about 400 km (true color) to 3,000 km altitude – and fade back in when zooming out.
- DWD warnings apply at municipality level; the service delivers the areas without place names. Level 1 warnings (in winter often frost and ice for half the country) are only lightly tinted. NINA shows only messages with an area; pure notices without a region are missing. The DWD radar reaches about 150 km beyond the borders; outside it, the worldwide rain radar applies.
- Solar system, orbits: the planets come from the JPL ephemerides for 1950–2100 (Horizons, accurate to a few hundred kilometers), before and after from NASA's approximation formulas (arc minutes). Asteroids and comets are computed by a web worker (`public/workers/`) with the attraction of the Sun and all eight planets, symplectic fourth order with relativistic correction, from their orbital epoch. Checked against JPL, after 20 years they are typically 1,000–2,500 km off (Ceres 700 km, Icarus 1,900 km, Pluto 2,300 km); without the planets it would be millions of kilometers. Deviations stay larger where JPL computes more than WUW: outgassing for comets (Halley after 78 years about 1.5 million km) and very close planetary flybys with thermal effects (Apophis after 2029). A selected object therefore follows the exact orbit from Horizons. The first reconciliation of all epochs takes a few seconds, a jump over 20 years about ten; meanwhile the bar shows "catching up" and the display uses the two-body computation. Outside 1950–2100 only the Sun acts. Spacecraft exist only as far as Horizons knows their orbit (BepiColombo and Hera currently only until early 2027).
- Solar system, display: planets in true size and oblateness with axis and rotation per IAU, light from the Sun; Saturn's rings with the planet's shadow and conversely the rings' shadow on Saturn. The four large Jovian moons and eight Saturnian moons (Mimas to Iapetus) come exactly from Horizons for ±15 days around today, outside from their current orbital elements (accurate to a few degrees over months, because the moons perturb each other). Their shadows fall on the planet, and they darken in the planet's shadow. The moons are monochrome; smaller moons are missing, as are the moons of Mars, Uranus and Neptune. Far out, WUW hides the symbols of the Earth layers.
- Sun: the SDO images show only the side facing Earth; the far side is a uniform surface. Active regions stand at their position of 0:00 UTC and are advanced with the solar rotation. CMEs travel outward at constant speed (real ones decelerate in the solar wind); whether they hit Earth comes from NASA's WSA-Enlil model, otherwise roughly estimated from direction and opening angle. The edge of the aurora zone is a rule of thumb by Kp (geomagnetic latitude 66.5° − 2.05·Kp) around the magnetic dipole pole; drawn from Kp 4.
- Pass times apply to the CelesTrak orbital data; during orbital maneuvers of the ISS they shift by a few minutes.

## License and sources

AGPL-3.0-or-later (see [LICENSE](LICENSE)). If you run a modified version as a network service, you must offer its source code to its users. The data belongs to the respective providers; the attributions are shown in the app. adsb.fi, Windy and Open-Meteo (CC BY 4.0) require a visible attribution with a link – please keep it when reworking the UI. Aircraft photos come from airport-data.com and carry the attribution below the image.

The wind field is available as GRIB2; `lib/server/weather.js` contains a small decoder for it (latitude/longitude grid, simple and complex packing with spatial differencing), so that no Java or C tool is needed.
