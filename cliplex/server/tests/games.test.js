// Juegos de Fricción (src/utils/games/*).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blankWordInSentence, createRandom, getClue, pickGameEntries, toGridForm } from '../../src/utils/games/gameWords.js';
import { findPlacementForSelection, generateWordSearch, getLineCells } from '../../src/utils/games/wordSearch.js';
import { generateCrossword, getClueCells, isClueSolved, crosswordCellKey } from '../../src/utils/games/crossword.js';
import {
  buildMemoryDeck,
  getHangmanKeyboard,
  getHangmanState,
  gradeDictation,
  isSentenceOrderCorrect,
  scrambleSentence
} from '../../src/utils/games/miniGames.js';

const entries = ['chapéu', 'boné', 'saudade', 'rolê', 'soneca', 'parafuso', 'perrengue', 'tampar']
  .map((word) => ({ key: word, word, meaning: `significado de ${word}`, example: `Eu vi ${word} hoje.` }));

test('forma de cuadrícula: mayúsculas sin tildes; el coreano sigue en sílabas', () => {
  assert.equal(toGridForm('chapéu'), 'CHAPEU');
  assert.equal(toGridForm('São'), 'SAO');
  assert.deepEqual([...toGridForm('사랑')], ['사', '랑']);
});

test('elige palabras de la bóveda con las rojas primero y sin duplicados', () => {
  const vault = [{ word: 'casa' }, { word: 'Casa' }, { word: 'perro' }, { word: 'gato' }];
  const picked = pickGameEntries(vault, { statuses: { gato: 'red' }, random: createRandom(3) });
  assert.equal(picked.length, 3);
  assert.equal(picked[0].word, 'gato');
});

test('pista: significado, o la frase con la palabra tapada', () => {
  assert.equal(getClue({ word: 'boné', meaning: 'chapéu com aba', example: '' }), 'chapéu com aba');
  assert.equal(getClue({ word: 'boné', meaning: '', example: 'Perdi meu boné ontem.' }), 'Perdi meu ____ ontem.');
  assert.equal(blankWordInSentence('Nada aqui', 'boné'), '');
});

test('sopa de letras: todas las palabras colocadas se leen en la cuadrícula', () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const puzzle = generateWordSearch(entries, { random: createRandom(seed) });
    assert.ok(puzzle.placements.length >= 6, `semilla ${seed}: ${puzzle.placements.length} colocadas`);
    for (const placement of puzzle.placements) {
      const read = placement.cells.map(([r, c]) => puzzle.grid[r][c]).join('');
      assert.equal(read, toGridForm(placement.word));
    }
    assert.ok(puzzle.grid.every((row) => row.every((cell) => cell.length === 1)), 'sin casillas vacías');
  }
});

test('sopa de letras: la selección en línea recta encuentra la palabra en ambos sentidos', () => {
  const puzzle = generateWordSearch(entries.slice(0, 3), { random: createRandom(5) });
  const placement = puzzle.placements[0];
  const first = placement.cells[0];
  const last = placement.cells.at(-1);
  assert.equal(findPlacementForSelection(puzzle.placements, getLineCells(first, last)), placement);
  assert.equal(findPlacementForSelection(puzzle.placements, getLineCells(last, first)), placement);
  assert.equal(getLineCells([0, 0], [1, 2]), null, 'no es una línea recta');
});

test('crucigrama: las palabras se cruzan, las letras coinciden y la numeración es correcta', () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const puzzle = generateCrossword(entries.map((entry) => ({ ...entry, clue: entry.meaning })), { random: createRandom(seed), maxWords: 8 });
    assert.ok(puzzle.clues.length >= 4, `semilla ${seed}: ${puzzle.clues.length} palabras`);
    for (const clue of puzzle.clues) {
      const read = getClueCells(clue).map(([r, c]) => puzzle.cells[r][c]).join('');
      assert.equal(read, toGridForm(clue.word));
    }
    // Cada palabra (salvo la primera) comparte al menos una casilla con otra.
    const usage = new Map();
    puzzle.clues.forEach((clue) => getClueCells(clue).forEach(([r, c]) => usage.set(`${r},${c}`, (usage.get(`${r},${c}`) || 0) + 1)));
    const crossingWords = puzzle.clues.filter((clue) => getClueCells(clue).some(([r, c]) => usage.get(`${r},${c}`) > 1));
    assert.equal(crossingWords.length, puzzle.clues.length);
    const numbers = puzzle.clues.map((clue) => clue.number);
    assert.equal(Math.max(...numbers), new Set(puzzle.clues.map((clue) => `${clue.row},${clue.col}`)).size);
  }
});

test('crucigrama: se resuelve sin importar tildes ni mayúsculas', () => {
  const puzzle = generateCrossword([{ key: 'a', word: 'boné', clue: 'x' }, { key: 'b', word: 'ontem', clue: 'y' }], { random: createRandom(2) });
  const clue = puzzle.clues.find((item) => item.word === 'boné');
  const answers = {};
  getClueCells(clue).forEach(([r, c], index) => { answers[crosswordCellKey(r, c)] = 'boné'[index]; });
  assert.equal(isClueSolved(clue, puzzle.cells, answers), true);
  answers[crosswordCellKey(clue.row, clue.col)] = 'x';
  assert.equal(isClueSolved(clue, puzzle.cells, answers), false);
});

test('ahorcado: tildes, fallos y fin de partida', () => {
  assert.deepEqual(getHangmanState('boné', ['e']).masked, ['_', '_', '_', 'E']);
  const lost = getHangmanState('boné', ['x', 'y', 'z', 'w', 'k', 'q']);
  assert.equal(lost.lost, true);
  assert.equal(getHangmanState('boné', ['b', 'o', 'n', 'e']).won, true);
  const keyboard = getHangmanKeyboard('boné', 'ABCDEFGHIJLMNOPQRSTUVXZ', createRandom(1));
  for (const letter of ['B', 'O', 'N', 'E']) assert.ok(keyboard.includes(letter));
});

test('memorama, ordenar la frase y dictado', () => {
  const deck = buildMemoryDeck(entries.slice(0, 3), createRandom(1));
  assert.equal(deck.length, 6);
  assert.equal(new Set(deck.map((card) => card.pairKey)).size, 3);

  const sentence = 'Eu perdi meu boné ontem.';
  const tokens = scrambleSentence(sentence, createRandom(4));
  assert.notEqual(tokens.map((token) => token.text).join(' '), sentence);
  const ordered = [...tokens].sort((left, right) => Number(left.id.slice(1)) - Number(right.id.slice(1)));
  assert.equal(isSentenceOrderCorrect(ordered, sentence), true);
  assert.equal(isSentenceOrderCorrect(tokens, sentence), false);

  assert.equal(gradeDictation('Boné', 'boné'), 'exact');
  assert.equal(gradeDictation('bone', 'boné'), 'accents');
  assert.equal(gradeDictation('bote', 'boné'), 'wrong');
});
