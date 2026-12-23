// Palabras con pocos videos: resultados incompletos, reintentos y búsqueda en contexto.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const dir = await mkdtemp(join(tmpdir(), 'clip-improver-'));
Object.assign(process.env, {
  CLIP_CACHE_FILE: join(dir, 'cache.json'), QDRANT_URL: 'http://qdrant.test', QDRANT_COLLECTION: 't', YOUTUBE_API_KEY: 'k', GROQ_API_KEY: 'g'
});
const { createPartialEntry, createSearchEntry, shouldImproveEntry } = await import('../cache/searchCache.js');
const { createClipImprover } = await import('../services/clipImprover.js');
const { selectSearchPhrases } = await import('../services/searchPhrases.js');
const { findAdditionalClipsForWord } = await import('../services/youtubeService.js');
const { getVideoPointId } = await import('../services/qdrantClient.js');

const id = (name) => name.padEnd(11, '_');
const clip = (name, startSec = 0) => ({ videoId: id(name), startSec, endSec: startSec + 5 });
const clips = (count, prefix = 'v') => Array.from({ length: count }, (_, index) => clip(`${prefix}${index}`));

// --- Servicios simulados ---
const originalFetch = globalThis.fetch;
let queries; // búsquedas de YouTube hechas
let results; // consulta -> videos
let transcripts; // video -> frase guardada en Qdrant
let quotaError;
before(() => {
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(String(input?.url || input));
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (url.host === 'qdrant.test') {
      const body = options.body ? JSON.parse(options.body) : {};
      if (url.pathname === '/collections/t/points' && options.method === 'POST') {
        const name = Object.keys(transcripts).find((video) => getVideoPointId(video) === body.ids[0]);
        return json({ result: name ? [{ payload: { videoId: name, language: 'pt', transcript: [{ text: transcripts[name], offset: 1000, duration: 3000 }] } }] : [] });
      }
      return json({ result: { points: [], next_page_offset: null } });
    }
    if (url.host === 'api.groq.com') {
      const isPhrases = JSON.parse(options.body).messages.some((message) => message.content.includes('YouTube search queries'));
      const content = isPhrases
        ? { queries: ['frase um', 'frase dois', 'frase três', 'frase quatro', 'frase cinco', 'frase seis'] }
        : { partOfSpeech: 'other', inflects: false, forms: [] };
      return json({ choices: [{ message: { content: JSON.stringify(content) } }] });
    }
    if (url.pathname.endsWith('/search')) {
      const q = url.searchParams.get('q');
      queries.push(q);
      if (quotaError === q) return json({ error: { message: 'quotaExceeded' } }, 403);
      return json({ items: (results[q] || []).map((name) => ({ id: { videoId: id(name) }, snippet: { title: name, channelTitle: 'c' } })) });
    }
    if (url.pathname.endsWith('/videos')) {
      return json({ items: url.searchParams.get('id').split(',').map((video) => ({ id: video, snippet: { defaultAudioLanguage: 'pt-BR' } })) });
    }
    return json({}, 404);
  };
});
beforeEach(() => {
  queries = [];
  results = {};
  transcripts = {};
  quotaError = null;
});
after(async () => {
  globalThis.fetch = originalFetch;
  await rm(dir, { recursive: true, force: true });
});

test('la palabra en contexto encuentra videos que la palabra suelta no trae', async () => {
  results = { topa: ['titulo1', 'titulo2'], 'frase um': ['contexto1'], 'frase dois': ['contexto2'] };
  transcripts = { [id('titulo1')]: 'só música', [id('titulo2')]: 'outra coisa', [id('contexto1')]: 'você topa sair hoje', [id('contexto2')]: 'ela topa tudo' };
  const { added, incomplete } = await findAdditionalClipsForWord('topa', 'pt');
  assert.deepEqual(added.map((item) => item.videoId).sort(), [id('contexto1'), id('contexto2')]);
  assert.equal(incomplete, false);
  assert.deepEqual(queries, ['topa', 'topa', 'frase um', 'frase dois', 'frase três']);
});

test('cada ronda prueba consultas distintas y conserva los clips que había', async () => {
  results = { 'frase quatro': ['nuevo'] };
  transcripts = { [id('nuevo')]: 'vai pousar agora' };
  const first = await findAdditionalClipsForWord('pousar', 'pt', [clip('viejo')], { round: 1 });
  assert.deepEqual(queries, ['frase quatro', 'frase cinco', 'frase seis']);
  assert.deepEqual([...first.kept, ...first.added].map((item) => item.videoId), [id('viejo'), id('nuevo')]);
  queries = [];
  await findAdditionalClipsForWord('pousar', 'pt', [], { round: 2 });
  assert.deepEqual(queries, ['pousar', 'pousar']);
});

test('si la cuota se agota a mitad, el resultado queda marcado como incompleto', async () => {
  results = { voar: ['bueno'] };
  transcripts = { [id('bueno')]: 'quero voar' };
  quotaError = 'frase um';
  const { added, incomplete } = await findAdditionalClipsForWord('voar', 'pt');
  assert.equal(added.length, 1);
  assert.equal(incomplete, true);
});

test('cuándo toca buscar más', () => {
  const legacy = { status: 200, body: clips(3) };
  assert.equal(shouldImproveEntry(legacy, { visible: 3 }), true, 'guardada antes de contar intentos');
  assert.equal(shouldImproveEntry({ status: 200, body: clips(15) }, { visible: 15 }), false);
  assert.equal(shouldImproveEntry({ status: 200, body: clips(15) }, { visible: 5 }), true, 'el usuario eliminó muchos');
  const once = createSearchEntry(clips(3), { now: 0 });
  assert.equal(shouldImproveEntry(once, { visible: 3, now: DAY - 1 }), false);
  assert.equal(shouldImproveEntry(once, { visible: 3, now: DAY }), true);
  const twice = createSearchEntry(clips(3), { previous: once, now: 0 });
  assert.equal(shouldImproveEntry(twice, { visible: 3, now: 6 * DAY }), false);
  const failed = createSearchEntry(clips(3), { incomplete: true, previous: createPartialEntry(clips(3), { tries: 1 }), now: 0 });
  assert.deepEqual([failed.partial, failed.tries], [true, 2]);
  assert.equal(shouldImproveEntry(failed, { visible: 3, now: 2 * DAY }), false);
  assert.equal(shouldImproveEntry(failed, { visible: 3, now: 3 * DAY }), true);
  assert.equal(shouldImproveEntry({ status: 404, body: {} }, { visible: 0 }), false);
});

function setup(words, search) {
  const store = new Map(Object.entries(words).map(([word, entry]) => [word, entry]));
  const improver = createClipImprover({
    readEntry: async (key) => store.get(key),
    saveEntry: async (key, entry) => store.set(key, entry),
    getIsExcluded: async () => (item) => item.videoId === id('prohibido'),
    search,
    now: () => 1000
  });
  const items = () => [...store].map(([key, entry]) => ({ key, word: key, lang: 'pt', entry, visible: entry.body.length }));
  return { store, improver, items };
}

test('mejora primero las que menos tienen, de una en una y sin perder clips', async () => {
  let running = 0;
  const { store, improver, items } = setup(
    { a: { status: 200, body: clips(9) }, b: { status: 200, body: clips(2) }, c: { status: 200, body: clips(5) }, d: { status: 200, body: clips(7) }, e: { status: 200, body: clips(15) } },
    async (word, lang, existing, { youtube }) => {
      running += 1;
      assert.equal(running, 1);
      youtube();
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      running -= 1;
      return { kept: existing, added: [clip('extra')], incomplete: false };
    }
  );
  assert.deepEqual(improver.enqueue(items(), { allowYouTube: () => true }), ['b', 'c', 'd']);
  // Otra petición mientras tanto no repite las que ya están en cola.
  assert.deepEqual(improver.enqueue(items(), { allowYouTube: () => true }), ['a']);
  await improver.idle();
  assert.equal(store.get('b').body.length, 3);
  assert.deepEqual([store.get('b').attempts, store.get('b').checkedAt], [1, 1000]);
  assert.deepEqual(improver.enqueue(items(), { allowYouTube: () => true }), []);
});

test('sin cupo de YouTube no cuenta como intento; un error no borra lo guardado', async () => {
  const { store, improver, items } = setup(
    { sincupo: { status: 200, body: [clip('prohibido'), clip('ok')] }, error: { status: 200, body: clips(2) } },
    async (word, lang, existing, { youtube }) => {
      if (word === 'error') throw new Error('Qdrant caído');
      youtube();
      return { kept: existing, added: [], incomplete: false };
    }
  );
  improver.enqueue(items(), { allowYouTube: () => false });
  await improver.idle();
  assert.deepEqual(store.get('sincupo'), { status: 200, body: [clip('ok')], partial: true, partialSince: 1000 });
  assert.equal(store.get('error').body.length, 2);
});

test('frases: sin operadores, repetidas, demasiado largas ni la palabra sola', () => {
  assert.deepEqual(
    selectSearchPhrases('topa', { queries: ['Topa', '"você topa" | -música', 'Você topa música', 'x'.repeat(61), 7, '!!!', 'topa um desafio'] }),
    ['você topa música', 'topa um desafio']
  );
});
