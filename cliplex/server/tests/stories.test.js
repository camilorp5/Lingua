import test from 'node:test';
import assert from 'node:assert/strict';
import { clearFailedStoryWords, clearStoryListCache, getStoriesForVault, getStoriesForVaultDetailed, getStoryWordCount, normalizeStory, selectStoriesByCoverage } from '../services/stories.js';
import { gradeStory, parseStory, storyPlainText } from '../../src/utils/games/story.js';

const filler = Array.from({ length: 40 }, (_, index) => `palavra${index}`).join(' ');

test('normalizeStory keeps exact marked words, marks loose ones and drops foreign markers', () => {
  const story = normalizeStory({
    title: 'Um [[dia]]',
    story: `Comprei um [[chapéu]] e um [[gato]]. O Chapéu era azul e o boné também. ${filler}`
  }, ['chapéu', 'boné'], 'pt');
  assert.ok(story);
  assert.equal(story.title, 'Um dia');
  assert.match(story.text, /\[\[chapéu\]\] e um gato/);
  assert.match(story.text, /O \[\[Chapéu\]\]/);
  assert.match(story.text, /\[\[boné\]\]/);
});

test('normalizeStory rejects stories that miss a word or change its form', () => {
  assert.equal(normalizeStory({ title: 't', story: `Os [[chapéus]] e o [[boné]]. ${filler}` }, ['chapéu', 'boné'], 'pt'), null);
  assert.equal(normalizeStory({ title: 't', story: 'Curta: [[chapéu]] [[boné]].' }, ['chapéu', 'boné'], 'pt'), null);
});

test('getStoryWordCount uses 2 to 4 words', () => {
  assert.equal(getStoryWordCount(2), 2);
  assert.equal(getStoryWordCount(3), 3);
  assert.ok([3, 4].includes(getStoryWordCount(30)));
});

function memoryStore(stories = []) {
  return {
    stories,
    list: async (lang) => stories.filter((story) => story.lang === lang),
    write: async (story) => {
      const id = `s${stories.length + 1}`;
      stories.push({ id, ...story });
      return id;
    }
  };
}

test('getStoriesForVault prefers stories fully inside the vault and needs at least 2 hits', async () => {
  clearStoryListCache();
  const store = memoryStore([
    { id: 'a', lang: 'pt', text: 'x', words: ['chapéu', 'boné', 'polvo'] },
    { id: 'b', lang: 'pt', text: 'x', words: ['chapéu', 'boné', 'saudade'] },
    { id: 'c', lang: 'pt', text: 'x', words: ['chapéu', 'rolê', 'saudade'] },
    { id: 'd', lang: 'es', text: 'x', words: ['chapéu', 'boné'] }
  ]);
  const stories = await getStoriesForVault('pt', ['Chapéu', 'boné', 'polvo'], { store, count: 5, now: 1 });
  assert.deepEqual(stories.map((story) => story.id), ['a', 'b']);
});

test('getStoriesForVault generates and stores new stories only when allowed', async () => {
  clearStoryListCache();
  const store = memoryStore();
  const generate = async ({ words }) => ({ title: 'Nova', story: `${words.map((word) => `[[${word}]]`).join(' e ')}. ${filler}` });
  const none = await getStoriesForVault('pt', ['chapéu', 'boné', 'polvo'], { store, generate, now: 1 });
  assert.equal(none.length, 0);
  clearStoryListCache();
  const created = await getStoriesForVault('pt', ['chapéu', 'boné', 'polvo'], { store, generate, allowGenerate: () => true, now: 2 });
  assert.equal(created.length, 2);
  assert.equal(store.stories.length, 2);
  created.forEach((story) => assert.ok(story.words.length >= 2));
});

test('parseStory blanks only vault words and grades answers', () => {
  const segments = parseStory('O [[Chapéu]] e o [[polvo]] do [[boné]].', ['chapéu', 'boné']);
  assert.deepEqual(segments.map((segment) => segment.type), ['text', 'blank', 'text', 'word', 'text', 'blank', 'text']);
  const grades = gradeStory(segments, { 1: 'chapéu', 2: 'bone' });
  assert.deepEqual(grades, { 1: 'exact', 2: 'accents' });
  assert.equal(storyPlainText('O [[Chapéu]] azul'), 'O Chapéu azul');
});

test('getStoriesForVault answers at once when it already has stories and generates in the background', async () => {
  clearStoryListCache();
  const store = memoryStore([{ id: 'a', lang: 'pt', text: 'x', words: ['chapéu', 'boné'] }]);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const generate = async ({ words }) => {
    await gate;
    return { title: 'Nova', story: `${words.map((word) => `[[${word}]]`).join(' e ')}. ${filler}` };
  };
  const stories = await getStoriesForVault('pt', ['chapéu', 'boné', 'polvo'], { store, generate, allowGenerate: () => true, now: 3 });
  assert.deepEqual(stories.map((story) => story.id), ['a']);
  release();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(store.stories.length, 3);
});

const okStory = async ({ words }) => ({ title: 'Nova', story: `${words.map((word) => `[[${word}]]`).join(' e ')}. ${filler}` });

test('selectStoriesByCoverage: cada historia elegida aporta palabras nuevas antes de repetir', () => {
  const candidates = [
    { story: { id: 'ab' }, keys: ['a', 'b'], complete: true, sort: 0.1 },
    { story: { id: 'ab2' }, keys: ['a', 'b'], complete: true, sort: 0.2 },
    { story: { id: 'cd' }, keys: ['c', 'd'], complete: true, sort: 0.3 },
    { story: { id: 'ce' }, keys: ['c', 'e'], complete: true, sort: 0.4 }
  ];
  // "e" es nueva (peso 4): la historia que la contiene va primero.
  const weightOf = (key) => (key === 'e' ? 4 : 1);
  assert.deepEqual(selectStoriesByCoverage(candidates, weightOf, 3).map(({ story }) => story.id), ['ce', 'ab', 'cd']);
});

test('getStoriesForVault: con historias de sobra, una palabra NUEVA sin historia se escribe y sale ya', async () => {
  clearStoryListCache();
  clearFailedStoryWords();
  const old = ['chapéu', 'boné', 'polvo', 'rolê'];
  const store = memoryStore(Array.from({ length: 6 }, (_, index) => (
    { id: `o${index}`, lang: 'pt', text: 'x', words: [old[index % 4], old[(index + 1) % 4]] }
  )));
  const vault = [...old, 'aconchegar'];
  const result = await getStoriesForVaultDetailed('pt', vault, {
    store, generate: okStory, allowGenerate: () => true, newWords: ['aconchegar'], now: 10, random: () => 0.3
  });
  assert.ok(result.stories[0].words.includes('aconchegar'), JSON.stringify(result.stories[0].words));
  assert.equal(result.stories.length, 5);
  assert.deepEqual(result.pendingWords, []);
  assert.ok(store.stories.some((story) => story.words.includes('aconchegar')));
});

test('getStoriesForVault: palabras antiguas sin historia se escriben en segundo plano y se avisan', async () => {
  clearStoryListCache();
  clearFailedStoryWords();
  const store = memoryStore(Array.from({ length: 5 }, (_, index) => ({ id: `o${index}`, lang: 'pt', text: 'x', words: ['chapéu', 'boné'] })));
  const result = await getStoriesForVaultDetailed('pt', ['chapéu', 'boné', 'soneca'], {
    store, generate: okStory, allowGenerate: () => true, now: 11
  });
  assert.equal(result.stories.length, 5);
  assert.deepEqual(result.pendingWords, ['soneca']);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(store.stories.some((story) => story.words.includes('soneca')));
});

test('getStoriesForVault: si la palabra nueva tarda, la partida empieza y la historia queda para después', async () => {
  clearStoryListCache();
  clearFailedStoryWords();
  const store = memoryStore([{ id: 'a', lang: 'pt', text: 'x', words: ['chapéu', 'boné'] }]);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const slow = async (input) => { await gate; return okStory(input); };
  const result = await getStoriesForVaultDetailed('pt', ['chapéu', 'boné', 'saideira'], {
    store, generate: slow, allowGenerate: () => true, newWords: ['saideira'], now: 12, newWordWaitMs: 5
  });
  assert.deepEqual(result.stories.map((story) => story.id), ['a']);
  assert.deepEqual(result.pendingWords, ['saideira']);
  release();
});

test('getStoriesForVault: una palabra con la que el modelo falla no se reintenta en cada partida', async () => {
  clearStoryListCache();
  clearFailedStoryWords();
  const store = memoryStore(Array.from({ length: 5 }, (_, index) => ({ id: `o${index}`, lang: 'pt', text: 'x', words: ['chapéu', 'boné'] })));
  let calls = 0;
  const bad = async () => { calls += 1; return { title: '', story: 'nada' }; };
  const options = { store, generate: bad, allowGenerate: () => true, newWords: ['xyzzy'], now: 20 };
  await getStoriesForVaultDetailed('pt', ['chapéu', 'boné', 'xyzzy'], options);
  const afterFirst = calls;
  assert.ok(afterFirst > 0);
  const second = await getStoriesForVaultDetailed('pt', ['chapéu', 'boné', 'xyzzy'], { ...options, now: 21 });
  assert.equal(calls, afterFirst);
  assert.deepEqual(second.pendingWords, []);
});
