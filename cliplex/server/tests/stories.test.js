import test from 'node:test';
import assert from 'node:assert/strict';
import { clearStoryListCache, getStoriesForVault, getStoryWordCount, normalizeStory } from '../services/stories.js';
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
