'use client';

import dynamic from 'next/dynamic';
import type { Config } from './types';

// Der Globus braucht WebGL und window – deshalb ausschließlich im Browser rendern.
const WhatsUpWorld = dynamic(() => import('./WhatsUpWorld'), {
  ssr: false,
  // Ohne Zugriff auf cfg: beide Fassungen, CSS zeigt die zu <html lang> passende.
  loading: () => <div id="boot"><span className="l-de">WHATS UP WORLD WIRD GESTARTET …</span><span className="l-en">STARTING WHATS UP WORLD …</span></div>,
});

export default function WhatsUpWorldLoader({ cfg }: { cfg: Config }) {
  return <WhatsUpWorld cfg={cfg} />;
}
