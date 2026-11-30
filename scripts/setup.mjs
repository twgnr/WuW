// "npm run setup": Einrichtungsassistent im Terminal. Fragt dieselben Zugänge ab wie /setup im
// Browser, prüft sie auf Wunsch beim Anbieter und schreibt sie in die .env.
import readline from 'node:readline';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STEPS as STEPS_L, TESTABLE, hint } from '../lib/setup/catalog.js';
import { readEnv, writeEnv, invalid } from '../lib/setup/envfile.js';
import { checkStep } from '../lib/setup/checks.js';
import { makeTr, resolve, resolveDeep } from '../lib/i18n-core.js';

// Sprache: WUW_LANG=de|en, sonst nach LANG/LC_ALL (de… → Deutsch), sonst Englisch
const LANG = (() => {
  const w = (process.env.WUW_LANG ?? '').trim().toLowerCase();
  if (w === 'de' || w === 'en') return w;
  const sys = (process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || '').toLowerCase();
  return sys.startsWith('de') ? 'de' : 'en';
})();
const tr = makeTr(LANG);
const STEPS = resolveDeep(STEPS_L, LANG);
const res = (s) => resolve(s, LANG);

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const tty = process.stdout.isTTY;
const c = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const green = c('32'), dim = c('2'), bold = c('1'), amber = c('33'), red = c('31'), cyan = c('36');

if (!process.stdin.isTTY) {
  console.error(tr('Der Assistent braucht ein Terminal zum Eingeben. Alternativ im Browser: http://127.0.0.1:4848/setup', 'The wizard needs a terminal for input. Alternatively in the browser: http://127.0.0.1:4848/setup'));
  process.exit(1);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
let muted = false;
const write = rl._writeToOutput.bind(rl);
// Verdeckte Eingabe: nichts anzeigen, nur den Zeilenumbruch
rl._writeToOutput = (s) => { if (!muted) write(s); else if (/[\r\n]/.test(s)) write('\n'); };
rl.on('SIGINT', () => { console.log(tr('\nAbgebrochen – nichts gespeichert.', '\nCancelled – nothing saved.')); process.exit(130); });

function ask(prompt, { secret = false } = {}) {
  return new Promise((resolve) => {
    rl.question(prompt, (a) => { muted = false; resolve(a); });
    muted = secret; // erst nach dem Schreiben der Frage stumm schalten
  });
}
const yes = async (q, def = false) => {
  const a = (await ask(`${q} ${dim(def ? tr('[J/n]', '[Y/n]') : tr('[j/N]', '[y/N]'))} `)).trim().toLowerCase();
  return a === '' ? def : ['j', 'ja', 'y', 'yes'].includes(a);
};

const { exists, values: file } = readEnv(ROOT);
const changes = {};

console.log(`\n${bold(green(tr('WHATS UP WORLD · EINRICHTUNG', 'WHATS UP WORLD · SETUP')))}\n`);
console.log(tr('WUW läuft ohne jeden Schlüssel. Hier lassen sich optionale Zugänge eintragen.', 'WUW runs without any keys. Optional accounts can be entered here.'));
console.log(dim(`${tr('Ziel', 'Target')}: ${join(ROOT, '.env')}${exists ? tr(' (vorhanden, wird als .env.bak gesichert)', ' (exists, will be backed up as .env.bak)') : tr(' (wird neu angelegt)', ' (will be created)')}`));
console.log(dim(tr('Jeder Schritt lässt sich mit Enter überspringen. Strg+C bricht ohne Speichern ab.\n', 'Press Enter to skip any step. Ctrl+C cancels without saving.\n')));

for (const step of STEPS) {
  console.log(`${cyan('━━')} ${bold(step.title)} ${dim(`· ${step.group} · ${step.cost}`)}`);
  console.log(`   ${step.unlocks}`);
  for (const f of step.fields) {
    const v = file[f.key] ?? '';
    const shell = process.env[f.key];
    console.log(dim(`   ${f.key}: ${v ? (f.type === 'secret' ? `${tr('gesetzt', 'set')} ${hint(v)}` : tr(`„${v}“`, `“${v}”`)) : tr('leer', 'empty')}${shell && shell !== v ? amber(tr(' · wird von einer Umgebungsvariablen überstimmt', ' · overridden by an environment variable')) : ''}`));
  }
  if (!(await yes(tr('   Einrichten oder ändern?', '   Set up or change?')))) { console.log(); continue; }

  for (const l of step.links ?? []) console.log(`   ${l.label}: ${cyan(l.href)}`);
  step.how.forEach((h, i) => console.log(`   ${i + 1}. ${h}`));
  if (step.note) console.log(dim(`   ${tr('Hinweis', 'Note')}: ${step.note}`));

  for (const f of step.fields) {
    const cur = file[f.key] ?? '';
    for (;;) {
      let extra = cur ? tr('Enter = behalten, „-“ = entfernen', 'Enter = keep, “-” = remove') : tr('Enter = leer lassen', 'Enter = leave empty');
      if (f.type === 'select') extra = `${f.options.map(([o, t]) => `${o || tr('(leer)', '(empty)')} = ${t}`).join(', ')}; ${extra}`;
      let a = await ask(`   ${f.label}${f.type === 'secret' ? dim(tr(' (Eingabe unsichtbar)', ' (input hidden)')) : ''} ${dim(`[${extra}]`)}: `, { secret: f.type === 'secret' });
      if (!/PASSWORD$/.test(f.key)) a = a.trim(); // Passwörter nicht beschneiden
      if (a === '') break;
      if (a === '-') { if (cur) changes[f.key] = ''; break; }
      const err = invalid(a);
      if (err) { console.log(red(`   ✗ ${res(err)}`)); continue; }
      if (f.type === 'select' && !f.options.some(([o]) => o === a)) { console.log(red(tr('   ✗ unbekannte Auswahl', '   ✗ unknown option'))); continue; }
      if (f.looks && !new RegExp(f.looks).test(a)) console.log(amber(tr('   ! ungewöhnliches Format – bitte prüfen', '   ! unusual format – please check')));
      changes[f.key] = a;
      break;
    }
  }

  const touched = step.fields.some((f) => changes[f.key]);
  if (TESTABLE.has(step.id) && touched && (await yes(tr('   Jetzt beim Anbieter prüfen?', '   Check with the provider now?'), true))) {
    const env = Object.fromEntries(step.fields.map((f) => [f.key, changes[f.key] ?? file[f.key] ?? '']));
    process.stdout.write(dim(tr('   prüfe …\r', '   checking …\r')));
    const r = await checkStep(step.id, env);
    console.log(`   ${r.ok === true ? green('✓') : r.ok === false ? red('✗') : amber('!')} ${res(r.msg)}`);
    if (r.ok === false && !(await yes(tr('   Trotzdem übernehmen?', '   Keep anyway?')))) for (const f of step.fields) delete changes[f.key];
  }
  console.log();
}

const keys = Object.keys(changes);
if (!keys.length && exists) {
  console.log(tr('Keine Änderungen.', 'No changes.'));
  rl.close();
} else {
  console.log(bold(tr('Zusammenfassung', 'Summary')));
  for (const k of keys) {
    const secret = STEPS.flatMap((s) => s.fields).find((f) => f.key === k)?.type === 'secret';
    console.log(`   ${k}: ${changes[k] === '' ? amber(tr('wird entfernt', 'will be removed')) : green(secret ? `${tr('neu', 'new')} ${hint(changes[k])}` : tr(`„${changes[k]}“`, `“${changes[k]}”`))}`);
  }
  if (!keys.length) console.log(dim(tr('   keine Schlüssel – es wird nur eine leere .env aus der Vorlage angelegt', '   no keys – only an empty .env is created from the template')));
  if (await yes(tr('\nIn .env speichern?', '\nSave to .env?'), true)) {
    try {
      const r = writeEnv(ROOT, changes);
      console.log(green(`✓ ${r.created ? tr('.env angelegt', '.env created') : tr('.env gespeichert', '.env saved')}${r.backup ? tr(' (vorige Fassung: .env.bak)', ' (previous version: .env.bak)') : ''}.`));
      console.log(dim(tr('Ein laufender Entwicklungsserver liest die Datei selbst neu ein; nach „npm start“ den Server neu starten.', 'A running dev server reloads the file by itself; after “npm start”, restart the server.')));
    } catch (err) {
      console.log(red(`✗ ${res(err.message)}`));
      process.exitCode = 1;
    }
  } else console.log(tr('Nichts gespeichert.', 'Nothing saved.'));
  rl.close();
}
