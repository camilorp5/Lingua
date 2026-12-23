// Rotación de palabras en Fricción (src/utils/games/gameHistory.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRecentlyPlayed, normalizeGameHistory, recordGame } from '../../src/utils/games/gameHistory.js';
import { createRandom, pickGameEntries } from '../../src/utils/games/gameWords.js';
import { clearStoryListCache, getStoriesForVaultDetailed } from '../services/stories.js';

const vault = Array.from({ length: 40 }, (_, index) => ({ word: `palabra${index}` }));

function play(games, { statuses = {}, count = 5, words = vault, history } = {}) {
  const random = createRandom(7);
  const rounds = [];
  let current = history;
  for (let game = 0; game < games; game += 1) {
    const keys = pickGameEntries(words, { count, statuses, history: current, random }).map((entry) => entry.key);
    rounds.push(keys);
    current = recordGame(current, keys);
  }
  return { rounds, history: current };
}

test('recorre toda la bóveda antes de repetir', () => {
  const { rounds } = play(8);
  assert.equal(new Set(rounds.flat()).size, 40);
});

test('las dominadas salen aunque haya muchas rojas, y las rojas vuelven más a menudo', () => {
  const statuses = Object.fromEntries(vault.map(({ word }, index) => [word, index < 10 ? 'red' : 'green']));
  const { rounds } = play(40, { statuses });
  const times = (word) => rounds.flat().filter((key) => key === word).length;
  assert.ok(vault.every(({ word }) => times(word) > 0));
  const average = (list) => list.reduce((sum, { word }) => sum + times(word), 0) / list.length;
  assert.ok(average(vault.slice(0, 10)) > average(vault.slice(10)));
  // Ninguna palabra sale en dos partidas seguidas.
  rounds.slice(1).forEach((keys, index) => assert.ok(keys.every((key) => !rounds[index].includes(key))));
});

test('una palabra recién añadida sale en la partida siguiente, y luego descansa', () => {
  const { history } = play(20);
  const words = [...vault, { word: 'constructor' }];
  const { rounds } = play(3, { words, history });
  assert.deepEqual(rounds.map((keys) => keys.includes('constructor')), [true, false, false]);
});

test('historial dañado o vacío: se ignora lo que no vale', () => {
  assert.deepEqual(normalizeGameHistory(null), { games: 0, words: {}, stories: [] });
  assert.deepEqual(normalizeGameHistory({ games: 2, words: { a: 1, b: 'x', c: 9 }, stories: ['s', 3] }), { games: 2, words: { a: 1 }, stories: ['s'] });
  const history = recordGame({ games: 1, words: { a: 1 }, stories: ['x', 'y'] }, ['b'], ['x']);
  assert.deepEqual(history, { games: 2, words: { a: 1, b: 2 }, stories: ['y', 'x'] });
  assert.equal(isRecentlyPlayed(history, 'b'), true);
  assert.equal(isRecentlyPlayed(history, 'nunca'), false);
});

test('historias: primero las no vistas; las vistas completan de la más antigua a la más reciente', async () => {
  clearStoryListCache();
  const words = ['a', 'b', 'c', 'd', 'e', 'f'];
  const stories = [['s1', 'a', 'b'], ['s2', 'c', 'd'], ['s3', 'e', 'f']].map(([id, ...list]) => ({ id, lang: 'pt', text: 'x', words: list }));
  const store = { list: async () => stories };
  const get = async (options) => (await getStoriesForVaultDetailed('pt', words, { store, now: 1, ...options })).stories.map(({ id }) => id);
  assert.deepEqual(await get({ count: 2, recentStoryIds: ['s3', 's1'] }), ['s2', 's3']);
  // Una palabra nueva que acaba de salir no arrastra siempre su historia.
  assert.deepEqual(await get({ count: 1, newWords: ['a', 'b'], recentWords: ['a', 'b', 'c', 'd'] }), ['s3']);
});
