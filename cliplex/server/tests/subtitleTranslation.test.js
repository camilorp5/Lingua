import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
let service;

before(async () => {
  // La caché lee CLIP_CACHE_FILE al importarse: se usa un archivo temporal.
  dir = await mkdtemp(join(tmpdir(), 'translations-'));
  process.env.CLIP_CACHE_FILE = join(dir, 'cache.json');
  service = await import('../services/subtitleTranslation.js');
});

after(async () => {
  delete process.env.CLIP_CACHE_FILE;
  await rm(dir, { recursive: true, force: true });
});

test('normalizeTranslationLines limpia el texto y rechaza listas inválidas', () => {
  const { normalizeTranslationLines, MAX_TRANSLATION_LINES } = service;
  assert.deepEqual(normalizeTranslationLines(['  olá   mundo ', 'tudo&amp;bem']), ['olá mundo', 'tudo&bem']);
  assert.equal(normalizeTranslationLines([]), null);
  assert.equal(normalizeTranslationLines(['ok', 3]), null);
  assert.equal(normalizeTranslationLines(['ok', '   ']), null);
  assert.equal(normalizeTranslationLines(Array(MAX_TRANSLATION_LINES + 1).fill('a')), null);
});

test('traduce una vez y después responde desde la caché', async () => {
  let calls = 0;
  const translate = async ({ lines }) => {
    calls += 1;
    return lines.map((line) => `ES: ${line}`);
  };
  const input = { lines: ['bom dia', 'tudo bem'], from: 'pt', to: 'es' };
  assert.deepEqual(await service.getLineTranslations(input, { translate }), ['ES: bom dia', 'ES: tudo bem']);
  assert.deepEqual(await service.getLineTranslations(input, { translate }), ['ES: bom dia', 'ES: tudo bem']);
  assert.equal(calls, 1);
});

test('falla si el modelo no devuelve una traducción por línea', async () => {
  const translate = async () => ['solo una'];
  await assert.rejects(
    service.getLineTranslations({ lines: ['uno', 'dos'], from: 'pt', to: 'en' }, { translate }),
    { status: 502 }
  );
});
