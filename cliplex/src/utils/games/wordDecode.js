// "Descifra la palabra": adivinar una palabra de la bóveda en pocos intentos. Tras cada intento,
// cada letra se marca en verde (está en su sitio), amarillo (está en la palabra, en otra posición)
// o sin color (no está). Funciones puras, probadas con `node --test` (server/tests/wordDecode.test.js).
import { isSingleWord, toCells, toGridForm } from './gameWords.js';

export const DECODE_MAX_ATTEMPTS = 5;
export const DECODE_MIN_LETTERS = 3;
export const DECODE_MAX_LETTERS = 10;

/** Casillas de la palabra a adivinar: mayúsculas y sin tildes (las tildes no cuentan). */
export function getDecodeCells(word) {
  return toCells(toGridForm(String(word || '').trim()));
}

/**
 * Palabra apta: una sola palabra de alfabeto latino, de 3 a 10 letras (se escribe con el teclado
 * de la pantalla; el coreano no encaja en una casilla por letra).
 */
export function isDecodeWord(word) {
  if (!isSingleWord(word) || !/^\p{Script=Latin}+$/u.test(String(word).trim())) return false;
  const length = getDecodeCells(word).length;
  return length >= DECODE_MIN_LETTERS && length <= DECODE_MAX_LETTERS;
}

/**
 * Marca cada letra de `guessCells` frente a `targetCells` (mismo largo):
 * 'correct' (verde), 'present' (amarillo) o 'absent' (sin color).
 * Las letras repetidas solo se marcan en amarillo tantas veces como queden en la palabra
 * después de contar las verdes.
 */
export function scoreDecodeGuess(guessCells, targetCells) {
  const result = guessCells.map(() => 'absent');
  const remaining = new Map();
  targetCells.forEach((letter, index) => {
    if (guessCells[index] === letter) result[index] = 'correct';
    else remaining.set(letter, (remaining.get(letter) || 0) + 1);
  });
  guessCells.forEach((letter, index) => {
    if (result[index] === 'correct') return;
    const left = remaining.get(letter) || 0;
    if (left > 0) {
      result[index] = 'present';
      remaining.set(letter, left - 1);
    }
  });
  return result;
}

const STATE_RANK = { present: 1, correct: 2 };

/**
 * Estado de cada letra del teclado según los intentos hechos: solo 'correct' o 'present'
 * (el juego no tiene más pistas que los dos colores). Gana el mejor estado visto.
 */
export function getDecodeKeyStates(attempts) {
  const states = {};
  attempts.forEach(({ cells, marks }) => cells.forEach((letter, index) => {
    const mark = marks[index];
    if (!STATE_RANK[mark]) return;
    if (!states[letter] || STATE_RANK[mark] > STATE_RANK[states[letter]]) states[letter] = mark;
  }));
  return states;
}

/** Letras del teclado: el alfabeto del idioma más las letras de la palabra que no estén en él. */
export function getDecodeKeyboard(targetCells, alphabet) {
  const letters = [...alphabet];
  targetCells.forEach((letter) => {
    if (!letters.includes(letter)) letters.push(letter);
  });
  return letters;
}
