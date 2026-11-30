import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Setup from '@/components/Setup';
import { isLoopbackHost, setupMode } from '@/lib/setup/guard';
import { langFrom, makeTr, resolve } from '@/lib/i18n-core';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const h = await headers();
  const tr = makeTr(langFrom(h.get('cookie'), h.get('accept-language')));
  return { title: tr('Whats Up World – Einrichtung', 'Whats Up World – Setup'), robots: { index: false } };
}

export default async function SetupPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [h, q] = await Promise.all([headers(), searchParams]);
  const lang = langFrom(h.get('cookie'), h.get('accept-language')) as 'de' | 'en';
  const tr = makeTr(lang);
  const mode = setupMode();
  const local = isLoopbackHost(h.get('host'));
  if (!mode.enabled || !local) {
    return (
      <div className="setup"><div className="su-wrap">
        <header className="su-head"><a href="/" className="su-logo">WUW</a><span className="su-title">{tr('EINRICHTUNG', 'SETUP')}</span></header>
        <div className="su-card">
          <p>{!mode.enabled ? resolve(mode.reason, lang) : tr(
            'Der Einrichtungsassistent ist nur auf dem Rechner selbst erreichbar – unter http://127.0.0.1:4848/setup. Alternativ im Terminal: npm run setup',
            'The setup wizard is only available on this computer itself – at http://127.0.0.1:4848/setup. Alternatively in the terminal: npm run setup',
          )}</p>
          <a className="su-btn" href="/">{tr('Zum Globus', 'To the globe')}</a>
        </div>
      </div></div>
    );
  }
  return <Setup lang={lang} first={q.first === '1'} start={typeof q.step === 'string' ? q.step : undefined} />;
}
