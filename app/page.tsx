import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import WhatsUpWorldLoader from '@/components/WhatsUpWorldLoader';
import { isLoopbackHost, setupMode } from '@/lib/setup/guard';
import { SAT_GROUPS } from '@/lib/server/sources';
import { windyEnabled } from '@/lib/server/extras';
import { openskyAccount } from '@/lib/server/flights';
import type { Config } from '@/components/types';
import { langFrom, resolveDeep } from '@/lib/i18n-core';

// Schlüssel erst zur Laufzeit lesen, nicht beim Bauen einfrieren.
export const dynamic = 'force-dynamic';

export default async function Page() {
  const h = await headers();
  const lang = langFrom(h.get('cookie'), h.get('accept-language')) as 'de' | 'en';
  // Erster Start (noch keine .env): zum Einrichtungsassistenten. „Ohne Schlüssel starten“ legt
  // eine leere .env an, danach kommt die Weiterleitung nicht wieder.
  if (!existsSync(join(process.cwd(), '.env')) && setupMode().writable && isLoopbackHost(h.get('host'))) {
    redirect('/setup?first=1');
  }
  const cfg: Config = {
    // Cesium-ion- und Google-Schlüssel müssen in den Browser – sie sind für Kachelabrufe gedacht.
    ionToken: process.env.CESIUM_ION_TOKEN || null,
    googleKey: process.env.GOOGLE_MAPS_API_KEY || null,
    ships: true, // Digitraffic (Ostsee) läuft immer, AISStream weltweit nur mit Schlüssel
    aisstream: Boolean(process.env.AISSTREAM_API_KEY),
    windy: windyEnabled(),
    openskyAccount: openskyAccount(),
    satGroups: resolveDeep(SAT_GROUPS, lang),
    lang,
  };
  return <WhatsUpWorldLoader cfg={cfg} />;
}
