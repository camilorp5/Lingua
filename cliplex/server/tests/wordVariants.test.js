import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// La caché se resuelve al importar cacheStore: se apunta a un archivo temporal antes.
const cacheDirectory = await mkdtemp(join(tmpdir(), 'cliplex-variants-test-'));
process.env.CLIP_CACHE_FILE = join(cacheDirectory, 'cache.json');
const { getWordVariants, selectWordVariants } = await import('../services/wordVariants.js');

const originalFetch = globalThis.fetch;
let calls;
let nextResponse;

before(() => {
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), body: JSON.parse(options.body) });
    return nextResponse();
  };
});
beforeEach(() => {
  calls = [];
  process.env.GROQ_API_KEY = 'test-key';
});
after(async () => {
  globalThis.fetch = originalFetch;
  await rm(cacheDirectory, { recursive: true, force: true });
});

const answer = (content) => () => new Response(
  JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }),
  { status: 200, headers: { 'content-type': 'application/json' } }
);

test('selectWordVariants: máx. 3, descarta ambiguas y la propia palabra', () => {
  const result = selectWordVariants('comer', {
    partOfSpeech: 'verb',
    inflects: true,
    forms: [
      { form: 'como', ambiguous: true },
      { form: 'Comeu', ambiguous: false },
      { form: 'comer', ambiguous: false },
      { form: 'comendo', ambiguous: false },
      { form: 'comido', ambiguous: false }
    ]
  });
  assert.deepEqual(result.variants, ['comeu', 'comendo', 'comido']);
});

test('selectWordVariants: descarta formato inválido y solo mira las 5 primeras candidatas', () => {
  const result = selectWordVariants('falar', {
    partOfSpeech: 'verb',
    inflects: true,
    forms: [
      { form: 'fal0u!', ambiguous: false },
      { form: 'falando', ambiguous: false },
      { form: 'fala', ambiguous: true },
      { form: '', ambiguous: false },
      { form: 'falei', ambiguous: false },
      { form: 'falamos', ambiguous: false }
    ]
  });
  assert.deepEqual(result.variants, ['falando', 'falei']);
});

test('selectWordVariants: sustantivos sin variantes', () => {
  assert.deepEqual(
    selectWordVariants('mesa', { partOfSpeech: 'noun', inflects: false, forms: [{ form: 'mesas', ambiguous: false }] }).variants,
    []
  );
});

test('getWordVariants usa Groq una sola vez por palabra e idioma (caché)', async () => {
  nextResponse = answer({
    partOfSpeech: 'verb',
    inflects: true,
    forms: [{ form: 'acuado', ambiguous: false }, { form: 'acuada', ambiguous: false }, { form: 'acuou', ambiguous: false }]
  });
  const first = await getWordVariants('Acuar', 'pt');
  const second = await getWordVariants('acuar', 'pt');
  assert.deepEqual(first.variants, ['acuado', 'acuada', 'acuou']);
  assert.equal(first.source, 'groq');
  assert.deepEqual(second, first);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.groq.com/openai/v1/chat/completions');
});

test('getWordVariants: 429 de Groq → búsqueda exacta marcada como rate-limited', async () => {
  nextResponse = () => new Response(JSON.stringify({ error: { message: 'Rate limit' } }), {
    status: 429,
    headers: { 'content-type': 'application/json', 'retry-after': '60' }
  });
  const result = await getWordVariants('correr', 'pt');
  assert.deepEqual(result.variants, []);
  assert.equal(result.source, 'rate-limited');
});

test('getWordVariants: sin GROQ_API_KEY no llama a la API', async () => {
  delete process.env.GROQ_API_KEY;
  const result = await getWordVariants('nadar', 'pt');
  assert.equal(result.source, 'disabled');
  assert.equal(calls.length, 0);
});
