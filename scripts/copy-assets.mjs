// Kopiert die fertigen Browser-Dateien von Cesium und satellite.js nach public/.
// Cesium braucht seine Worker und Assets unter einer festen Adresse; satellite.js wird
// zur Laufzeit als ES-Modul geladen. Läuft automatisch vor "dev" und "build".
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const jobs = [
  ['cesium', join('Build', 'Cesium'), join('public', 'cesium')],
  ['satellite.js', 'dist', join('public', 'vendor', 'satellite')],
];

for (const [pkg, from, to] of jobs) {
  const src = join(root, 'node_modules', pkg);
  if (!existsSync(src)) {
    console.error(`${pkg} fehlt. Bitte zuerst "npm install" ausführen.`);
    process.exit(1);
  }
  const version = JSON.parse(readFileSync(join(src, 'package.json'), 'utf8')).version;
  const dest = join(root, to);
  const stamp = join(dest, '.version');
  if (existsSync(stamp) && readFileSync(stamp, 'utf8') === version) continue;
  rmSync(dest, { recursive: true, force: true });
  cpSync(join(src, from), dest, { recursive: true });
  writeFileSync(stamp, version);
  console.log(`${pkg} ${version} -> ${to}`);
}
