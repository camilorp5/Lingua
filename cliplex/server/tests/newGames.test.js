import test from 'node:test';
import assert from 'node:assert/strict';
import { buildClueLadder, getClueLevel, getGuessPoints } from '../../src/utils/games/guessWord.js';
import { buildLetterTiles, getTilePositions, gradeBuiltWord, isBuilderWord, toBuilderLetters } from '../../src/utils/games/wordBuilder.js';
import { createRandom } from '../../src/utils/games/gameWords.js';
import { sanitizeClues } from '../services/wordClues.js';
import { findWordImages } from '../services/wordImages.js';

test('clue ladder goes from hard to easy and never shows the word', () => {
  const ladder = buildClueLadder(
    { word: 'chapéu', meaning: 'Algo que se usa na cabeça.', example: 'Ele tirou o chapéu.' },
    { associations: ['sol', 'praia', 'cabeça'], category: 'Uma peça de roupa.', synonyms: ['boné'], opposite: '', definition: 'Cobre a cabeça.', sentence: 'Ele tirou o ___.' }
  );
  assert.deepEqual(ladder.map((clue) => clue.type), ['associations', 'category', 'synonyms', 'definition', 'sentence', 'letters', 'pattern']);
  ladder.slice(0, -1).forEach((clue) => assert.ok(!clue.text.toLowerCase().includes('chapéu'), clue.text));
  assert.match(ladder.at(-2).text, /6 letras/);
  assert.equal(ladder.at(-1).text, 'C _ _ P _ _');
  assert.equal(getClueLevel(0, 7), 'Difícil');
  assert.equal(getClueLevel(6, 7), 'Fácil');
  assert.equal(getGuessPoints(1), 10);
  assert.equal(getGuessPoints(99), 1);
});

test('clue ladder falls back to the card meaning and example without server clues', () => {
  const ladder = buildClueLadder({ word: 'polvo', meaning: 'Animal do mar com oito braços.', example: 'Comi polvo no jantar.' }, null);
  assert.deepEqual(ladder.map((clue) => clue.type), ['definition', 'sentence', 'letters', 'pattern']);
  assert.equal(ladder[1].text, 'Comi ____ no jantar.');
});

test('sanitizeClues hides the word and its forms', () => {
  const clues = sanitizeClues({
    known: true, associations: ['avião', 'decolagem', 'céu'], category: 'Uma ação.', synonyms: ['levantar voo'],
    opposite: 'pousar', definition: 'Quando o avião vai decolar do chão.', sentence: 'O avião decolou às 8h.'
  }, 'decolar');
  assert.deepEqual(clues.associations, ['avião', 'decolagem', 'céu'].filter((item) => !item.startsWith('decol')));
  assert.equal(clues.definition, 'Quando o avião vai ___ do chão.');
  assert.equal(clues.sentence, 'O avião ___ às 8h.');
  assert.equal(sanitizeClues({ known: false }, 'x'), null);
});

test('letter tiles contain the word letters plus distractors and grade the path', () => {
  assert.ok(isBuilderWord('chapéu'));
  assert.ok(!isBuilderWord('de nada'));
  assert.ok(!isBuilderWord('ab'));
  const tiles = buildLetterTiles('chapéu', 'pt', createRandom(3));
  const letters = toBuilderLetters('chapéu');
  assert.equal(tiles.length, letters.length + 3);
  const path = [];
  letters.forEach((letter) => path.push(tiles.find((tile) => tile.letter === letter && !path.includes(tile.id)).id));
  assert.equal(gradeBuiltWord(tiles, path, 'chapéu'), 'exact');
  assert.equal(gradeBuiltWord(tiles, path.slice().reverse(), 'chapéu'), 'wrong');
  const positions = getTilePositions(4);
  assert.equal(Math.round(positions[0].y), 12);
});

test('findWordImages puts Wikipedia lead images first, then Commons, without duplicates', async () => {
  const fetchImpl = async (url) => ({
    ok: true,
    json: async () => (url.includes('wikipedia.org')
      ? { query: { redirects: [{ from: 'Hats', to: 'Hat' }], pages: { 1: { title: 'Hat', pageimage: 'Fedora.jpg', thumbnail: { source: 'https://x/fedora.jpg' } } } } }
      : { query: { pages: {
        5: { index: 2, title: 'File:Bowler.jpg', imageinfo: [{ thumburl: 'https://x/bowler.jpg', descriptionurl: 'https://c/bowler' }] },
        6: { index: 1, title: 'File:Fedora.jpg', imageinfo: [{ thumburl: 'https://x/fedora2.jpg' }] }
      } } })
  });
  const result = await findWordImages({ word: 'chapéu', lang: 'pt' }, { queries: async () => ({ articles: ['Hats'], search: 'hat' }), fetchImpl });
  assert.deepEqual(result.images.map((image) => image.thumb), ['https://x/fedora.jpg', 'https://x/bowler.jpg']);
});
