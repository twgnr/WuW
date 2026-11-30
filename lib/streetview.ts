// Google Street View an einem Ort – als Link auf Google Maps (Maps URLs), nicht eingebettet:
// braucht keinen API-Schlüssel, kostet nichts und ist mit Googles Bedingungen vereinbar, weil das
// Bild auf Googles eigener Seite erscheint. Gibt es am Ort keine Aufnahme, zeigt Google die Karte.
// https://developers.google.com/maps/documentation/urls/get-started#street-view-action

export function streetViewUrl(lat: number, lon: number, heading?: number | null) {
  const q = new URLSearchParams({ api: '1', map_action: 'pano', viewpoint: `${lat.toFixed(6)},${lon.toFixed(6)}` });
  if (heading != null && Number.isFinite(heading)) q.set('heading', String(Math.round(((heading % 360) + 360) % 360)));
  return `https://www.google.com/maps/@?${q}`;
}

/** Öffnet Street View in einem neuen Tab (ohne Zugriff der Seite auf das Fenster). */
export function openStreetView(lat: number, lon: number, heading?: number | null) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  window.open(streetViewUrl(lat, lon, heading), '_blank', 'noopener,noreferrer');
}
