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
  assert.equal(normalizeTranslationLines(['   ', '[Música]']), null);
  assert.equal(normalizeTranslationLines(Array(MAX_TRANSLATION_LINES + 1).fill('a')), null);
});

test('normalizeTranslationLines conserva las líneas vacías y recorta las largas (no rechaza el clip)', () => {
  const { normalizeTranslationLines, MAX_TRANSLATION_LINE_LENGTH } = service;
  assert.deepEqual(normalizeTranslationLines(['[Música]', 'oi', 3, '   ']), ['', 'oi', '', '']);
  const [long] = normalizeTranslationLines(['a'.repeat(MAX_TRANSLATION_LINE_LENGTH + 50)]);
  assert.equal(long.length, MAX_TRANSLATION_LINE_LENGTH);
});

test('las líneas vacías no se envían al modelo y vuelven como ""', async () => {
  const sent = [];
  const translate = async ({ lines }) => {
    sent.push(lines);
    return lines.map((line) => `EN: ${line}`);
  };
  const result = await service.getLineTranslations({ lines: ['', 'olá', '', 'tchau'], from: 'pt', to: 'en' }, { translate, store: null });
  assert.deepEqual(result, ['', 'EN: olá', '', 'EN: tchau']);
  assert.deepEqual(sent, [['olá', 'tchau']]);
});

test('si el modelo junta líneas, divide el bloque y reintenta', async () => {
  const sent = [];
  const translate = async ({ lines }) => {
    sent.push(lines.length);
    // Con 4 líneas "se equivoca"; con bloques más pequeños responde bien.
    return lines.length === 4 ? ['todo junto'] : lines.map((line) => line.toUpperCase());
  };
  const result = await service.getLineTranslations({ lines: ['a1', 'b1', 'c1', 'd1'], from: 'pt', to: 'en' }, { translate, store: null });
  assert.deepEqual(result, ['A1', 'B1', 'C1', 'D1']);
  assert.deepEqual(sent, [4, 2, 2]);
});

test('traducción parcial: lo que falla queda vacío y no se guarda en Qdrant', async () => {
  const writes = [];
  const store = { read: async () => null, write: async (key, value) => writes.push(value) };
  // La línea "x" nunca se traduce bien.
  const translate = async ({ lines }) => (lines.includes('x2') ? [] : lines.map((line) => `T-${line}`));
  const result = await service.getLineTranslations({ lines: ['x2', 'y2'], from: 'pt', to: 'en' }, { translate, store });
  assert.deepEqual(result, ['', 'T-y2']);
  assert.equal(writes.length, 0);
});

test('lee de Qdrant lo traducido antes (sobrevive a reinicios) y guarda lo completo', async () => {
  const saved = new Map();
  const store = { read: async (key) => saved.get(key) ?? null, write: async (key, value) => saved.set(key, value) };
  let calls = 0;
  const translate = async ({ lines }) => {
    calls += 1;
    return lines.map((line) => `FR: ${line}`);
  };
  const input = { lines: ['bom', 'dia'], from: 'pt', to: 'fr' };
  await service.getLineTranslations(input, { translate, store });
  assert.equal(saved.size, 1);
  // Simula un reinicio: la caché en disco se pierde, Qdrant no.
  const [[key, value]] = saved;
  const freshStore = { read: async (k) => (k === key ? value : null), write: async () => {} };
  assert.deepEqual(await service.getCachedLineTranslations({ lines: ['bom', 'dia'], from: 'pt', to: 'fr' }, { store: freshStore }), ['FR: bom', 'FR: dia']);
  assert.equal(calls, 1);
});

test('si Qdrant falla, traduce igual con la caché en disco', async () => {
  const store = { read: async () => { throw new Error('caído'); }, write: async () => { throw new Error('caído'); } };
  const translate = async ({ lines }) => lines.map((line) => `DE: ${line}`);
  assert.deepEqual(await service.getLineTranslations({ lines: ['qdrant', 'off'], from: 'pt', to: 'de' }, { translate, store }), ['DE: qdrant', 'DE: off']);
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

test('falla con 502 si no se pudo traducir ninguna línea', async () => {
  const translate = async () => [];
  await assert.rejects(
    service.getLineTranslations({ lines: ['uno', 'dos'], from: 'pt', to: 'en' }, { translate }),
    { status: 502 }
  );
});

test('los errores de Groq (429) se propagan para que la app reintente', async () => {
  const translate = async () => { throw Object.assign(new Error('cuota'), { status: 429, retryAfterMs: 30_000 }); };
  await assert.rejects(
    service.getLineTranslations({ lines: ['tres', 'cuatro'], from: 'pt', to: 'en' }, { translate }),
    { status: 429, retryAfterMs: 30_000 }
  );
});
