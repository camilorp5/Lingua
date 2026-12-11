// Utilidades comunes de los juegos de Fricción (sopa de letras, crucigrama, ahorcado…).
// Funciones puras, probadas en server/tests/games.test.js.
import { getCardContent, getWordKey } from '../flashcards.js';
import { t } from '../../i18n/index.js';
import { hideWordInText } from './hideWord.js';

/** Aleatorio reproducible a partir de un número (para pruebas y partidas repetibles). */
export function createRandom(seed = Date.now()) {
  let value = Math.abs(Math.floor(seed)) % 2147483647 || 1;
  return () => {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
}

export function shuffle(items, random = Math.random) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

/**
 * Forma de una palabra para las cuadrículas: mayúsculas y sin tildes (como en los pasatiempos
 * impresos). El coreano se recompone (NFC) para que cada sílaba sea una casilla.
 */
export function toGridForm(word) {
  return String(word || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .normalize('NFC')
    .toLocaleUpperCase();
}

/** Casillas (caracteres) de una palabra ya en forma de cuadrícula. */
export function toCells(gridWord) {
  return [...gridWord];
}

/** Sin tildes, mayúsculas ni signos: para comparar respuestas escritas. */
export function normalizeGuess(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Una sola palabra de letras (sin espacios ni signos): apta para sopa, crucigrama y ahorcado. */
export function isSingleWord(word) {
  return /^\p{L}+$/u.test(String(word || '').trim());
}

// Prioridad: primero lo que cuesta (rojas, amarillas), luego nuevas, al final las dominadas.
const STATUS_PRIORITY = { red: 0, yellow: 1, green: 3 };

/**
 * Entradas de juego a partir de la bóveda: { key, word, meaning, example }.
 * `statuses` (colores de la evaluación) ordena: rojas y amarillas primero, el resto al azar.
 * `filter` deja solo las que sirven para un juego concreto.
 */
export function pickGameEntries(vaultWords, { count = 8, statuses = {}, random = Math.random, filter = () => true } = {}) {
  const seen = new Set();
  const entries = [];
  for (const entry of vaultWords || []) {
    const word = entry?.word?.trim();
    if (!word) continue;
    const key = getWordKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    const content = getCardContent(entry);
    const item = { key, word, meaning: content.meaning.trim(), example: content.example.trim() };
    // Cuándo se guardó (para dar prioridad a las palabras nuevas, p. ej. en las historias).
    if (entry.savedAt) item.savedAt = entry.savedAt;
    if (filter(item)) entries.push(item);
  }
  return shuffle(entries, random)
    .map((item, index) => ({ item, index, priority: STATUS_PRIORITY[statuses[item.key]] ?? 2 }))
    .sort((left, right) => left.priority - right.priority || left.index - right.index)
    .slice(0, count)
    .map(({ item }) => item);
}

/**
 * Pista de una palabra: su significado (con la palabra tapada) o, si no lo tiene, la frase de
 * ejemplo con hueco. Nunca contiene la palabra.
 */
export function getClue(entry) {
  const meaning = hideWordInText(entry.meaning, entry.word);
  if (meaning) return meaning;
  const blank = blankWordInSentence(entry.example, entry.word);
  if (blank) return blank;
  return t('{count} letras', { count: [...entry.word].length });
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Frase con la palabra tapada por "____", o '' si no aparece. */
export function blankWordInSentence(sentence, word) {
  if (!sentence || !word) return '';
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(word)}(?=[^\\p{L}\\p{N}]|$)`, 'iu');
  return pattern.test(sentence) ? sentence.replace(pattern, '$1____') : '';
}
