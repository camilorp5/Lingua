// Caché de búsquedas en dos niveles: disco (se borra en cada deploy) + almacén permanente.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
let cache;
let cacheStore;

function createMemoryStore() {
  const data = new Map();
  return {
    data,
    reads: 0,
    async readMany(keys) {
      this.reads += 1;
      return new Map(keys.filter((key) => data.has(key)).map((key) => [key, { status: 200, body: data.get(key).clips }]));
    },
    async write(key, entry) { data.set(key, entry); },
    async delete({ keys = [], lang }) {
      let count = 0;
      for (const key of [...data.keys()]) {
        if (keys.includes(key) || (lang && data.get(key).lang === lang)) { data.delete(key); count += 1; }
      }
      return count;
    }
  };
}

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'search-cache-'));
  process.env.CLIP_CACHE_FILE = join(dir, 'cache.json');
  cache = await import('../cache/searchCache.js');
  cacheStore = await import('../cache/cacheStore.js');
});

after(async () => {
  cache.setSearchResultStore(undefined);
  delete process.env.CLIP_CACHE_FILE;
  await rm(dir, { recursive: true, force: true });
});

const clip = (videoId) => ({ videoId, startSec: 1, endSec: 5 });

test('lo guardado con clips va también al almacén permanente y sobrevive a perder el disco', async () => {
  const store = createMemoryStore();
  cache.setSearchResultStore(store);
  const key = cache.getSearchCacheKey('pt', 'saudade');
  await cache.saveSearchEntry(key, { status: 200, body: [clip('aaaaaaaaaaa')] });
  assert.deepEqual(store.data.get(key), { lang: 'pt', word: 'saudade', clips: [clip('aaaaaaaaaaa')] });

  // Deploy en Render: el disco se vacía.
  await cacheStore.deleteCachedValues('searches', () => true);
  const entry = await cache.getSearchEntry(key);
  assert.deepEqual(entry, { status: 200, body: [clip('aaaaaaaaaaa')] });
  // Y se copia al disco: la siguiente lectura no va al almacén.
  const reads = store.reads;
  await cache.getSearchEntry(key);
  assert.equal(store.reads, reads);
});

test('varias palabras se leen del almacén en una sola petición', async () => {
  const store = createMemoryStore();
  cache.setSearchResultStore(store);
  await cacheStore.deleteCachedValues('searches', () => true);
  const words = ['boné', 'rolê', 'soneca'];
  for (const word of words) await store.write(cache.getSearchCacheKey('pt', word), { lang: 'pt', word, clips: [clip(`${word}xxxxxxxx`.slice(0, 11))] });
  const keys = [...words, 'nueva'].map((word) => cache.getSearchCacheKey('pt', word));
  const entries = await cache.getSearchEntries(keys);
  assert.equal(store.reads, 1);
  assert.equal(entries.size, 3);
  assert.equal(entries.has(cache.getSearchCacheKey('pt', 'nueva')), false);
});

test('los 404 no van al almacén permanente y purgar borra en ambos sitios', async () => {
  const store = createMemoryStore();
  cache.setSearchResultStore(store);
  await cache.saveSearchEntry(cache.getSearchCacheKey('pt', 'xyz'), { status: 404, body: { error: 'x' } }, { ttlMs: 1000 });
  assert.equal(store.data.size, 0);

  await cache.saveSearchEntry(cache.getSearchCacheKey('pt', 'casa'), { status: 200, body: [clip('bbbbbbbbbbb')] });
  await cache.saveSearchEntry(cache.getSearchCacheKey('en', 'house'), { status: 200, body: [clip('ccccccccccc')] });
  await cache.purgeSearchCacheForWord('pt', 'casa');
  assert.equal(await cache.getSearchEntry(cache.getSearchCacheKey('pt', 'casa')), null);
  await cache.purgeSearchCacheForLanguage('en');
  assert.equal(store.data.size, 0);
});

test('si el almacén falla, se sigue con el disco', async () => {
  cache.setSearchResultStore({
    readMany: async () => { throw new Error('Qdrant caído'); },
    write: async () => { throw new Error('Qdrant caído'); },
    delete: async () => { throw new Error('Qdrant caído'); }
  });
  const key = cache.getSearchCacheKey('pt', 'janela');
  await cache.saveSearchEntry(key, { status: 200, body: [clip('ddddddddddd')] });
  assert.deepEqual((await cache.getSearchEntry(key)).body, [clip('ddddddddddd')]);
  assert.equal(await cache.getSearchEntry(cache.getSearchCacheKey('pt', 'otra')), null);
});
