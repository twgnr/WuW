import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { langFrom } from '@/lib/i18n-core';
import './globals.css';

async function requestLang() {
  const h = await headers();
  return langFrom(h.get('cookie'), h.get('accept-language'));
}

export async function generateMetadata(): Promise<Metadata> {
  const en = (await requestLang()) === 'en';
  return {
    title: 'Whats Up World',
    description: en
      ? '3D situational picture in the browser: globe with live flights, satellites, earthquakes, natural events and ships.'
      : '3D-Lagebild im Browser: Globus mit Live-Flügen, Satelliten, Erdbeben, Naturereignissen und Schiffen.',
    icons: { icon: '/favicon.svg' },
  };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = await requestLang();
  return (
    <html lang={lang} suppressHydrationWarning>
      {/* data-mode / data-hud steuert die Engine; React soll sie beim Hydrieren nicht anmahnen. */}
      <body data-mode="normal" data-hud="on" suppressHydrationWarning>{children}</body>
    </html>
  );
}
