// Grobe Einordnung von Militärflugzeugen nach ICAO-Typcode und ADS-B-Kategorie.
// Nur eine Orientierung: Viele Muster gibt es als Transporter, Tanker oder Regierungsmaschine,
// und was kein ADS-B sendet (Kampfeinsätze, Aufklärung über Krisengebieten), fehlt ganz.
import { tr } from '../i18n.js';

export const MIL_CATS = {
  fighter: { name: tr('Kampfflugzeug', 'Fighter'), color: '#ff5c5c' },
  bomber: { name: 'Bomber', color: '#ff2e88' },
  tanker: { name: 'Tanker', color: '#ffd43b' },
  isr: { name: tr('Aufklärung / Überwachung', 'Reconnaissance / surveillance'), color: '#b197fc' },
  transport: { name: 'Transport', color: '#4dabff' },
  heli: { name: tr('Hubschrauber', 'Helicopter'), color: '#69db7c' },
  drone: { name: tr('Drohne', 'Drone'), color: '#ff922b' },
  trainer: { name: tr('Schulflugzeug', 'Trainer'), color: '#99e9f2' },
  vip: { name: tr('Regierung / Verbindung', 'Government / liaison'), color: '#e599f7' },
  other: { name: tr('Sonstige / unbekannt', 'Other / unknown'), color: '#adb5bd' },
};

const TYPES = {
  fighter: 'F15 F15E F16 F18 F18H F18S F22 F35 F5 F4 EUFI RFAL GRIF JAS39 TOR TORN MIR2 M2000 SU24 SU25 SU27 SU30 SU33 SU34 SU35 SU57 MG29 MG31 J10 J11 J20 JF17 A10 HAR AV8B KFIR T50 FA50 KAAN LCA TEJS',
  bomber: 'B52 B1 B2 TU22 T22M TU95 T160 H6',
  tanker: 'K35R K35E KC35 K46 KC46 KC10 DC10 A3ST KC2 KC30 MRTT KC39',
  isr: 'R135 RC35 E3TF E3CF E3 E6 E8 E2 E2C E2D E7 E737 P8 P3 P1 ATL2 U2 EP3 DH8R SAAB GLEX5 GLF5R CL60R A50 IL38 TU14 BE9R PC12M',
  transport: 'C17 C5 C5M C130 C30J C160 C295 CN35 A400 AN12 AN22 AN24 AN26 AN32 AN72 A124 IL76 IL62 Y20 Y8 Y9 C2 E390 KC390 C27J G222 L410 CASA C212 D228 BE20 B350 SC7 DHC6 SHER C12 C21 AT76 AT75 A332 A339 A310 A306 B762 B763 B767 B703 B703 B752 B748 B742 DC9 MD11',
  heli: 'H60 UH60 S70 HH60 MH60 H64 AH64 H47 CH47 H53 CH53 V22 NH90 EC35 EC45 EC65 H145 H135 A139 A169 A189 AS32 AS65 EH10 EH101 LYNX WILD S61 S92 B412 B429 UH1 H1 MI8 MI17 MI24 MI26 MI28 KA27 KA52 Z9 Z10 Z20 TIGR AS55 AS50 B06 R44 R66 H500',
  drone: 'Q1 Q4 Q9 MQ1 MQ4 MQ9 RQ4 GLHK HRON TB2 HERM AKNC',
  trainer: 'PC21 PC7 PC9 TEX2 T6 M346 M345 T38 T7 HAWK L39 L159 G12T G120 G115 TUCA SR22 AJET T45 K8 JL8 KT1 YK52 ALPH G103 DG1T G109 SF25 PC6',
  vip: 'GLF4 GLF5 GLF6 G280 GL5T GL7T GLEX F900 F2TH FA7X FA8X FA50 FA6X CL60 CL30 C560 C56X C680 C68A C750 LJ35 LJ45 LJ60 A319 A320 A321 A20N A21N A318 B737 B738 B739 B38M B788 B789 A359 A35K A343 A346 E135 E145 E35L E190 E195 E550 P180 TBM7 TBM9 PC24 C25A C25B C25C BE40 H25B',
};
const BY_TYPE = new Map();
for (const [cat, list] of Object.entries(TYPES)) for (const t of list.split(' ')) if (!BY_TYPE.has(t)) BY_TYPE.set(t, cat);

/** Kategorie aus Typcode (z. B. "C17") und ADS-B-Kategorie (A7 Hubschrauber, B6 Drohne). */
export function milCategory(type, adsbCat) {
  const t = String(type ?? '').toUpperCase();
  if (BY_TYPE.has(t)) return BY_TYPE.get(t);
  if (adsbCat === 'A7') return 'heli';
  if (adsbCat === 'B6') return 'drone';
  if (/^(SU|MG)\d/.test(t)) return 'fighter';
  if (/^(MI|KA|EC|AS)\d/.test(t)) return 'heli';
  return 'other';
}
