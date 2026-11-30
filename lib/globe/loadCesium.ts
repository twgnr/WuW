// Lädt die fertige Cesium-Bibliothek aus public/cesium (siehe scripts/copy-assets.mjs).
// Bewusst als Skript statt über den Bundler: Cesium bringt eigene Worker und Assets mit,
// die unter CESIUM_BASE_URL erreichbar sein müssen.
import { tr } from '../i18n';

const BASE = '/cesium/';
let pending: Promise<void> | null = null;

export function loadCesium(): Promise<void> {
  const w = window as unknown as { Cesium?: unknown; CESIUM_BASE_URL?: string };
  if (w.Cesium) return Promise.resolve();
  pending ??= new Promise<void>((resolve, reject) => {
    w.CESIUM_BASE_URL = BASE;
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `${BASE}Widgets/widgets.css`;
    document.head.appendChild(css);

    const script = document.createElement('script');
    script.src = `${BASE}Cesium.js`;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      pending = null;
      reject(new Error(tr('Cesium konnte nicht geladen werden. Bitte "npm run dev" neu starten (kopiert Cesium nach public/cesium).', 'Cesium could not be loaded. Please restart "npm run dev" (it copies Cesium to public/cesium).')));
    };
    document.head.appendChild(script);
  });
  return pending;
}
