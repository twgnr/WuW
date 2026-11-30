# Whats Up World (WUW)

3D-Lagebild im Browser: ein Globus mit Live-Daten aus öffentlichen Quellen. Gebaut mit Next.js, React und CesiumJS. Läuft ohne jeden Schlüssel; einzelne Zusatzebenen lassen sich mit kostenlosen Schlüsseln freischalten.

## Start

Voraussetzung ist Node.js 22 oder neuer.

```bash
npm install
npm run dev
```

Danach http://127.0.0.1:4848 öffnen. `npm run dev` kopiert beim ersten Start Cesium nach `public/cesium`. Beim allerersten Aufruf (noch keine `.env`) öffnet sich der **Einrichtungsassistent**; „Ohne Schlüssel starten“ überspringt ihn.

| Befehl | Zweck |
| --- | --- |
| `npm run dev` | Entwicklungsserver auf Port 4848 |
| `npm run build` / `npm start` | Produktions-Build bauen und starten |
| `npm run setup` | Einrichtungsassistent im Terminal: Zugänge abfragen, prüfen, in die `.env` schreiben |
| `npm run check` | prüft, welche Datenquellen von diesem Rechner aus erreichbar sind |

Im selben Ordner darf nur ein Server laufen. Für einen zweiten (etwa für Tests) einen eigenen Build-Ordner setzen: `NEXT_DIST_DIR=.next-test npx next dev -p 4850`.

## Was zu sehen ist

| Ebene | Quelle | Aktualisierung |
| --- | --- | --- |
| Zivilflüge weltweit | OpenSky | alle 20 min, mit OpenSky-Konto alle 2 min; dazwischen hochgerechnet |
| Zivilflüge im Bildausschnitt | adsb.fi, adsb.lol | alle 10 s, mit Typ und Kennzeichen |
| Militärflüge | adsb.fi, adsb.lol | jede Minute |
| Satelliten (zwölf Gruppen) | CelesTrak | Bahndaten alle 2 h, Position laufend berechnet |
| Erdbeben der letzten 24 h (Europa ab M 2,0) | USGS, EMSC (zusammengeführt) | jede Minute |
| Naturereignisse | NASA EONET | alle 15 min |
| Brandherde der letzten 24 h | NASA FIRMS (MODIS) | alle 30 min |
| Webcams (London, Kalifornien, Finnland, Island) | TfL, Caltrans, Fintraffic, Vegagerðin | Liste stündlich, Bilder live |
| Webcams in Bayern, Österreich und Südtirol (Alpen-Panoramen) | foto-webcam.eu | Liste stündlich, Bilder alle 5–30 min |
| Webcams in Schweden | Trafikverket (Schlüssel nötig) | Liste stündlich, Bilder live |
| Frontverlauf Ukraine: besetzte und umkämpfte Gebiete, Angriffsrichtungen, Archiv seit April 2022 | DeepStateMap | alle 30 min (die Karte selbst meist täglich) |
| Kampf- und Gewaltmeldungen der letzten 24 h mit Artikeln | GDELT | alle 15 min |
| Wirtschaft und Handelsverflechtung: BIP, Handelspartner, Export- und Importgüter | CIA World Factbook (letzte Ausgabe) | fest, einmal geladen und unter `data/cache` gespeichert |
| Aktuelle Handelspartner eines Landes in US-Dollar (Warenhandel) | UN Comtrade (ohne Schlüssel über die öffentliche Vorschau) | beim Auswählen, eine Woche gespeichert |
| Satellitenbilder: Google (über Cesium ion, Token nötig) oder Esri; beim Heranzoomen über Deutschland amtliche Luftbilder (10–40 cm) | Google / Esri; Landesvermessungen von 15 Bundesländern (ohne Hamburg) | fest |
| Geprüfte Konfliktereignisse der letzten drei Wochen | ACLED (Konto mit API-Zugang nötig) | alle 3 h |
| GPS-Störungen: Anteil der Flugzeuge mit ungenauer Positionsmeldung je 1°-Feld | eigene Auswertung der ADS-B-Daten (adsb.fi, adsb.lol) | jede Minute, Fenster 3 h |
| Kreisflüge von Militärflugzeugen (Tanker, Aufklärer) | eigene Auswertung der Militärliste | jede Minute |
| Luftalarm je Oblast in der Ukraine | ubilling.net.ua (offizielle Alarme), Grenzen von geoBoundaries | alle 30 s |
| Wärmesignaturen höchstens 20 km von der Front (7 Tage) | NASA FIRMS (VIIRS) | alle 30 min |
| Militärausgaben (% des BIP, US-$, % der Staatsausgaben) und Streitkräfte je Land | Weltbank (Daten von SIPRI und IISS) | wöchentlich |
| Waffenhandel und andere Warengruppen (Erdgas, Rohöl, Getreide, Mikrochips, …) | UN Comtrade | beim Auswählen |
| Militärstützpunkte (Basen, Luftwaffe, Marine) | Wikidata | monatlich |
| Marineschiffe nach Flaggenstaat | AISStream (Schlüssel nötig) | live |
| Länderfarben: Wirtschaftskennzahlen, Abhängigkeit von einzelnen Partnern | CIA World Factbook, Grenzen von Natural Earth | fest |
| Sanktionierte Personen, Firmen und Schiffe je Land | OpenSanctions (nicht-kommerziell) | täglich |
| Schiffsverkehr durch 28 Meerengen und Kanäle mit Vorjahresvergleich | IMF PortWatch | alle 6 h (Daten einige Tage alt) |
| Unterseekabel; Pipelines als eigene Datei | TeleGeography; Global Energy Monitor | wöchentlich |
| Stromflüsse zwischen europäischen Ländern | energy-charts.info (Fraunhofer ISE) | alle 30 min |
| Handel zwischen zwei Ländern über zehn Jahre | UN Comtrade | beim Auswählen, Jahr für Jahr |
| Webcams weltweit | Windy (Schlüssel nötig) | beim Heranzoomen rund um die Bildmitte |
| Raketenstarts | Launch Library 2 | alle 30 min |
| Regenradar mit Zeitraffer (2 h) | RainViewer | alle 5 min |
| Wolken (Infrarot-Satellitenbild, weltweit) | EUMETSAT | alle 3 h |
| Windströmung in 10 m Höhe, animiert | NOAA GFS (1°-Gitter) | Modelllauf alle 6 h, stündlich die passende Vorhersagestunde |
| Wetter an einem Punkt mit 12-h-Vorschau | Open-Meteo | beim Auswählen, höchstens alle 10 min |
| Polarlicht-Vorhersage | NOAA SWPC | alle 10 min |
| Schiffe | Digitraffic Marine (Ostsee, ohne Schlüssel), AISStream weltweit (Schlüssel nötig) | jede Minute bzw. laufend |
| Züge Finnland live | Digitraffic (Fintraffic, CC BY 4.0) | alle 15 s |
| Flugroute und Flugzeugfoto der Auswahl | adsbdb, airport-data.com | beim Auswählen, Route 12 h gespeichert |
| Flughäfen mit Flugwetter (METAR, VFR/IFR) | aviationweather.gov | alle 10 min |
| Tropenstürme mit Zugbahn und Unsicherheitskegel | GDACS | alle 30 min |
| Vulkane, aktive aus dem Wochenbericht hervorgehoben | Smithsonian GVP / USGS | Verzeichnis wöchentlich, Bericht alle 6 h |
| Tsunami-Meldungen | NOAA NTWC und PTWC | alle 5 min |
| Wetterwarnungen für Deutschland als Flächen (Stufe 1–4, auch Küste und Binnenseen) | Deutscher Wetterdienst (Geoserver) | alle 5 min |
| Warnungen des Bevölkerungsschutzes: MoWaS, KATWARN, BIWAPP, Hochwasser, Polizei | NINA (BBK, warnung.bund.de) | alle 3 min |
| Niederschlagsradar Deutschland und Nachbarländer, 1 km | Deutscher Wetterdienst | alle 5 min |
| Sonnensystem beim Herauszoomen: Sonne, Planeten mit Oberfläche, Achse, Drehung und Sonnenlicht, Saturnringe, Mond, Zwergplaneten mit Bahnen; 4 Jupiter- und 8 Saturnmonde mit Schatten auf dem Planeten (Monde: Horizons, täglich) | NASA/JPL-Ephemeriden 1950–2100 (Horizons, einmal geladen), Texturen Solar System Scope (CC BY 4.0), Cesium für Erde und Mond | im Browser gerechnet |
| Rund 18.000 Asteroiden (gefährliche, Hauptgürtel, Trojaner, Transneptun-Objekte) und 610 periodische Kometen | NASA/JPL Small-Body Database; Bahnen per Mehrkörper-Rechnung im Browser, das ausgewählte Objekt exakt aus Horizons | Bahnelemente monatlich |
| 14 Raumsonden (Voyager, JWST, Parker, Juno, Europa Clipper …) | NASA/JPL Horizons | täglich, ein Jahr im Voraus |
| Sonne mit aktuellem Bild (Sichtbar/Sonnenflecken, UV 19,3 / 30,4 / 17,1 nm) auf der Seite zur Erde | NASA SDO | alle 15 min |
| Aktive Regionen (Sonnenflecken) mit Klasse und Flares, Röntgenfluss und Flares | NOAA SWPC | alle 5 min |
| Koronale Massenauswürfe als Kegel, mit Ankunftsvorhersage für Erde und Sonden | NASA DONKI (WSA-Enlil) | stündlich |
| Weltraumwetter auf der Erde: Polarlichtzone nach Kp (anklickbar, mit Einordnung), Kurzwellen-Funkausfall (D-RAP), Strahlung an den Polen | NOAA SWPC | alle 5 min |
| Blitze (Europa, Afrika, Atlantik) | EUMETSAT MTG Lightning Imager | alle 5 min |
| Meeresströmung an der Oberfläche, animiert | NOAA CoastWatch (1°-Gitter) | täglich |
| Satellitenkarten: Echtfarben, Nachtlichter, Meerestemperatur, Schnee, Aerosol, Bodentemperatur | NASA GIBS | täglich |
| Luftqualität, UV-Index und Pollen am Wetterpunkt | Open-Meteo (Copernicus CAMS) | mit dem Punktwetter |
| Seegang, Dünung und Wassertemperatur am Wetterpunkt (nur auf See) | Open-Meteo Marine | mit dem Punktwetter |
| SIGMETs weltweit (Gewitter, Turbulenz, Vereisung, Vulkanasche …) | aviationweather.gov (NOAA AWC) | alle 5 min |
| Seewarnungen (NAVAREA IV/XII, HYDROLANT, HYDROPAC, HYDROARC) mit Raketen-Sperrgebieten, Schießgebieten, Minen | NGA Maritime Safety Information | alle 30 min (Rückfall: Tagesübersicht) |
| Piraterie und Überfälle auf Schiffe (ASAM, 12 Monate) | NGA Maritime Safety Information | alle 12 h |
| Feuerkugeln (helle Meteore) seit 1988 mit Energie, Höhe, Geschwindigkeit und Flugrichtung | NASA/JPL CNEOS | alle 6 h (Quelle meldet mit Wochen Verzögerung) |
| Nahe Asteroiden-Vorbeiflüge an der Erde (7 Tage zurück bis 60 voraus, unter 0,05 AE) im Sonnensystem, für jeden gewählten Asteroiden der nächste Vorbeiflug bis 2200 | NASA/JPL SBDB Close-Approach Data | alle 3 h |
| Satelliten-Annäherungen (die 30 kritischsten Begegnungen) | CelesTrak SOCRATES | neuer Lauf etwa alle 14 h, Prüfung stündlich |
| Wiedereintritte von Satelliten und Raketenstufen mit Zeitfenster und Bodenspur | Space-Track TIP (Konto), sonst CelesTrak | stündlich, kurz vor einem Eintritt alle 10 min; ohne Konto alle 6 h |
| Autobahn: Staus, Unfälle, Sperrungen, Baustellen | Die Autobahn GmbH des Bundes | alle 10 min |
| Lawinenwarnungen Europa (Gefahrenstufe je Kleinregion, Bericht beim Anklicken) | Lawinenwarndienste der EAWS über avalanche.report, Grenzen von EAWS Regions | alle 30 min (Berichte meist um 17 Uhr für den Folgetag) |
| Radioaktivität (Ortsdosisleistung) | BfS-ODL-Messnetz (Deutschland, ~1.700 Sonden) und EURDEP (Europa, ~3.300 Stationen, über das BfS) | alle 15 min |
| Pegelstände an Bundeswasserstraßen mit Hochwasser- und Sturmflut-Einordnung | PEGELONLINE (WSV) | alle 10 min |
| Länderfarben: Day-Ahead-Strompreis je Land (Tagesmittel, Min/Max, 30 Tage Verlauf) | energy-charts.info (Fraunhofer ISE) | ab 13 Uhr stündlich, bis die Preise für morgen da sind; erster Aufbau ca. 22 min |
| Länderfarben: Füllstand der Gasspeicher mit Trend und Vorjahresvergleich | GIE AGSI+ (Schlüssel nötig) | alle 3 h |
| Nachrichtentisch: aktuelle Meldungen am Ort des Geschehens (Überschrift, Anriss, Link; mehrere Quellen gebündelt; Live-Objekte in der Nähe zum Anklicken) | tagesschau-API, DW, DER SPIEGEL, BBC News, Al Jazeera, France 24, NPR, The Guardian (RSS); Orte: GeoNames (CC BY 4.0), CIA World Factbook. Nur private, nicht-kommerzielle Nutzung | alle 10 min, nur wenn eingeschaltet |
| Internet-Ausfälle je Land (48 h), auch als Länderfarbe | IODA (Georgia Tech); mit Token zusätzlich Cloudflare Radar (Ursachen, CC BY-NC 4.0) | alle 10 min (Cloudflare 15 min) |

Bedienung mit der Maus: Ziehen dreht, Rechtsziehen oder Mausrad zoomt, Strg + Ziehen neigt, **linke und rechte Maustaste zusammen verschieben die Ansicht** parallel zum Bildschirm – im Sonnensystem wandert dabei auch der Drehpunkt mit (Fokus „frei“). Die Geste bleibt ein Verschieben, bis beide Tasten wieder losgelassen sind; danach gelten links und rechts wie gewohnt.

Eine gewählte Webcam zeigt ihr aktuelles Bild zusätzlich als Tafel in der 3D-Szene, mit Linien zum Kamerastandort; wo die Blickrichtung bekannt ist (foto-webcam.eu), steht die Tafel in Blickrichtung und die Linien bilden den Blickkegel. Das Bild läuft dafür über den eigenen Server (`/api/webcams/image`, nur für bekannte Kameras), weil WebGL fremde Bilder ohne CORS-Freigabe nicht als Textur nutzen darf.

Dazu kommen sechs Bildmodi (Normal, Nachtsicht, FLIR, Wärmebild, Röhre, Noir), ein HUD mit Kompass, Zielerfassung, eine Kontaktliste im 250-km-Umkreis, Verfolgen, Cockpitsicht für Flugzeuge, Wetter am Ort jeder Auswahl (Rechtsklick auf den Globus oder `W` für einen beliebigen Punkt), Google Street View am Ort der Auswahl (Knopf im Infofenster) oder an der Bildmitte (`S`, öffnet Google Maps in einem neuen Tab), die Suche nach Ort, Koordinaten, Flug, Satellit oder Kamera und ein teilbarer Link zur aktuellen Ansicht. Die Tastenkürzel zeigt die Taste `?`.

Oben rechts öffnet **Werkzeuge** alle Werkzeuge und die fertigen **Ansichten**: Standard, Lage (Militär, Front, Luftalarm, GPS-Störungen, Kampfmeldungen, Gefahren, Bevölkerungsschutz), Luftfahrt, Wetter (mit DWD-Radar und -Warnungen), Wirtschaft (Handelsnetz, Meerengen, Seekabel, Stromflüsse, Nachtlichter) und Nur Globus. Unter den Ebenen färbt **Länderfarben** die Länder nach einer Kennzahl (Militärausgaben, Wirtschaft, Abhängigkeit, Sanktionen). Eine Ansicht schaltet die passenden Ebenen ein und alle anderen aus.

Werkzeuge:

| Taste | Werkzeug |
| --- | --- |
| `Z` | **Zeitreise**: zurückspulen und abspielen (1× bis 900×). Flüge, Militär und Schiffe kommen aus der Aufzeichnung des Servers und werden zwischen zwei Schnappschüssen weich weitergerechnet; Satelliten, Erdbeben, Brände, Wolken und die Tag/Nacht-Grenze folgen dem Zeitpunkt. |
| `G` | **Tour**: fliegt nacheinander das stärkste Beben, Notfälle in der Luft, den nächsten Raketenstart, Tropenstürme, Tsunami-Warnungen, Unwetter (DWD ab Stufe 3) und Gefahren des Bevölkerungsschutzes in Deutschland, ausbrechende Vulkane, die ISS, den stärksten Brand und das schnellste Flugzeug an und kreist dort. Jede Eingabe beendet sie. |
| `O` | **Sonnensystem**: Draufsicht bis zur Saturnbahn – oder einfach weit herauszoomen; ab etwa 30.000 km erscheint das Sonnensystem, ab 60.000 km hängt die Kamera an ihm statt an der sich drehenden Erde. Ein Klick auf Planet, Asteroid, Komet oder Sonde legt den Fokus darauf und fliegt hin, **Frei** löst den Fokus, **Zur Erde** kehrt zurück. Zeitraffer bis ein Jahr pro Sekunde; in Erdnähe läuft die Uhr wieder zur echten Zeit. In Erdnähe wird nichts geladen und nichts gerechnet. |
| `M` | **Messen**: Punkte anklicken, dazwischen Großkreisstrecken mit Länge und Kurs; Rechtsklick nimmt den letzten Punkt zurück. |
| `B` | **Militär & Konflikte**: Militärflüge nach Herkunftsland (aus der ICAO-Adresse) und Art (Tanker, Transport, Aufklärung, Hubschrauber, …) – ein Klick auf eine Art oder „nur dieses Land“ filtert auch den Globus, die Symbole tragen die Farbe ihrer Art. Frontverlauf in der Ukraine mit Zeitachse seit April 2022 (wochenweise abspielen) und Diagramm der besetzten Fläche. Die Orte mit den meisten Kampfmeldungen (GDELT, mit Konto auch ACLED). Vier Reiter: **Luft** (Militärflüge, Kreisflüge, GPS-Störungen), **Ukraine** (Luftalarm, Front mit Zeitachse, Brände an der Front), **Kämpfe**, **Rüstung** (Militärausgaben als Länderfarben mit Verlauf, Waffenhandel nach UN Comtrade, Stützpunkte, Marineschiffe). |
| `E` | **Wirtschaft & Handel**: Land wählen (Liste oder Klick auf den Globus) – Bögen zu den größten Abnehmern (grün) und Lieferanten (blau), aus UN Comtrade in US-Dollar (bis zu zwölf Partner, neuestes Jahr) oder wahlweise aus dem Factbook, Balken mit Anteilen, Export- und Importgüter, die Länder, für die es selbst ein Haupthandelspartner ist. Ohne Auswahl die Drehkreuze des Welthandels; das „Weltnetz“ verbindet jedes Land mit seinem wichtigsten Exportmarkt. Wahlweise nur eine Warengruppe (Erdgas, Rohöl, Getreide, Mikrochips, Waffen …) und der Verlauf mit einem Partner über zehn Jahre. Reiter **Länder**: Länderfarben für BIP, Wachstum, Inflation, Exportquote, Abhängigkeit von China, USA, Russland oder Deutschland, Sanktionen. Reiter **Wege & Energie**: Meerengen mit Vorjahresvergleich, Unterseekabel und Pipelines, Stromflüsse in Europa. |
| `S` | **Street View**: öffnet Google Street View an der Bildmitte in Blickrichtung der Kamera in einem neuen Tab. Für ein gewähltes Objekt oder einen Rechtsklick-Punkt steht im Infofenster der Knopf **STREET VIEW ↗**. Nur ein Link auf Google Maps – kein Schlüssel, keine Kosten; gibt es dort keine Aufnahme, zeigt Google die Karte. |
| `P` | **Nachrichten**: alle verorteten Meldungen als Liste (wichtigste oder neueste zuerst), Suche und Themenfilter (Katastrophe, Konflikt, Verkehr, Wirtschaft, Politik …), der auch die Pins auf dem Globus filtert. Ein Klick fliegt zur Meldung und öffnet die Infoleiste mit den Originalberichten und den Live-Objekten in der Nähe; ↗ öffnet den Bericht direkt. Öffnen schaltet die Ebene „Nachrichten“ ein. |
| `A` | **Alarme**: Beben ab einer Magnitude, Notfall-Squawk, beobachtete Rufzeichen, Raketenstarts, Tsunami-Warnungen, DWD-Warnungen ab einer Stufe, NINA-Meldungen mit hoher Gefahr, neue Stürme und Ausbrüche, neue Kampfgebiete, Militärflüge bestimmter Länder oder Arten (etwa Tanker, Aufklärer), auf Wunsch nur im gerade sichtbaren Ausschnitt. Auf Wunsch mit Systembenachrichtigung oder sofortigem Hinfliegen. |

**Sprache:** Die Oberfläche gibt es auf Deutsch und Englisch. Umschalten mit dem Knopf **EN**/**DE** oben rechts, unter **Werkzeuge → Sprache** oder im Kopf des Einrichtungsassistenten. Die Wahl steht im Cookie `wb-lang`; ohne Wahl gilt die Sprache des Browsers. Texte aus den Quellen selbst (DWD- und NINA-Warnungen, Autobahn-Meldungen, Schlagzeilen) bleiben in ihrer Originalsprache.

Bei Satelliten berechnet die Infoleiste die Überflüge der nächsten vier Tage für den eigenen Standort oder die Bildmitte, mit Hinweis, wann sie mit bloßem Auge sichtbar sind. Der gewählte Satellit zeigt außerdem Bodenspur und Sichtbereich. Aus großer Höhe kann statt einzelner Flugzeuge eine Dichtekarte erscheinen (Schalter unter den Militärflügen).

## Schlüssel (alle optional)

Am einfachsten mit dem **Einrichtungsassistenten**: http://127.0.0.1:4848/setup, im Globus unter „Werkzeuge → Einrichtung“ oder ohne Browser mit `npm run setup`. Er führt Dienst für Dienst durch, verlinkt die Seiten zum Anlegen von Konto und Schlüssel, erklärt die Schritte, prüft die Zugangsdaten mit einem echten Abruf beim Anbieter und schreibt sie in die `.env` (die vorige Fassung bleibt als `.env.bak`). Gespeicherte Geheimnisse zeigt er nie wieder an, nur die letzten vier Zeichen. Die neuen Werte wirken sofort, auch die Schiffsverbindung baut sich mit neuem Schlüssel neu auf; Cesium- und Google-Schlüssel beim nächsten Laden des Globus.

Zum Schutz antwortet der Assistent nur unter `localhost`/`127.0.0.1` und speichert nur von der eigenen Seite aus (keine fremde Webseite kann Schlüssel eintragen). Ist `ALLOWED_HOSTS` gesetzt, läuft die App womöglich im Heimnetz – dann speichert er im Browser nicht mehr; `npm run setup` geht weiterhin. `SETUP=off` schaltet ihn ab, `SETUP=on` erlaubt das Speichern trotz `ALLOWED_HOSTS`.

Von Hand: `.env.example` nach `.env` kopieren und eintragen, danach den Server neu starten. Ein `$` im Wert muss als `\$` geschrieben werden, sonst ersetzt Next.js es.

| Variable | Schaltet frei |
| --- | --- |
| `OPENSKY_CLIENT_ID`, `OPENSKY_CLIENT_SECRET` | weltweite Flüge alle 2 statt alle 20 Minuten |
| `WINDY_API_KEY` | Webcams weltweit |
| `TRAFIKVERKET_API_KEY` | Straßenkameras in Schweden |
| `ACLED_EMAIL`, `ACLED_PASSWORD` | geprüfte Konfliktereignisse (ACLED, nicht-kommerziell) |
| `COMTRADE_API_KEY` | mehr Abrufe bei UN Comtrade (ohne Schlüssel: öffentliche Vorschau) |
| `NASA_API_KEY` | Sonnenstürme (DONKI) ohne die Grenzen des öffentlichen DEMO_KEY |
| `AISSTREAM_API_KEY` | Schiffe weltweit (ohne Schlüssel nur die Ostsee um Finnland über Digitraffic) |
| `SPACETRACK_USER`, `SPACETRACK_PASSWORD` | amtliche Wiedereintrittsvorhersagen (Space-Track TIP); ohne Konto grobe Schätzungen von CelesTrak |
| `CLOUDFLARE_API_TOKEN` | Ursachen von Internet-Ausfällen (Cloudflare Radar, nicht-kommerziell); ohne Token nur IODA |
| `GIE_API_KEY` | Länderfarben „Füllstand der Gasspeicher“ (GIE AGSI+) |
| `CESIUM_ION_TOKEN` | Geländemodell und fotorealistische 3D-Städte |
| `GOOGLE_MAPS_API_KEY` | 3D-Städte direkt bei Google statt über Cesium ion |
| `ALLOWED_HOSTS` | weitere Hostnamen, wenn die App im LAN geöffnet wird |
| `HISTORY_HOURS` | wie viele Stunden die Zeitreise aufbewahrt (Standard 24) |
| `HISTORY=off` | schaltet die Aufzeichnung für die Zeitreise ab |
| `SETUP=off` / `SETUP=on` | Einrichtungsassistent abschalten / Speichern trotz `ALLOWED_HOSTS` erlauben |

Die Schlüssel für Cesium ion und Google gehen an den Browser, weil er die Kacheln selbst lädt. Alle anderen bleiben auf dem Server.

Die Zeitreise braucht keinen Schlüssel: Solange der Server läuft, legt er alle 5 bis 20 Minuten einen Schnappschuss unter `data/history` ab (je etwa 250 kB, bei 24 Stunden also höchstens 20 bis 70 MB). Ältere werden gelöscht.

## Aufbau

```
app/
  page.tsx               liest die Konfiguration und rendert die Oberfläche
  setup/page.tsx         Einrichtungsassistent (/setup)
  api/[...path]/route.ts alle Daten-Endpunkte (/api/…)
  api/setup/route.ts     Status, Prüfung und Speichern der Zugänge
components/              React-Oberfläche: Leisten, HUD, Suche, Infoleiste, Setup.tsx
lib/globe/               Cesium-Engine: Viewer, Ebenen, Bildmodi, Verfolgung, Werkzeuge
lib/server/              Abruf der Quellen mit Zwischenspeicher und Drosselung
lib/setup/               Zugänge (catalog.js), .env lesen/schreiben, Prüfungen, Zugriffsschutz
scripts/                 Cesium kopieren, Quellen prüfen, Einrichtung im Terminal
public/textures/         Planeten- und Sonnentexturen (Solar System Scope, CC BY 4.0)
public/workers/          Mehrkörper-Rechnung für Asteroiden und Kometen (Web Worker, am Bundler vorbei)
```

Vier Dinge, die man wissen sollte, bevor man etwas ändert:

- **Cesium läuft am Bundler vorbei.** Es wird als fertiges Skript aus `public/cesium` geladen (`lib/globe/loadCesium.ts`), weil es eigene Worker und Assets mitbringt. Die Module unter `lib/globe/` lesen `window.Cesium` beim Laden und dürfen deshalb nur dynamisch importiert werden, nachdem das Skript da ist. Konstanten, die React direkt braucht, stehen in `lib/globe/constants.js`.
- **Die Engine meldet an React, nicht umgekehrt.** `lib/globe/engine.js` baut den Viewer und bietet Methoden wie `setMode` oder `goTo`; Auswahl, Tooltip und Radarzustand kommen über Rückrufe (`EngineUi` in `components/types.ts`) zurück. Werte, die sich pro Bild ändern (Cockpit), gehen an React vorbei direkt ins DOM.
- **Der Server schont die Quellen.** Jede Quelle hat einen Zwischenspeicher, die Flugdienste zusätzlich eine Warteschlange mit Mindestabstand und Tagesbudget (`lib/server/flights.js`). Der Zustand hängt an `globalThis`, damit er Neuladen im Entwicklungsmodus übersteht.

- **Texte sind zweisprachig.** Im Browser `tr('Deutsch', 'English')` aus `lib/i18n.js` (die Sprache steht beim Laden fest, Umschalten lädt neu). Auf dem Server `L('Deutsch', 'English')` aus `lib/i18n-core.js`: Das ergibt einen markierten String mit beiden Fassungen, damit Zwischenspeicher sprachneutral bleiben; `json()` im Route Handler löst die Marken erst beim Antworten in die Sprache der Anfrage auf. Markierte Strings nie zerschneiden oder vergleichen.

Eine neue Ebene besteht aus einer Abruffunktion in `lib/server/`, einem Fall im Route Handler, einem Modul in `lib/globe/layers/` mit denselben Methoden wie die vorhandenen (`start`, `stop`, `tick`, `setVisible`, `info`, `objects`, `search`) und einem Eintrag in `engine.js`, `components/types.ts` und `components/panels.tsx`.

## Grenzen

- Die weltweiten Flugpositionen sind bis zu 20 Minuten alt und werden geradlinig hochgerechnet. Genau wird es erst beim Heranzoomen, wenn die Daten für den Bildausschnitt dazukommen.
- Die freien Flugdienste drosseln. Sind sie erschöpft, zeigt die Quellenanzeige unten rechts das in Rot; die Anzeige läuft mit den letzten Daten weiter.
- Die Anbindung an das OpenSky-Konto ist nach Dokumentation gebaut, aber ohne echten Schlüssel nicht erprobt.
- Das Wolkenbild ist ein Infrarotbild: Es zeigt Wolken auch nachts, tiefe Wolken und Nebel sind darin aber kaum wärmer als der Boden und fehlen oft. Kalte Schnee- und Eisflächen erscheinen dagegen leicht wolkig.
- Der Wind ist eine Modellvorhersage für 10 m über Grund, zwischen den Gitterpunkten (1°, etwa 110 km) interpoliert. Die Animation zeichnet in jedem Bild eine Textur neu und kostet auf schwachen Rechnern spürbar Bildrate; sie ist deshalb standardmäßig aus.
- Symbole hinter dem Erdhorizont blendet die App selbst aus, weil manche Grafikkarten sie sonst durch den Globus hindurch zeichnen.
- Flugrouten gehören bei adsbdb zum Rufzeichen, nicht zum einzelnen Flug, und werden von Freiwilligen gepflegt; bei Charter- und Sonderflügen können sie falsch sein. Fotos gibt es nicht für jedes Flugzeug.
- Die Zeitreise kennt nur, was der Server aufgezeichnet hat: Sie beginnt mit dem ersten Start und hat Lücken, solange er nicht lief. Ohne OpenSky-Konto liegen die weltweiten Schnappschüsse 20 Minuten auseinander; dazwischen wird geradlinig gemittelt. Radar, Wind und Webcams bleiben in der Zeitreise live.
- Die Autobahn GmbH und die meisten Landesverkehrszentralen geben seit 2022 keine Kamerabilder mehr heraus; deutsche Kameras kommen deshalb vor allem von foto-webcam.eu (Alpen und Voralpen) und, mit Schlüssel, von Windy. Die Bilder von foto-webcam.eu sind urheberrechtlich geschützt: Die App zeigt sie nur mit Nennung und Link zur Kameraseite. Wer WUW öffentlich betreibt, sollte vorher beim Betreiber um Zustimmung bitten.
- Militärflüge zeigt die App nur, wenn sie ADS-B senden. Kampfeinsätze, Bomber und Aufklärung über Kriegsgebieten fliegen meist ohne; zu sehen sind vor allem Transporte, Tanker, Hubschrauber und Übungsflüge. Die Art ist grob aus dem Typcode geschätzt.
- Der Frontverlauf stammt von DeepStateMap, einem ukrainischen OSINT-Projekt. Er hinkt der Lage oft einige Tage hinterher; übernommen werden nur die Gebiete im Kriegsgebiet, nicht die politischen Kennzeichnungen der Karte. Für andere Kriege (Sudan, Myanmar, Sahel, Nahost) gibt es keine offenen Frontlinien-Daten.
- Kampfmeldungen erkennt GDELT automatisch in Nachrichtenartikeln. Das ist ungeprüft und verrauscht. Ein Ort zählt erst ab zwei Artikeln, reine Gewalttaten ab vier. Hauptstädte, in denen oft nur über einen Krieg berichtet oder verhandelt wird, bleiben nur, wenn im Land anderswo mindestens fünf Kampfmeldungen vorliegen oder ein Drittel der Meldungen Angriffe vor Ort beschreibt. Geprüfte Daten liefert ACLED – mit einigen Tagen Verzug und nur mit Konto.
- Das Frontarchiv lädt beim ersten Öffnen im Hintergrund einen Stand je Monat (etwa 55 Abrufe im Abstand einiger Sekunden) und speichert sie unter `data/cache/deepstate` (etwa 10 MB). Ältere Stände (2022/23) unterscheiden die seit 2014 besetzten Gebiete nicht immer sauber.
- UN Comtrade enthält nur Warenhandel, keine Dienstleistungen. Nicht jedes Land meldet (Russland etwa seit 2022 nicht); dann gelten die Factbook-Angaben. Flaggen kommen von flagcdn.com.
- Die CIA hat das World Factbook im Februar 2026 eingestellt. WUW nutzt den gemeinfreien Abzug der letzten Ausgabe (github.com/factbook/factbook.json); die Handelspartner beziehen sich auf 2023, BIP und Handelsvolumen meist auf 2024. Das Factbook nennt je Land nur die fünf größten Abnehmer und Lieferanten mit ihrem Anteil – kleinere Partner und Warenströme zwischen zwei bestimmten Ländern in Dollar fehlen.
- GPS-Störungen sind aus den Genauigkeitsangaben der Flugzeuge geschätzt (NACp schlechter als 185 m oder gemeldeter GPS-Ausfall, ab drei Flugzeugen je Feld). Die Karte füllt sich nur dort, wo WUW Flugdaten abfragt: im Bildausschnitt und bei einem langsamen Rundgang über 17 bekannte Störgebiete, solange die Ebene an ist. Gefälschte Positionen (Spoofing) erkennt das Verfahren nur teilweise.
- Kreisflüge erkennt der Server aus den minütlichen Positionen der Militärliste; er braucht dafür etwa 20 Minuten, solange WUW offen ist.
- Wärmesignaturen nahe der Front sind nicht immer Beschuss – Feld- und Waldbrände sehen für den Satelliten gleich aus, Wolken verdecken die Sicht.
- Militärausgaben fehlen für Länder, die nicht melden (etwa Nordkorea); Werte älter als sechs Jahre blendet die App aus. Waffenhandel nach UN Comtrade (HS 93) enthält Waffen und Munition, aber keine Kampfjets, Panzer oder Kriegsschiffe; manche Länder melden Rüstungsgüter gar nicht.
- Die Stützpunkte aus Wikidata sind unvollständig; geheime oder neue Anlagen fehlen. Marineschiffe sieht man nur, wenn sie AIS senden – im Einsatz schalten es viele ab.
- Die Partneranteile im Factbook gibt es nur für die fünf größten Partner; „Anteil Chinas am Import“ ist deshalb 0, wenn China nicht unter den fünf größten ist.
- Pipelines: Global Energy Monitor gibt die Verläufe nur über ein Formular heraus (kostenlos, CC BY 4.0). Wer die GeoJSON-Dateien des Gas- und Öl-Trackers unter `data/pipelines` ablegt, sieht sie zusammen mit den Unterseekabeln. Die Kabelverläufe von TeleGeography sind schematisch.
- Stromflüsse gibt es nur für die Länder, die energy-charts.info abdeckt; die Werte hinken einige Stunden hinterher. Die Schnittstelle drosselt, der erste Abruf dauert etwa 30 Sekunden.
- OpenSanctions, TeleGeography und ACLED erlauben die Nutzung nur nicht-kommerziell.
- Die Grundkarte „Google“ läuft über Cesium ion: Jeder Start und jeder Wechsel auf diese Karte zählt als Sitzung, im kostenlosen Tarif gibt es 1.000 im Monat. Klappt der Abruf nicht, schaltet WUW auf Esri zurück.
- Amtliche Luftbilder (Orthophotos) kommen von den offenen Diensten der Landesvermessungen und erscheinen ab etwa 40 km Höhe über Deutschland. Hamburg bietet keinen frei erreichbaren Dienst; Bayern gibt frei nur 40 cm heraus, die anderen Länder 20 cm, NRW und Bremen 10 cm. Die Bilder sind je nach Land ein bis drei Jahre alt, die Dienste sind teils langsam.
- Der Blitzsensor sitzt auf einem geostationären Satelliten über 0° Länge und sieht nur Europa, Afrika, den Atlantik und den Osten Südamerikas.
- Die Meeresströmung ist ein Tagesmittel aus Satellitenmessungen (meist zwei Tage alt), die Satellitenkarten der NASA zeigen den Vortag oder ein festes Jahr (Nachtlichter 2016). Sie sind grob (250 m bis 2,5 km je Bildpunkt) und blenden sich deshalb beim Heranzoomen aus – je nach Karte unterhalb von etwa 400 km (Echtfarben) bis 3.000 km Höhe – und beim Herauszoomen wieder ein.
- DWD-Warnungen gelten auf Gemeindeebene; der Dienst liefert die Flächen ohne Ortsnamen. Warnungen der Stufe 1 (im Winter oft Frost und Glätte fürs halbe Land) sind nur zart eingefärbt. NINA zeigt nur Meldungen mit Fläche; reine Hinweise ohne Gebiet fehlen. Das DWD-Radar reicht etwa 150 km über die Grenzen hinaus, außerhalb gilt das weltweite Regenradar.
- Sonnensystem, Bahnen: Die Planeten kommen 1950–2100 aus den JPL-Ephemeriden (Horizons, auf wenige hundert Kilometer genau), davor und danach aus den Näherungsformeln der NASA (Bogenminuten). Asteroiden und Kometen rechnet ein Web Worker (`public/workers/`) mit der Anziehung von Sonne und allen acht Planeten, symplektisch vierter Ordnung mit Relativitätskorrektur, ab ihrer Bahnepoche. Gegen JPL geprüft liegen sie nach 20 Jahren typisch 1.000–2.500 km daneben (Ceres 700 km, Icarus 1.900 km, Pluto 2.300 km); ohne Planeten wären es Millionen Kilometer. Größer bleiben die Abweichungen, wo JPL mehr rechnet als WUW: ausströmendes Gas bei Kometen (Halley nach 78 Jahren rund 1,5 Mio. km) und sehr enge Planeten-Vorbeiflüge mit Wärmeeffekten (Apophis nach 2029). Ein ausgewähltes Objekt folgt deshalb der exakten Bahn von Horizons. Der erste Abgleich aller Epochen dauert einige Sekunden, ein Sprung über 20 Jahre etwa zehn; solange zeigt die Leiste „holt auf“ und die Darstellung nutzt die Zweikörperrechnung. Außerhalb 1950–2100 wirkt nur die Sonne. Raumsonden gibt es nur, soweit Horizons ihre Bahn kennt (BepiColombo und Hera derzeit nur bis Anfang 2027).
- Sonnensystem, Darstellung: Planeten in echter Größe und Abplattung mit Achse und Drehung nach der IAU, Licht von der Sonne; Saturns Ringe mit dem Schatten des Planeten und umgekehrt der Schatten der Ringe auf Saturn. Die vier großen Jupitermonde und acht Saturnmonde (Mimas bis Iapetus) kommen ±15 Tage um heute exakt aus Horizons, außerhalb aus ihren heutigen Bahnelementen (über Monate auf einige Grad genau, weil sich die Monde gegenseitig stören). Ihre Schatten fallen auf den Planeten, und sie verdunkeln sich im Schatten des Planeten. Die Monde sind einfarbig; kleinere Monde fehlen, ebenso die Monde von Mars, Uranus und Neptun. Weit draußen blendet WUW die Symbole der Erd-Ebenen aus.
- Sonne: Die SDO-Bilder zeigen nur die Seite, die zur Erde zeigt; die Rückseite ist eine gleichmäßige Oberfläche. Aktive Regionen stehen an ihrem Ort von 0 Uhr UTC und werden mit der Sonnendrehung weitergerechnet. CMEs laufen mit gleichbleibender Geschwindigkeit nach außen (echte bremsen im Sonnenwind ab); ob sie die Erde treffen, kommt aus dem Modell WSA-Enlil der NASA, sonst aus Richtung und Öffnungswinkel grob geschätzt. Die Grenze der Polarlichtzone ist eine Faustformel nach Kp (geomagnetische Breite 66,5° − 2,05·Kp) um den magnetischen Dipolpol; gezeichnet ab Kp 4.
- Überflugzeiten gelten für die Bahndaten von CelesTrak; bei Bahnmanövern der ISS verschieben sie sich um einige Minuten.

## Lizenz und Quellen

MIT. Die Daten gehören den jeweiligen Anbietern; die Nennungen stehen in der App. adsb.fi, Windy und Open-Meteo (CC BY 4.0) verlangen eine sichtbare Quellenangabe mit Link – beim Umbau der Oberfläche bitte erhalten. Flugzeugfotos stammen von airport-data.com und tragen die Nennung unter dem Bild.

Das Windfeld liegt als GRIB2 vor; `lib/server/weather.js` enthält dafür einen kleinen Decoder (Breiten-/Längengitter, einfache und komplexe Packung mit räumlichen Differenzen), damit kein Java- oder C-Werkzeug nötig ist.
