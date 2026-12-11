import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOGS, setUiLanguage, t } from '../../src/i18n/index.js';

const SRC = new URL('../../src/', import.meta.url).pathname;

function listSources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'i18n' ? [] : listSources(path);
    return /\.jsx?$/.test(name) ? [path] : [];
  });
}

// Primer argumento de cada t(...) / tk(...) y cada <T k="...">: todos sus textos literales
// (incluidos los dos lados de un ternario: t(n === 1 ? 'palabra' : 'palabras')).
function extractKeys(code) {
  const keys = new Set();
  const callPattern = /(?<![\w.])tk?\(/g;
  for (let match = callPattern.exec(code); match; match = callPattern.exec(code)) {
    let depth = 0;
    let index = match.index + match[0].length;
    let quote = null;
    let current = '';
    for (; index < code.length; index += 1) {
      const char = code[index];
      if (quote) {
        if (char === '\\') { current += code[index + 1]; index += 1; continue; }
        if (char === quote) { keys.add(current); quote = null; current = ''; continue; }
        current += char;
        continue;
      }
      if (char === "'" || char === '"') { quote = char; continue; }
      if (char === '(' || char === '{' || char === '[') depth += 1;
      else if (char === ')' || char === '}' || char === ']') { if (depth === 0) break; depth -= 1; }
      else if (char === ',' && depth === 0) break;
    }
  }
  for (const [, key] of code.matchAll(/<T\s+k="([^"]+)"/g)) keys.add(key);
  return keys;
}

const keys = new Set();
for (const file of listSources(SRC)) {
  for (const key of extractKeys(readFileSync(file, 'utf8'))) if (key) keys.add(key);
}

test('se encuentran los textos de la interfaz', () => {
  assert.ok(keys.size > 300, `solo ${keys.size} textos`);
  assert.ok(keys.has('Añadir {count} a mi bóveda'));
  assert.ok(keys.has('palabras') || keys.has('{count} palabras'));
});

for (const [lang, catalog] of Object.entries(CATALOGS)) {
  test(`todos los textos están traducidos a «${lang}»`, () => {
    const missing = [...keys].filter((key) => typeof catalog[key] !== 'string' || !catalog[key].trim());
    assert.deepEqual(missing, []);
  });

  test(`las traducciones a «${lang}» conservan las variables y negritas`, () => {
    const placeholders = (text) => (text.match(/\{\w+\}/g) || []).sort();
    for (const [key, value] of Object.entries(catalog)) {
      assert.deepEqual(placeholders(value), placeholders(key), key);
      assert.equal(value.split('**').length, key.split('**').length, key);
    }
  });
}

test('t() traduce, interpola y vuelve al español si falta la clave', () => {
  setUiLanguage('en');
  assert.equal(t('Añadir {count} a mi bóveda', { count: 3 }), 'Add 3 to my vault');
  assert.equal(t('Texto sin traducir'), 'Texto sin traducir');
  setUiLanguage('ko');
  assert.equal(t('Añadir'), 'Añadir');
  setUiLanguage('es');
  assert.equal(t('{count} palabras', { count: 2 }), '2 palabras');
});
