// Weltraumwetter auf der Erde: wo Sonnenstürme gerade stören.
// - Geomagnetischer Sturm: Grenze der Polarlichtzone nach dem Kp-Index (jetzt und höchster Wert der
//   Vorhersage). Polwärts davon Polarlichter und Gefahr induzierter Ströme in Stromnetzen und Pipelines.
//   Gezeichnet ab Kp 4 – darunter bleibt die Zone weit im Norden und ist unauffällig.
// - Kurzwellen-Funkausfall (D-RAP): nach Röntgen-Flares auf der Tagseite, bei Protonenereignissen an den
//   Polen. Farbe = höchste gestörte Frequenz.
// - Strahlungssturm (NOAA S1+): Polkappen, in denen Polflüge umgeleitet und Satelliten gestört werden.
import { C, api } from '../util.js';
import { cmeEarthHit } from '../sun.js';
import { LOCALE, num, tr } from '../../i18n.js';

const DEG = Math.PI / 180;
// Nordpol des Erdmagnetfelds (Dipol, IGRF 2025)
const DIPOLE_LAT = 80.8, DIPOLE_LON = -72.6;
// Äquatorseitige Grenze der Polarlichtzone (geomagnetische Breite) nach Kp, nach NOAA SWPC
export const ovalLat = (kp) => 66.5 - 2.05 * kp;
const G_COLORS = ['#7cffb2', '#ffe066', '#ffa94d', '#ff6b6b', '#ff3b8b', '#c77dff'];
const gOfKp = (kp) => (kp >= 9 ? 5 : kp >= 8 ? 4 : kp >= 7 ? 3 : kp >= 6 ? 2 : kp >= 5 ? 1 : 0);
// Kurzfassung der NOAA-Skalen (swpc.noaa.gov/noaa-scales-explanation)
const G_NAMES = [tr('kein Sturm (G0)', 'no storm (G0)'), tr('G1 – schwach', 'G1 – Minor'), tr('G2 – mäßig', 'G2 – Moderate'), tr('G3 – stark', 'G3 – Strong'),
  tr('G4 – schwer', 'G4 – Severe'), tr('G5 – extrem', 'G5 – Extreme')];
const G_LABEL = [tr('Polarlicht möglich', 'Aurora possible'), tr('Polarlicht, schwache Netzschwankungen', 'Aurora, weak power grid fluctuations'),
  tr('Polarlicht, Netze in hohen Breiten gestört', 'Aurora, high-latitude power grids disturbed'),
  tr('Polarlicht, Netze gefährdet', 'Aurora, power grids at risk'), tr('Polarlicht, Netze gefährdet', 'Aurora, power grids at risk'), tr('Polarlicht, Netze gefährdet', 'Aurora, power grids at risk')];
const G_EFFECTS = [
  tr('Unruhiges Magnetfeld, aber noch kein Sturm. Technik praktisch nicht betroffen.', 'Unsettled magnetic field, but no storm yet. Technology practically unaffected.'),
  tr('Schwache Schwankungen in Stromnetzen; kleine Auswirkungen auf Satelliten.', 'Weak power grid fluctuations; minor impact on satellite operations.'),
  tr('Stromnetze in hohen Breiten melden mitunter Spannungsalarme; Kurzwellenfunk dort zeitweise schwach.', 'High-latitude power systems may see voltage alarms; HF radio there may fade at times.'),
  tr('Spannungskorrekturen in Stromnetzen nötig, Fehlalarme an Schutzeinrichtungen; Satellitennavigation und Kurzwelle zeitweise gestört.', 'Voltage corrections required in power grids, false alarms on protection devices; satellite navigation and HF radio intermittently disrupted.'),
  tr('Verbreitete Spannungsprobleme, Schutzeinrichtungen können Netzteile abschalten; Ströme in Pipelines; GPS stundenlang ungenau.', 'Widespread voltage control problems, protective systems may trip parts of the grid; pipeline currents; GPS degraded for hours.'),
  tr('Teilweise Netzzusammenbrüche und Transformatorschäden möglich; Kurzwelle bis zu zwei Tage ausgefallen, GPS tagelang gestört.', 'Partial grid collapse and transformer damage possible; HF radio out for up to two days, GPS degraded for days.'),
];
const S_EFFECTS = [
  '',
  tr('Kurzwellenfunk in Polargebieten leicht beeinträchtigt.', 'Minor impact on HF radio in the polar regions.'),
  tr('Kurzwelle über den Polen gestört, vereinzelt Fehler in Satelliten; Polflüge in großer Höhe mit erhöhter Strahlung.', 'HF radio disrupted over the poles, occasional satellite errors; elevated radiation for high-altitude polar flights.'),
  tr('Polflüge erhalten erhöhte Strahlendosis und werden teils umgeleitet; Satellitenstörungen, Kurzwelle in Polargebieten gestört.', 'Polar flights receive elevated radiation doses and are partly rerouted; satellite anomalies, HF radio disrupted in the polar regions.'),
  tr('Polflüge werden umgeleitet; Satelliten mit Speicherfehlern und Lageproblemen; Kurzwelle über den Polen tagelang ausgefallen.', 'Polar flights are rerouted; satellites with memory errors and orientation problems; HF radio over the poles out for days.'),
  tr('Kurzwelle in Polargebieten ausgefallen, Satelliten teils außer Gefecht; hohe Strahlung für Polflüge und Astronauten.', 'HF radio blackout in the polar regions, some satellites rendered useless; high radiation for polar flights and astronauts.'),
];
const de = (n, d = 1) => num(n, d);
const when = (t) => (t ? new Date(t).toLocaleString(LOCALE, { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');

// Kreis gleicher geomagnetischer Breite als geografische Punkte [lon, lat]
function geomagCircle(latM) {
  const P = C.Cartesian3.fromElements(
    Math.cos(DIPOLE_LAT * DEG) * Math.cos(DIPOLE_LON * DEG), Math.cos(DIPOLE_LAT * DEG) * Math.sin(DIPOLE_LON * DEG), Math.sin(DIPOLE_LAT * DEG),
  );
  const u = C.Cartesian3.normalize(C.Cartesian3.cross(C.Cartesian3.UNIT_Z, P, new C.Cartesian3()), new C.Cartesian3());
  const v = C.Cartesian3.cross(P, u, new C.Cartesian3());
  const out = [];
  const cl = Math.cos(latM * DEG), sl = Math.sin(latM * DEG);
  for (let k = 0; k <= 180; k++) {
    const a = (2 * Math.PI * k) / 180;
    const x = cl * (Math.cos(a) * u.x + Math.sin(a) * v.x) + sl * P.x;
    const y = cl * (Math.cos(a) * u.y + Math.sin(a) * v.y) + sl * P.y;
    const z = cl * (Math.cos(a) * u.z + Math.sin(a) * v.z) + sl * P.z;
    out.push([Math.atan2(y, x) / DEG, Math.asin(z) / DEG]);
  }
  return out;
}

export function createSpaceWx(viewer, ui) {
  const scene = viewer.scene;
  const lines = scene.primitives.add(new C.PolylineCollection());
  // Unsichtbare, breite Doppel der Linien zum Anklicken (die sichtbaren sind dünn und gestrichelt)
  const hits = scene.primitives.add(new C.PolylineCollection());
  const labels = scene.primitives.add(new C.LabelCollection({ scene }));
  const state = { on: true, error: null, timer: null, loaded: false };
  let data = null;
  // Gezeichnete Linien für Klick und Infoleiste: id → { type, kp, lat, dashed, S, north, pts }
  const items = new Map();
  let drapData = null;
  let drapLayer = null;
  let drapStamp = null;

  function label(lon, lat, text, color, id) {
    labels.add({
      id: { layer: 'spacewx', id },
      position: C.Cartesian3.fromDegrees(lon, lat, 30_000), text, font: '11px "Cascadia Mono", Consolas, monospace',
      fillColor: C.Color.fromCssColorString(color), outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE,
      horizontalOrigin: C.HorizontalOrigin.LEFT, pixelOffset: new C.Cartesian2(6, 0),
      scaleByDistance: new C.NearFarScalar(2e6, 1, 2e7, 0.75),
    });
  }

  function circle(latM, color, width, dashed, id, item) {
    const pts = geomagCircle(latM).map(([lo, la]) => C.Cartesian3.fromDegrees(lo, la, 20_000));
    lines.add({
      positions: pts, width, id: { layer: 'spacewx', id },
      material: dashed
        ? C.Material.fromType('PolylineDash', { color: C.Color.fromCssColorString(color), dashLength: 18 })
        : C.Material.fromType('Color', { color: C.Color.fromCssColorString(color).withAlpha(0.9) }),
    });
    hits.add({ positions: pts, width: 14, id: { layer: 'spacewx', id }, material: C.Material.fromType('Color', { color: new C.Color(0, 0, 0, 0.01) }) });
    items.set(id, { ...item, north: latM > 0, pts });
    return pts;
  }

  // Beschriftung an der Stelle des Kreises, die Europa am nächsten liegt (bzw. Australien im Süden)
  function labelAt(latM, text, color, refLon, id) {
    const pts = geomagCircle(latM);
    const best = pts.reduce((a, b) => (Math.abs(((b[0] - refLon + 540) % 360) - 180) < Math.abs(((a[0] - refLon + 540) % 360) - 180) ? b : a));
    label(best[0], best[1], text, color, id);
  }

  function draw() {
    lines.removeAll();
    hits.removeAll();
    labels.removeAll();
    items.clear();
    if (!state.on || !data) return;
    const kpNow = data.kp?.now ?? 0;
    const kpMax = data.kp?.maxForecast ?? 0;
    const S = data.noaa?.now?.S ?? 0;
    // Polarlichtzone / Gefahr für Stromnetze: jetzt (durchgezogen), Vorhersage (gestrichelt)
    for (const [kp, dashed, word] of [[kpNow, false, tr('jetzt', 'now')], [kpMax, true, tr('Vorhersage', 'forecast')]]) {
      if (kp < 4 || (dashed && kpMax <= kpNow + 0.3)) continue;
      const g = gOfKp(kp);
      const color = G_COLORS[g];
      const lat = ovalLat(kp);
      const base = dashed ? 'kp-max' : 'kp-now';
      for (const sign of [1, -1]) circle(sign * lat, color, dashed ? 2 : 2.5, dashed, `${base}-${sign > 0 ? 'n' : 's'}`, { type: 'kp', kp, lat, dashed });
      const text = `Kp ${de(kp)}${g ? ` (G${g})` : ''} ${word} – ${G_LABEL[g]}`;
      labelAt(lat, text, color, 10, `${base}-n`);
      labelAt(-lat, text, color, 140, `${base}-s`);
    }
    // Strahlungssturm: Polkappen ab etwa 60° geomagnetischer Breite
    if (S >= 1) {
      const color = '#c77dff';
      for (const sign of [1, -1]) circle(sign * 60, color, 3, false, `s-${sign > 0 ? 'n' : 's'}`, { type: 'S', S });
      labelAt(60, tr(`Strahlungssturm S${S} – Polflüge, Satelliten`, `Radiation storm S${S} – polar flights, satellites`), color, -30, 's-n');
      labelAt(-60, tr(`Strahlungssturm S${S}`, `Radiation storm S${S}`), color, 140, 's-s');
    }
  }

  // Infoleiste beim Anklicken einer Linie oder ihrer Beschriftung
  function lineInfo(id) {
    const it = items.get(id);
    if (!it) return null;
    const half = it.north ? tr('Nordhalbkugel', 'Northern Hemisphere') : tr('Südhalbkugel', 'Southern Hemisphere');
    if (it.type === 'S') {
      const S = it.S;
      return {
        kind: tr('WELTRAUMWETTER', 'SPACE WEATHER'), title: tr(`Strahlungssturm S${S}`, `Radiation storm S${S}`), subtitle: tr(`Polkappe ${half} · NOAA-Stufe S${S} von 5`, `Polar cap, ${half} · NOAA level S${S} of 5`),
        rows: [
          [tr('Gebiet', 'Area'), tr('polwärts von etwa 60° geomagnetischer Breite', 'poleward of about 60° geomagnetic latitude')],
          [tr('Auswirkungen', 'Effects'), S_EFFECTS[Math.min(S, 5)]],
          [tr('Ursache', 'Cause'), tr('energiereiche Protonen der Sonne, die das Magnetfeld an den Polen bis in die Atmosphäre lässt', 'energetic solar protons that the magnetic field lets through into the atmosphere at the poles')],
        ],
        note: tr('Quelle: NOAA SWPC. Die Linie zeigt schematisch die Polkappe, in der die Teilchenstrahlung ankommt.', 'Source: NOAA SWPC. The line schematically shows the polar cap where the particle radiation arrives.'),
        link: 'https://www.swpc.noaa.gov/noaa-scales-explanation',
      };
    }
    const g = gOfKp(it.kp);
    const kp = data?.kp ?? {};
    const rows = [
      [tr('Kp-Index', 'Kp index'), `${de(it.kp)} ${tr('von', 'of')} 9${it.dashed ? tr(' (höchster Wert der Vorhersage)', ' (highest forecast value)') : ''}`],
      [tr('Stufe (NOAA)', 'Level (NOAA)'), G_NAMES[g]],
      it.dashed ? [tr('Erwartet', 'Expected'), `${when(kp.maxForecastAt)} ${tr('(3-Stunden-Fenster)', '(3-hour window)')}`] : [tr('Gemessen', 'Measured'), when(kp.t)],
    ];
    if (it.dashed && kp.now != null) rows.push([tr('Kp jetzt', 'Kp now'), de(kp.now)]);
    rows.push(
      [tr('Grenze', 'Boundary'), tr(`${de(it.lat)}° geomagnetische Breite (${half})`, `${de(it.lat)}° geomagnetic latitude (${half})`)],
      [tr('Polarlicht', 'Aurora'), tr('polwärts der Linie möglich, bei Dunkelheit und klarem Himmel; tief am Horizont auch etwas äquatorwärts davon', 'possible poleward of the line in darkness and clear skies; low on the horizon also somewhat equatorward of it')],
      [tr('Technik', 'Technology'), G_EFFECTS[g]],
    );
    return {
      kind: tr('WELTRAUMWETTER', 'SPACE WEATHER'),
      title: it.dashed ? tr('Polarlichtzone – Vorhersage', 'Aurora zone – forecast') : tr('Polarlichtzone – jetzt', 'Aurora zone – now'),
      subtitle: `Kp ${de(it.kp)} · ${G_NAMES[g]}`,
      rows,
      note: tr('Die Linie ist die äquatorseitige Grenze der Polarlichtzone nach dem Kp-Index (NOAA SWPC). Sie liegt um den '
        + 'magnetischen Pol, nicht um den geografischen – deshalb verläuft sie schräg. Durchgezogen = jetzt, '
        + 'gestrichelt = höchster Wert der Vorhersage für die nächsten drei Tage. Gezeichnet ab Kp 4; die Farbe zeigt die Sturmstufe.',
      'The line is the equatorward boundary of the aurora zone based on the Kp index (NOAA SWPC). It is centered on the '
        + 'magnetic pole, not the geographic one – that is why it runs at a slant. Solid = now, '
        + 'dashed = highest forecast value for the next three days. Drawn from Kp 4; the color shows the storm level.'),
      link: 'https://www.swpc.noaa.gov/products/planetary-k-index',
    };
  }

  // Bezugspunkt für Auswahlring und Kameraflug: der Punkt der Linie, der der Kamera am nächsten liegt
  function linePosition(id) {
    const it = items.get(id);
    if (!it) return null;
    const cam = viewer.camera.positionWC;
    let best = it.pts[0], dBest = Infinity;
    for (const p of it.pts) {
      const d = C.Cartesian3.distanceSquared(p, cam);
      if (d < dBest) { dBest = d; best = p; }
    }
    return best;
  }

  // D-RAP als Bild: höchste gestörte Frequenz je 2° × 4°-Feld, 0 = ungestört (durchsichtig)
  function paintDrap(d) {
    const w = d.lons.length, h = d.lats.length;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d');
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = d.rows[y]?.[x] ?? 0;
        if (!(v > 0)) continue;
        const t = Math.min(1, v / 30);
        const o = (y * w + x) * 4;
        img.data[o] = 255;
        img.data[o + 1] = Math.round(230 * (1 - t));
        img.data[o + 2] = Math.round(60 * (1 - t));
        img.data[o + 3] = Math.round(90 + 140 * t);
      }
    }
    g.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }

  async function updateDrap() {
    if (!state.on) return;
    try {
      drapData = await api('/api/spacewx/drap');
    } catch { return; }
    const want = drapData.max > 0 ? drapData.t : null;
    if (want === drapStamp) return;
    drapStamp = want;
    if (drapLayer) { viewer.imageryLayers.remove(drapLayer, true); drapLayer = null; }
    if (!want || !state.on) return;
    // Felder sind 4° breit und zentriert: von −180 bis 180, von −90 bis 90
    const provider = await C.SingleTileImageryProvider.fromUrl(paintDrap(drapData), {
      rectangle: C.Rectangle.fromDegrees(-180, -90, 180, 90), credit: new C.Credit(tr('Funkausfall: NOAA SWPC D-RAP', 'Radio blackout: NOAA SWPC D-RAP')),
    });
    if (!state.on || drapStamp !== want) return;
    drapLayer = new C.ImageryLayer(provider, { alpha: 0.6 });
    drapLayer.wbRank = 3;
    viewer.imageryLayers.add(drapLayer);
  }

  function status() {
    if (!state.on) { ui.onOverlayInfo('spacewx', null); return; }
    if (!data) { ui.onOverlayInfo('spacewx', state.error ? tr(`nicht verfügbar: ${state.error}`, `unavailable: ${state.error}`) : tr('lädt …', 'loading …')); return; }
    const n = data.noaa?.now ?? {};
    const kp = data.kp?.now;
    const parts = [
      `Kp ${kp != null ? num(kp, 1) : '–'}`,
      `G${n.G ?? 0} S${n.S ?? 0} R${n.R ?? 0}`,
      `${tr('Röntgen', 'X-ray')} ${data.xray?.cls ?? '–'}`,
    ];
    if (data.kp?.maxForecast >= 5) parts.push(tr(`Vorhersage bis Kp ${num(data.kp.maxForecast, 1)}`, `forecast up to Kp ${num(data.kp.maxForecast, 1)}`));
    const earth = earthCmes();
    if (earth.length) parts.push(tr(`${earth.length} CME Richtung Erde`, `${earth.length} Earth-directed CME`));
    if (drapData?.max > 0) parts.push(tr(`Funk gestört bis ${drapData.max} MHz`, `radio disrupted up to ${drapData.max} MHz`));
    ui.onOverlayInfo('spacewx', parts.join(' · '));
  }

  function earthCmes() {
    const now = Date.now();
    return (data?.cmes ?? []).map((c) => ({ c, hit: cmeEarthHit(c) })).filter((x) => x.hit && x.hit.at > now - 12 * 3600_000);
  }

  async function poll() {
    if (!state.on) return;
    try {
      data = await api('/api/spacewx');
      state.loaded = true;
      state.error = null;
      draw();
    } catch (err) {
      state.error = err.message;
    }
    await updateDrap();
    status();
  }

  return {
    key: 'spacewx',
    cull: [labels],
    start() { poll(); state.timer = setInterval(poll, 5 * 60_000); },
    stop() { clearInterval(state.timer); },
    tick() {},
    get state() { return state; },
    setVisible(on) {
      state.on = on;
      lines.show = hits.show = on;
      if (on) poll();
      else {
        draw();
        if (drapLayer) { viewer.imageryLayers.remove(drapLayer, true); drapLayer = null; drapStamp = null; }
        status();
      }
    },
    get count() { return 0; },
    /** Für Alarme */
    summary: () => (data ? { flares: data.flares ?? [], noaa: data.noaa?.now ?? {}, earthCmes: earthCmes(), kp: data.kp } : null),
    position: linePosition,
    info: lineInfo,
    *objects() {},
    search: () => [],
  };
}
