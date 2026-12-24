// Registro de palabras sin completar: se guardan, se retoman y salen al completarse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPendingWords, MAX_PENDING_WORDS } from '../services/pendingWords.js';
import { createClipImprover } from '../services/clipImprover.js';
import { toSearchEntry } from '../services/searchResultStore.js';
import { hasBackgroundYouTubeQuota, markYouTubeQuotaExhausted, resetYouTubeQuotaUsage } from '../security/youtubeQuota.js';

const HOUR = 60 * 60 * 1000;
const clips = (count, prefix = 'v') => Array.from({ length: count }, (_, index) => ({ videoId: `${prefix}${index}`, startSec: 0, endSec: 5 }));

function memoryStore() {
  const store = { document: null, writes: 0, down: false };
  store.read = async () => { if (store.down) throw new Error('caído'); return structuredClone(store.document); };
  store.write = async (key, value) => { if (store.down) throw new Error('caído'); store.writes += 1; store.document = structuredClone(value); };
  return store;
}
const word = (name) => ({ key: `v6:pt:${name}`, word: name, lang: 'pt', reason: 'quota' });

test('el registro sobrevive a un reinicio, no se repite y no escribe de más', async () => {
  const store = memoryStore();
  const first = createPendingWords({ store });
  await Promise.all([first.add(word('topa')), first.add(word('pousar')), first.add(word('topa'))]);
  const second = createPendingWords({ store });
  assert.deepEqual((await second.list()).map((item) => item.word).sort(), ['pousar', 'topa']);
  await second.remove('v6:pt:topa');
  const { writes } = store;
  await second.remove('v6:pt:nunca');
  assert.equal(store.writes, writes);
  assert.deepEqual((await createPendingWords({ store }).list()).map((item) => item.word), ['pousar']);
});

test('si Qdrant falla, lo anotado se guarda en cuanto vuelve', async () => {
  const store = memoryStore();
  store.down = true;
  const pending = createPendingWords({ store });
  await pending.add(word('topa'));
  assert.equal((await pending.list()).length, 1);
  store.down = false;
  await pending.list();
  assert.equal(store.document.words[0].word, 'topa');
});

test('el registro tiene un tope', async () => {
  const pending = createPendingWords({ store: memoryStore() });
  await Promise.all(Array.from({ length: MAX_PENDING_WORDS + 5 }, (_, index) => pending.add(word(`p${index}`))));
  const list = await pending.list();
  assert.equal(list.length, MAX_PENDING_WORDS);
  assert.equal(list.at(-1).word, `p${MAX_PENDING_WORDS + 4}`);
});

function setup(entries, search) {
  const state = { quota: true, time: 1000 * HOUR };
  const store = new Map(Object.entries(entries));
  const pendingWords = createPendingWords({ store: memoryStore(), now: () => state.time });
  const improver = createClipImprover({
    readEntry: async (key) => store.get(key),
    saveEntry: async (key, entry) => { store.set(key, entry); },
    getIsExcluded: async () => () => false,
    hasQuota: () => state.quota,
    pendingWords,
    search,
    now: () => state.time
  });
  // Otra persona entra a la app: su bóveda no tiene ninguna de estas palabras.
  const enter = async () => {
    const chosen = improver.enqueue(await improver.listRegistered(async () => store), { allowYouTube: () => state.quota });
    await improver.idle();
    return chosen;
  };
  return { state, store, pendingWords, enter };
}
const findsOne = async (name, lang, existing, { youtube }) => ({ kept: existing, added: youtube() ? clips(15 - existing.length, 'n') : [], incomplete: false });

for (const [name, entry] of [
  ['quedan videos', { status: 200, body: clips(14), gap: true, attempts: 2 }],
  ['no quedaba ninguno', { status: 404, body: { error: 'x' }, gap: true, expiresAt: Infinity }]
]) {
  test(`video eliminado sin cuota (${name}): se completa cuando otra persona entra y hay cuota`, async () => {
    const key = 'v6:pt:topa';
    const { state, store, pendingWords, enter } = setup({ [key]: entry }, findsOne);
    await pendingWords.add(word('topa'));
    state.quota = false;
    assert.deepEqual(await enter(), ['topa']);
    assert.equal(store.get(key).partial, true);
    assert.equal(store.get(key).tries, undefined, 'la falta de cuota no cuenta como fallo');
    state.time += 5 * HOUR;
    assert.deepEqual(await enter(), [], 'sin cuota no se insiste');
    assert.equal((await pendingWords.list()).length, 1);
    state.quota = true;
    assert.deepEqual(await enter(), ['topa']);
    assert.equal(store.get(key).body.length, 15);
    assert.deepEqual(await pendingWords.list(), []);
  });
}

test('una palabra registrada sin nada guardado no se da por «sin videos» si falta cupo', async () => {
  const { state, store, pendingWords, enter } = setup({}, async () => { state.quota = false; return { kept: [], added: [], incomplete: true }; });
  await pendingWords.add(word('nova'));
  assert.deepEqual(await enter(), ['nova']);
  assert.equal(store.size, 0);
  assert.equal((await pendingWords.list()).length, 1);
});

test('un error la deja registrada y no se insiste enseguida', async () => {
  let calls = 0;
  const { state, pendingWords, enter } = setup({ 'v6:pt:topa': { status: 200, body: clips(3) } }, async () => { calls += 1; throw new Error('caído'); });
  await pendingWords.add(word('topa'));
  await enter();
  assert.deepEqual(await enter(), []);
  state.time += HOUR;
  await enter();
  assert.equal(calls, 2);
  assert.equal((await pendingWords.list()).length, 1);
});

test('las que otro ya completó salen del registro', async () => {
  const { pendingWords, enter } = setup({ 'v6:pt:topa': { status: 200, body: clips(15) } }, findsOne);
  await pendingWords.add(word('topa'));
  assert.deepEqual(await enter(), []);
  assert.deepEqual(await pendingWords.list(), []);
});

test('un «sin videos» incompleto conserva sus reintentos en Qdrant', () => {
  const payload = { key: 'k', status: 404, error: 'e', expiresAt: 9, partial: true, partialSince: 5, tries: 2 };
  assert.deepEqual(toSearchEntry(payload), { status: 404, body: { error: 'e' }, expiresAt: 9, partial: true, partialSince: 5, tries: 2 });
});

test('si YouTube dice que la cuota se agotó, se respeta hasta el día siguiente', () => {
  const day = new Date('2026-12-10T12:00:00Z');
  markYouTubeQuotaExhausted(day);
  assert.equal(hasBackgroundYouTubeQuota(day), false);
  assert.equal(hasBackgroundYouTubeQuota(new Date('2026-12-11T12:00:00Z')), true);
  resetYouTubeQuotaUsage();
});
