// .env lesen und gezielt ändern, ohne Kommentare oder fremde Einträge anzufassen.
//
// Next.js liest die Datei mit dotenv und ersetzt danach „$NAME“ durch andere Variablen. Damit ein
// Passwort wie „ab$cd“ unverändert ankommt, wird jedes „$“ als „\$“ geschrieben. Sonst behält dotenv
// Backslashes bei; in doppelten Anführungszeichen macht es aus „\n“ einen Zeilenumbruch – deshalb
// bevorzugt einfache Anführungszeichen, ersatzweise Backticks.
import { existsSync, readFileSync, writeFileSync, copyFileSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { L } from '../i18n-core.js';

export const MAX_LEN = 4000;

export function envPaths(root) {
  return { env: join(root, '.env'), example: join(root, '.env.example'), backup: join(root, '.env.bak') };
}

// Wert prüfen; gibt eine Fehlermeldung zurück oder null.
export function invalid(value) {
  if (typeof value !== 'string') return L('kein Text', 'not text');
  if (value.length > MAX_LEN) return L(`länger als ${MAX_LEN} Zeichen`, `longer than ${MAX_LEN} characters`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return L('enthält Zeilenumbrüche oder Steuerzeichen', 'contains line breaks or control characters');
  if (value.includes("'") && value.includes('`') && (value.includes('"') || /\\[nr]/.test(value))) {
    return L(
      'enthält zugleich \', ` und " – so lässt sich der Wert in der .env nicht sicher ablegen',
      'contains \', ` and " at once – the value cannot be stored safely in the .env like this',
    );
  }
  return null;
}

export function encode(value) {
  if (value === '') return '';
  const v = value.replace(/\$/g, '\\$');
  if (/^[\w.,:@\/+=\-*\[\]]+$/.test(value) && !value.includes('$')) return value; // ohne Anführungszeichen lesbar
  if (!value.includes("'")) return `'${v}'`;
  if (!value.includes('`')) return `\`${v}\``;
  return `"${v}"`;
}

// Derselbe Ausdruck wie in dotenv (node_modules/@next/env), damit die Gegenprobe zählt.
// Verweise auf andere Variablen („$NAME“) bleiben stehen; „\$“ wird wie bei Next zu „$“.
const LINE = /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/gm;

export function parse(text) {
  const src = text.replace(/^﻿/, '').replace(/\r\n?/gm, '\n');
  const out = {};
  let m;
  LINE.lastIndex = 0;
  while ((m = LINE.exec(src)) != null) {
    let v = (m[2] || '').trim();
    const q = v[0];
    v = v.replace(/^(['"`])([\s\S]*)\1$/gm, '$2');
    if (q === '"') v = v.replace(/\\n/g, '\n').replace(/\\r/g, '\r');
    out[m[1]] = v.replace(/\\\$/g, '$');
  }
  return out;
}

export function readEnv(root) {
  const { env } = envPaths(root);
  if (!existsSync(env)) return { exists: false, text: '', values: {} };
  const text = readFileSync(env, 'utf8');
  return { exists: true, text, values: parse(text) };
}

const lineRe = (key) => new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`);
const commentRe = (key) => new RegExp(`^\\s*#\\s*${key}\\s*=`);

// changes: { KEY: 'wert' } – leerer Text leert den Eintrag, die Zeile bleibt als Vorlage stehen.
export function applyChanges(text, changes) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text === '' ? [] : text.split(/\r?\n/);
  const appended = [];
  for (const [key, value] of Object.entries(changes)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) throw new Error(L(`Ungültiger Name: ${key}`, `Invalid name: ${key}`));
    const line = `${key}=${encode(value)}`;
    const hits = lines.map((l, i) => (lineRe(key).test(l) ? i : -1)).filter((i) => i >= 0);
    if (hits.length) {
      lines[hits[0]] = line;
      // Doppelte Einträge entfernen (bei dotenv gewinnt sonst der letzte)
      for (const i of hits.slice(1).reverse()) lines.splice(i, 1);
      continue;
    }
    if (value === '') continue; // nichts zu leeren
    const c = lines.findIndex((l) => commentRe(key).test(l));
    if (c >= 0) lines.splice(c + 1, 0, line);
    else appended.push(line);
  }
  if (appended.length) {
    while (lines.length && lines.at(-1).trim() === '') lines.pop();
    lines.push('', '# Eingetragen vom Einrichtungsassistenten', ...appended);
  }
  let out = lines.join(eol);
  if (!out.endsWith(eol)) out += eol;
  return out;
}

// Schreibt die Änderungen in .env. Fehlt die Datei, dient .env.example als Vorlage.
// Vorher wird die alte Datei als .env.bak gesichert.
export function writeEnv(root, changes) {
  for (const [k, v] of Object.entries(changes)) {
    const err = invalid(v);
    if (err) throw Object.assign(new Error(`${k}: ${err}`), { status: 400 });
  }
  const p = envPaths(root);
  const existed = existsSync(p.env);
  const base = existed ? readFileSync(p.env, 'utf8') : existsSync(p.example) ? readFileSync(p.example, 'utf8') : '';
  const next = applyChanges(base, changes);
  // Gegenprobe: liest dotenv genau das zurück, was eingetragen werden sollte – und alles andere wie vorher?
  const before = parse(base), back = parse(next);
  for (const k of new Set([...Object.keys(before), ...Object.keys(back), ...Object.keys(changes)])) {
    const want = k in changes ? changes[k] : before[k];
    if ((back[k] ?? '') !== (want ?? '')) throw new Error(L(`${k} ließ sich nicht verlustfrei in die .env schreiben`, `${k} could not be written to the .env without loss`));
  }
  if (existed) {
    if (next === base) return { changed: false, created: false, backup: false };
    copyFileSync(p.env, p.backup);
  }
  // Erst in eine Nebendatei, dann umbenennen – ein Absturz hinterlässt keine halbe .env.
  const tmp = `${p.env}.tmp-${process.pid}`;
  writeFileSync(tmp, next, { encoding: 'utf8', mode: 0o600 });
  try {
    renameSync(tmp, p.env);
  } catch {
    // Windows: gesperrt (etwa vom Editor) – dann direkt schreiben
    writeFileSync(p.env, next, { encoding: 'utf8', mode: 0o600 });
    try { unlinkSync(tmp); } catch { /* egal */ }
  }
  return { changed: true, created: !existed, backup: existed };
}
