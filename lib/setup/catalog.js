// Alle Zugänge, die WUW kennt – eine Liste für den Einrichtungsassistenten im Browser (/setup)
// und für die Terminal-Version (npm run setup). Neue Schlüssel nur hier eintragen.
//
// Feldtypen: secret (verdeckt, wird nie an den Browser zurückgegeben), text, email, number, select.
// public: der Wert geht ohnehin an den Browser (Kachelabrufe), ist also kein Server-Geheimnis.
// looks: grobe Formprüfung, nur für einen Hinweis – gespeichert wird trotzdem.
// Texte zweisprachig mit L(); wer den Katalog anzeigt, löst sie mit resolveDeep(STEPS, lang) auf.
import { L } from '../i18n-core.js';

const MAPS = L('Karten & 3D', 'Maps & 3D');
const TRAFFIC = L('Flüge & Schiffe', 'Flights & ships');
const CONFLICT = L('Konflikte & Handel', 'Conflict & trade');
const SPACE = L('Weltraum', 'Space');
const FREE = L('kostenlos', 'free');
const FREE_NC = L('kostenlos, nur nicht-kommerziell', 'free, non-commercial only');
const SIGNUP = L('Konto erstellen', 'Create account');
const API_KEY = L('API-Schlüssel', 'API key');
const PASSWORD = L('Passwort', 'Password');

export const STEPS = [
  {
    id: 'cesium',
    title: 'Cesium ion',
    group: MAPS,
    cost: L('kostenlos (nicht-kommerziell)', 'free (non-commercial)'),
    unlocks: L(
      'Weltweites Geländemodell, fotorealistische 3D-Städte und die Grundkarte „Google“ (Satellitenbilder).',
      'Worldwide terrain model, photorealistic 3D cities and the “Google” base map (satellite imagery).',
    ),
    links: [
      { label: SIGNUP, href: 'https://ion.cesium.com/signup' },
      { label: 'Access Tokens', href: 'https://ion.cesium.com/tokens' },
    ],
    how: [
      L('Kostenloses Community-Konto anlegen und anmelden.', 'Create a free Community account and sign in.'),
      L(
        'Unter „Access Tokens“ den „Default Token“ kopieren oder mit „Create token“ einen neuen anlegen (Standard-Rechte genügen).',
        'Under “Access Tokens”, copy the “Default Token” or create a new one with “Create token” (default scopes are enough).',
      ),
      L('Den langen Token (beginnt mit „eyJ“) hier einfügen.', 'Paste the long token (starts with “eyJ”) here.'),
    ],
    note: L(
      'Der Token geht an den Browser, weil der die Kacheln selbst lädt. Im kostenlosen Tarif gibt es 1.000 Sitzungen der Google-Karte im Monat.',
      'The token is sent to the browser because it loads the tiles itself. The free plan includes 1,000 Google map sessions per month.',
    ),
    fields: [{ key: 'CESIUM_ION_TOKEN', label: 'Access Token', type: 'secret', public: true, looks: '^eyJ[\\w-]+\\.[\\w-]+\\.[\\w-]+$' }],
  },
  {
    id: 'google',
    title: 'Google Maps Platform',
    group: MAPS,
    cost: L('nutzungsabhängig, Zahlungsmittel nötig', 'pay-as-you-go, payment method required'),
    unlocks: L(
      'Fotorealistische 3D-Städte direkt bei Google statt über Cesium ion. Mit Cesium-Token unnötig.',
      'Photorealistic 3D cities directly from Google instead of via Cesium ion. Not needed with a Cesium token.',
    ),
    links: [
      { label: L('Anleitung von Google', 'Google’s guide'), href: 'https://developers.google.com/maps/documentation/tile/get-api-key' },
      { label: L('Map Tiles API aktivieren', 'Enable Map Tiles API'), href: 'https://console.cloud.google.com/apis/library/tile.googleapis.com' },
      { label: L('Schlüssel anlegen', 'Create key'), href: 'https://console.cloud.google.com/google/maps-apis/credentials' },
    ],
    how: [
      L('In der Google Cloud Console ein Projekt anlegen und ein Rechnungskonto verknüpfen.', 'Create a project in the Google Cloud Console and link a billing account.'),
      L('„Map Tiles API“ aktivieren.', 'Enable the “Map Tiles API”.'),
      L('Unter „Keys & Credentials“ → „Create credentials“ → „API key“ einen Schlüssel anlegen.', 'Under “Keys & Credentials” → “Create credentials” → “API key”, create a key.'),
      L('Den Schlüssel auf die Map Tiles API und die Website http://127.0.0.1:4848/* beschränken.', 'Restrict the key to the Map Tiles API and the website http://127.0.0.1:4848/*.'),
    ],
    note: L(
      'Der Schlüssel geht an den Browser. Google begrenzt auf 10.000 Abrufe des 3D-Tilesets am Tag; die Prüfung hier zählt als einer.',
      'The key is sent to the browser. Google limits the 3D tileset to 10,000 requests per day; the check here counts as one.',
    ),
    fields: [{ key: 'GOOGLE_MAPS_API_KEY', label: API_KEY, type: 'secret', public: true, looks: '^AIza[\\w-]{35}$' }],
  },
  {
    id: 'opensky',
    title: 'OpenSky Network',
    group: TRAFFIC,
    cost: FREE,
    unlocks: L(
      'Weltweite Flüge alle 2 statt alle 20 Minuten (4.000 statt 400 Abrufpunkte am Tag).',
      'Worldwide flights every 2 instead of every 20 minutes (4,000 instead of 400 API credits per day).',
    ),
    links: [
      { label: SIGNUP, href: 'https://opensky-network.org/' },
      { label: L('API-Client anlegen', 'Create API client'), href: 'https://opensky-network.org/my-opensky/account' },
      { label: L('Doku', 'Docs'), href: 'https://openskynetwork.github.io/opensky-api/rest.html#authentication' },
    ],
    how: [
      L('Auf opensky-network.org oben rechts registrieren und anmelden.', 'On opensky-network.org, register (top right) and sign in.'),
      L('Auf der Kontoseite (Account) einen neuen API-Client anlegen.', 'On the Account page, create a new API client.'),
      L(
        'Client-ID und Client-Secret kopieren (stehen auch in der herunterladbaren credentials.json).',
        'Copy the client ID and client secret (also in the downloadable credentials.json).',
      ),
    ],
    fields: [
      { key: 'OPENSKY_CLIENT_ID', label: L('Client-ID', 'Client ID'), type: 'text' },
      { key: 'OPENSKY_CLIENT_SECRET', label: L('Client-Secret', 'Client secret'), type: 'secret' },
    ],
  },
  {
    id: 'aisstream',
    title: 'AISStream',
    group: TRAFFIC,
    cost: FREE,
    unlocks: L(
      'Live-Schiffe weltweit, dazu Marineschiffe nach Flaggenstaat. Ohne Schlüssel nur die Ostsee um Finnland (Digitraffic).',
      'Live ships worldwide, plus naval vessels by flag state. Without a key, only the Baltic Sea around Finland (Digitraffic).',
    ),
    links: [
      { label: L('Mit GitHub anmelden', 'Sign in with GitHub'), href: 'https://aisstream.io/authenticate' },
      { label: API_KEY, href: 'https://aisstream.io/apikeys' },
    ],
    how: [
      L('Auf aisstream.io mit einem GitHub-Konto anmelden.', 'Sign in on aisstream.io with a GitHub account.'),
      L('Unter „API Keys“ einen Schlüssel erzeugen und kopieren.', 'Under “API Keys”, generate a key and copy it.'),
    ],
    note: L(
      'AISStream erlaubt drei Verbindungen je Konto. Die Prüfung öffnet kurz eine eigene und kann bis zu einer Minute dauern.',
      'AISStream allows three connections per account. The check briefly opens one of its own and can take up to a minute.',
    ),
    fields: [{ key: 'AISSTREAM_API_KEY', label: API_KEY, type: 'secret', looks: '^[0-9a-f]{40}$' }],
  },
  {
    id: 'windy',
    title: 'Windy Webcams',
    group: 'Webcams',
    cost: L('kostenlos (Free-Tarif)', 'free (Free plan)'),
    unlocks: L('Beim Heranzoomen Webcams weltweit rund um die Bildmitte.', 'Webcams worldwide around the screen center when zoomed in.'),
    links: [
      { label: L('Anmelden & Schlüssel', 'Sign in & key'), href: 'https://api.windy.com/keys' },
      { label: L('Tarife', 'Plans'), href: 'https://api.windy.com/webcams' },
    ],
    how: [
      L('Auf api.windy.com/keys mit einem Windy-Konto anmelden (oder eins anlegen).', 'Sign in on api.windy.com/keys with a Windy account (or create one).'),
      L('Einen neuen Schlüssel für die „Webcams API“ erzeugen und kopieren.', 'Generate a new key for the “Webcams API” and copy it.'),
    ],
    note: L('Windy verlangt eine sichtbare Quellenangabe – die App zeigt sie an.', 'Windy requires visible attribution – the app shows it.'),
    fields: [{ key: 'WINDY_API_KEY', label: API_KEY, type: 'secret' }],
  },
  {
    id: 'trafikverket',
    title: 'Trafikverket',
    group: 'Webcams',
    cost: FREE,
    unlocks: L('Straßenkameras in Schweden.', 'Road cameras in Sweden.'),
    links: [{ label: L('Konto & Schlüssel', 'Account & key'), href: 'https://data.trafikverket.se/' }],
    how: [
      L('Auf data.trafikverket.se registrieren („Registrera“) und die E-Mail bestätigen.', 'Register on data.trafikverket.se (“Registrera”) and confirm the email.'),
      L(
        'Nach der Anmeldung unter „Mina sidor“ einen API-Schlüssel (authentication key) erzeugen und kopieren.',
        'After signing in, generate an API key (authentication key) under “Mina sidor” and copy it.',
      ),
    ],
    fields: [{ key: 'TRAFIKVERKET_API_KEY', label: API_KEY, type: 'secret', looks: '^[\\w-]{16,}$' }],
  },
  {
    id: 'acled',
    title: 'ACLED',
    group: CONFLICT,
    cost: FREE_NC,
    unlocks: L('Geprüfte Konfliktereignisse der letzten drei Wochen mit Todeszahlen.', 'Verified conflict events from the last three weeks, with fatality counts.'),
    links: [
      { label: SIGNUP, href: 'https://acleddata.com/register/' },
      { label: L('Zugangsstufen (FAQ)', 'Access levels (FAQ)'), href: 'https://acleddata.com/myacled-faqs' },
      { label: L('API-Anleitung', 'API guide'), href: 'https://acleddata.com/api-documentation/getting-started' },
    ],
    how: [
      L(
        'Ein myACLED-Konto anlegen – möglichst mit einer Adresse der eigenen Hochschule oder Einrichtung: Danach richtet sich die Zugangsstufe.',
        'Create a myACLED account – ideally with an address from your university or organization: the access level depends on it.',
      ),
      L(
        'Mit allgemeinen Adressen (Gmail usw.) gibt es nur „Open“ – das enthält keinen API-Zugang. Dann bei ACLED höheren Zugang beantragen.',
        'Generic addresses (Gmail etc.) only get “Open”, which has no API access. In that case, request a higher access level from ACLED.',
      ),
      L('Hier die Anmeldedaten des Kontos eintragen; einen eigenen Schlüssel gibt es nicht.', 'Enter the account’s sign-in details here; there is no separate key.'),
    ],
    note: L(
      'Klappt die Anmeldung, die Zugangsstufe reicht aber nicht, meldet ACLED „HTTP 403“. Die Prüfung zeigt das an.',
      'If sign-in works but the access level is not sufficient, ACLED returns “HTTP 403”. The check shows this.',
    ),
    fields: [
      { key: 'ACLED_EMAIL', label: L('E-Mail', 'Email'), type: 'email' },
      { key: 'ACLED_PASSWORD', label: PASSWORD, type: 'secret' },
    ],
  },
  {
    id: 'comtrade',
    title: 'UN Comtrade',
    group: CONFLICT,
    cost: FREE,
    unlocks: L(
      'Mehr Abrufe der Handelsdaten. Ohne Schlüssel nutzt WUW die öffentliche Vorschau.',
      'More trade data requests. Without a key, WUW uses the public preview.',
    ),
    links: [
      { label: SIGNUP, href: 'https://comtradeplus.un.org/' },
      { label: L('Mein API-Portal', 'My API portal'), href: 'https://comtradeplus.un.org/MyComtrade/APIPortal' },
      { label: L('API-Doku', 'API docs'), href: 'https://comtrade.un.org/ApiDocs' },
    ],
    how: [
      L('Auf comtradeplus.un.org anmelden bzw. ein Konto anlegen.', 'Sign in on comtradeplus.un.org or create an account.'),
      L('Im „API-Portal“ das kostenlose Produkt („comtrade – v1“) abonnieren.', 'In the “API Portal”, subscribe to the free product (“comtrade – v1”).'),
      L('Den „Primary key“ des Abonnements kopieren.', 'Copy the subscription’s “Primary key”.'),
    ],
    fields: [{ key: 'COMTRADE_API_KEY', label: 'Subscription Key', type: 'secret', looks: '^[0-9a-f]{32}$' }],
  },
  {
    id: 'cloudflare',
    title: 'Cloudflare Radar',
    group: CONFLICT,
    cost: FREE_NC,
    unlocks: L(
      'Ursache und Beschreibung von Internet-Ausfällen (Stromausfall, staatliche Abschaltung, Kabelschaden …) und erkannte Verkehrseinbrüche. Ohne Token zeigt die Ebene nur IODA.',
      'Cause and description of internet outages (power outage, government shutdown, cable cut …) and detected traffic anomalies. Without a token, the layer shows IODA only.',
    ),
    links: [
      { label: SIGNUP, href: 'https://dash.cloudflare.com/sign-up' },
      { label: L('API-Token anlegen', 'Create API token'), href: 'https://dash.cloudflare.com/profile/api-tokens' },
      { label: L('Anleitung', 'Guide'), href: 'https://developers.cloudflare.com/radar/get-started/first-request/' },
    ],
    how: [
      L(
        'Kostenloses Cloudflare-Konto anlegen und anmelden (eine eigene Website ist nicht nötig).',
        'Create a free Cloudflare account and sign in (you don’t need your own website).',
      ),
      L(
        'Unter „Mein Profil“ → „API-Token“ → „Token erstellen“ → „Benutzerdefiniertes Token“ wählen.',
        'Under “My Profile” → “API Tokens” → “Create Token”, choose “Custom token”.',
      ),
      L('Berechtigung „Konto“ → „Radar“ → „Lesen“ hinzufügen und das Token erstellen.', 'Add the permission “Account” → “Radar” → “Read” and create the token.'),
      L('Das angezeigte Token kopieren – Cloudflare zeigt es nur einmal.', 'Copy the token shown – Cloudflare displays it only once.'),
    ],
    note: L(
      'Radar-Daten stehen unter CC BY-NC 4.0 (nur nicht-kommerziell, Quelle nennen).',
      'Radar data is licensed CC BY-NC 4.0 (non-commercial only, attribution required).',
    ),
    fields: [{ key: 'CLOUDFLARE_API_TOKEN', label: L('API-Token', 'API token'), type: 'secret' }],
  },
  {
    id: 'gie',
    title: L('GIE AGSI+ (Gasspeicher)', 'GIE AGSI+ (gas storage)'),
    group: CONFLICT,
    cost: FREE,
    unlocks: L(
      'Länderfarben „Füllstand der Gasspeicher“: Füllstand je Land in Europa mit Trend der letzten Woche und Vergleich zum Vorjahr.',
      'Country colors “Gas storage level”: fill level per country in Europe, with last week’s trend and a comparison with the previous year.',
    ),
    links: [
      { label: SIGNUP, href: 'https://agsi.gie.eu/account' },
      { label: L('API-Anleitung (PDF)', 'API guide (PDF)'), href: 'https://www.gie.eu/transparency-platform/GIE_API_documentation_v008.pdf' },
    ],
    how: [
      L(
        'Auf agsi.gie.eu oben rechts „Register“ wählen, Name und E-Mail eintragen und den Nutzungsbedingungen (Quellenangabe) zustimmen.',
        'On agsi.gie.eu, choose “Register” (top right), enter name and email and accept the terms of use (attribution).',
      ),
      L('Die E-Mail bestätigen und anmelden.', 'Confirm the email and sign in.'),
      L('Auf der Kontoseite (API) den API-Schlüssel kopieren.', 'Copy the API key from the account page (API).'),
    ],
    note: L(
      'GIE verlangt eine sichtbare Quellenangabe – die App nennt „GIE AGSI+“. Erlaubt sind 60 Abrufe pro Minute; WUW braucht etwa 45 Abrufe alle drei Stunden. Die Prüfung erkennt einen falschen Schlüssel nicht immer sicher.',
      'GIE requires visible attribution – the app shows “GIE AGSI+”. 60 requests per minute are allowed; WUW needs about 45 requests every three hours. The check does not always reliably detect a wrong key.',
    ),
    fields: [{ key: 'GIE_API_KEY', label: API_KEY, type: 'secret' }],
  },
  {
    id: 'nasa',
    title: 'NASA API',
    group: SPACE,
    cost: FREE,
    unlocks: L(
      'Sonnenstürme (DONKI) ohne die Grenzen des öffentlichen DEMO_KEY (30 Abrufe pro Stunde).',
      'Solar storms (DONKI) without the limits of the public DEMO_KEY (30 requests per hour).',
    ),
    links: [{ label: L('Schlüssel anfordern', 'Request key'), href: 'https://api.nasa.gov/' }],
    how: [
      L('Auf api.nasa.gov unter „Generate API Key“ Name und E-Mail eintragen.', 'On api.nasa.gov, enter name and email under “Generate API Key”.'),
      L('Der Schlüssel erscheint sofort und kommt zusätzlich per E-Mail.', 'The key appears immediately and is also sent by email.'),
    ],
    note: L(
      'Für den stündlichen Abruf reicht auch der DEMO_KEY – der Schlüssel ist eher für viele Neustarts gedacht.',
      'The DEMO_KEY is enough for the hourly fetch – the key is mainly useful for frequent restarts.',
    ),
    fields: [{ key: 'NASA_API_KEY', label: API_KEY, type: 'secret', looks: '^[A-Za-z0-9]{40}$' }],
  },
  {
    id: 'spacetrack',
    title: 'Space-Track.org',
    group: SPACE,
    cost: FREE,
    unlocks: L(
      'Amtliche Wiedereintrittsvorhersagen (TIP) mit Zeitfenster, Ort und Bodenspur. Ohne Konto zeigt WUW nur grobe Schätzungen von CelesTrak.',
      'Official reentry predictions (TIP) with time window, location and ground track. Without an account, WUW shows only rough estimates from CelesTrak.',
    ),
    links: [
      { label: SIGNUP, href: 'https://www.space-track.org/auth/createAccount' },
      { label: L('API-Regeln', 'API rules'), href: 'https://www.space-track.org/documentation#/api' },
    ],
    how: [
      L(
        'Auf space-track.org unter „Create Account“ registrieren und der Nutzungsvereinbarung zustimmen.',
        'Register on space-track.org under “Create Account” and accept the user agreement.',
      ),
      L(
        'Die Freischaltung per E-Mail abwarten (meist binnen eines Tages) und einmal im Browser anmelden.',
        'Wait for activation by email (usually within a day) and sign in once in the browser.',
      ),
      L('Hier Benutzername (E-Mail-Adresse) und Passwort eintragen.', 'Enter username (email address) and password here.'),
    ],
    note: L(
      'Space-Track sperrt Konten bei zu vielen Abfragen. WUW fragt die Meldungen höchstens stündlich ab, kurz vor einem Eintritt alle 10 Minuten. Die Prüfung hier ist eine einzelne Anmeldung.',
      'Space-Track locks accounts that make too many requests. WUW fetches the messages at most hourly, every 10 minutes shortly before a reentry. The check here is a single sign-in.',
    ),
    fields: [
      { key: 'SPACETRACK_USER', label: L('Benutzername (E-Mail)', 'Username (email)'), type: 'email' },
      { key: 'SPACETRACK_PASSWORD', label: PASSWORD, type: 'secret' },
    ],
  },
  {
    id: 'server',
    title: L('Server & Zeitreise', 'Server & time travel'),
    group: L('Erweitert', 'Advanced'),
    cost: L('ohne Konto', 'no account'),
    unlocks: L('Zugriff aus dem Heimnetz und Aufbewahrung der Zeitreise.', 'Access from the home network and time travel retention.'),
    how: [
      L(
        'Weitere Hostnamen nur eintragen, wenn die App im Heimnetz geöffnet wird (dazu in package.json „-H 0.0.0.0“ setzen).',
        'Only enter additional hostnames if the app is opened from the home network (set “-H 0.0.0.0” in package.json for that).',
      ),
      L(
        'Achtung: Sobald weitere Hostnamen eingetragen sind, speichert dieser Assistent im Browser nicht mehr – dann „npm run setup“ im Terminal nutzen.',
        'Note: once additional hostnames are set, this wizard no longer saves from the browser – use “npm run setup” in the terminal instead.',
      ),
    ],
    fields: [
      {
        key: 'ALLOWED_HOSTS', label: L('Weitere Hostnamen (kommagetrennt)', 'Additional hostnames (comma-separated)'), type: 'text',
        placeholder: L('meinpc.local,192.168.1.20', 'mypc.local,192.168.1.20'), looks: '^[\\w.\\-\\[\\]:*]+(,\\s*[\\w.\\-\\[\\]:*]+)*$',
      },
      { key: 'HISTORY_HOURS', label: L('Zeitreise: Stunden aufbewahren', 'Time travel: hours to keep'), type: 'number', placeholder: '24', looks: '^\\d{1,4}$' },
      { key: 'HISTORY', label: L('Zeitreise aufzeichnen', 'Record time travel'), type: 'select', options: [['', L('an (Standard)', 'on (default)')], ['off', L('aus', 'off')]] },
    ],
  },
];

export const FIELDS = STEPS.flatMap((s) => s.fields.map((f) => ({ ...f, step: s.id })));
export const FIELD = Object.fromEntries(FIELDS.map((f) => [f.key, f]));

// Eine Prüfung gibt es für alle Dienste mit Konto.
export const TESTABLE = new Set(['cesium', 'google', 'opensky', 'aisstream', 'windy', 'trafikverket', 'acled', 'comtrade', 'cloudflare', 'gie', 'nasa', 'spacetrack']);

// Geheimnis andeuten, ohne es zu verraten: nur die letzten vier Zeichen langer Werte.
export const hint = (v) => (v.length >= 16 ? `••••${v.slice(-4)}` : '••••');
