import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDecodeCells,
  getDecodeKeyStates,
  getDecodeKeyboard,
  isDecodeWord,
  scoreDecodeGuess
} from '../../src/utils/games/wordDecode.js';

const score = (guess, target) => scoreDecodeGuess(getDecodeCells(guess), getDecodeCells(target));

test('verde si la letra está en su sitio, amarillo si está en otra posición', () => {
  assert.deepEqual(score('ROSA', 'CASA'), ['absent', 'absent', 'correct', 'correct']);
  assert.deepEqual(score('ASCO', 'CASA'), ['present', 'present', 'present', 'absent']);
  assert.deepEqual(score('casa', 'CASA'), ['correct', 'correct', 'correct', 'correct']);
});

test('letras repetidas: solo se marcan en amarillo tantas veces como queden', () => {
  // CASA tiene dos A y las dos quedan en verde: no sobra ninguna para marcar en amarillo.
  assert.deepEqual(score('AAAA', 'CASA'), ['absent', 'correct', 'absent', 'correct']);
  // BOLA tiene una sola L y una sola A, y las dos ya están en verde.
  assert.deepEqual(score('ALLA', 'BOLA'), ['absent', 'absent', 'correct', 'correct']);
  // Una sola L en la palabra: la segunda L del intento queda sin color.
  assert.deepEqual(score('LLAVE', 'PALCO'), ['present', 'absent', 'present', 'absent', 'absent']);
});

test('las tildes no cuentan y la ñ se compara sin virgulilla', () => {
  assert.deepEqual(getDecodeCells('Chapéu'), ['C', 'H', 'A', 'P', 'E', 'U']);
  assert.deepEqual(score('chapeu', 'chapéu'), Array(6).fill('correct'));
});

test('isDecodeWord: una palabra latina de 3 a 10 letras', () => {
  assert.equal(isDecodeWord('saudade'), true);
  assert.equal(isDecodeWord('boné'), true);
  assert.equal(isDecodeWord('no'), false);
  assert.equal(isDecodeWord('dar uma volta'), false);
  assert.equal(isDecodeWord('extraordinario'), false);
  assert.equal(isDecodeWord('사랑해요'), false);
});

test('teclado: solo verde y amarillo, gana el mejor estado', () => {
  const target = getDecodeCells('CASA');
  const attempts = ['ASCO', 'ROSA'].map((guess) => {
    const cells = getDecodeCells(guess);
    return { cells, marks: scoreDecodeGuess(cells, target) };
  });
  assert.deepEqual(getDecodeKeyStates(attempts), { A: 'correct', S: 'correct', C: 'present' });
  assert.deepEqual(getDecodeKeyboard(['K', 'A'], 'AB'), ['A', 'B', 'K']);
});
