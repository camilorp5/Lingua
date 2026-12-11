// Lógica de los juegos pequeños de Fricción: ahorcado, memorama, ordenar la frase y dictado.
// Funciones puras.
import { getClue, normalizeGuess, shuffle, toCells, toGridForm } from './gameWords.js';

// --- Ahorcado ---------------------------------------------------------------

export const HANGMAN_MAX_MISSES = 6;

/** Estado del ahorcado: palabra tapada, fallos y si terminó. `guessed`: letras probadas. */
export function getHangmanState(word, guessed) {
  const letters = toCells(toGridForm(word));
  const tried = new Set(guessed.map((letter) => toGridForm(letter)));
  const masked = letters.map((letter) => (/\p{L}/u.test(letter) && !tried.has(letter) ? '_' : letter));
  const misses = [...tried].filter((letter) => !letters.includes(letter)).length;
  const won = !masked.includes('_');
  return { masked, misses, won, lost: !won && misses >= HANGMAN_MAX_MISSES };
}

/** Teclado: las letras de la palabra más otras del alfabeto del idioma, ordenadas. */
export function getHangmanKeyboard(word, alphabet, random = Math.random) {
  const letters = new Set(toCells(toGridForm(word)).filter((letter) => /\p{L}/u.test(letter)));
  const extra = shuffle([...new Set(toCells(toGridForm(alphabet)))].filter((letter) => !letters.has(letter)), random);
  const keys = [...letters, ...extra.slice(0, Math.max(0, 21 - letters.size))];
  return keys.sort((left, right) => left.localeCompare(right));
}

export const ALPHABETS = {
  es: 'ABCDEFGHIJLMNÑOPQRSTUVXYZ',
  pt: 'ABCDEFGHIJLMNOPQRSTUVXZ',
  en: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  it: 'ABCDEFGHILMNOPQRSTUVZ',
  fr: 'ABCDEFGHIJLMNOPQRSTUVXYZ',
  de: 'ABCDEFGHIJKLMNOPQRSTUVWZ',
  ko: '가나다라마바사아자차카타파하고노도로모보소오조호구누두루무부수우주'
};

// --- Memorama ---------------------------------------------------------------

/** Cartas del memorama: por cada palabra, una carta con la palabra y otra con su significado. */
export function buildMemoryDeck(entries, random = Math.random) {
  return shuffle(entries.flatMap((entry) => [
    { id: `${entry.key}:word`, pairKey: entry.key, kind: 'word', text: entry.word },
    { id: `${entry.key}:meaning`, pairKey: entry.key, kind: 'meaning', text: getClue(entry) }
  ]), random);
}

// --- Ordena la frase --------------------------------------------------------

/** Palabras de la frase barajadas (distinto del orden original si se puede). */
export function scrambleSentence(sentence, random = Math.random) {
  const tokens = String(sentence || '').trim().split(/\s+/).filter(Boolean)
    .map((text, index) => ({ id: `t${index}`, text }));
  if (tokens.length < 2) return tokens;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = shuffle(tokens, random);
    if (candidate.some((token, index) => token.id !== tokens[index].id)) return candidate;
  }
  return [...tokens].reverse();
}

/** ¿El orden elegido reproduce la frase? (ignora mayúsculas, tildes y signos). */
export function isSentenceOrderCorrect(chosenTokens, sentence) {
  return normalizeGuess(chosenTokens.map((token) => token.text).join(' ')) === normalizeGuess(sentence);
}

/** Frases aptas: entre 3 y 14 palabras. */
export function isGoodSentence(sentence) {
  const count = String(sentence || '').trim().split(/\s+/).filter(Boolean).length;
  return count >= 3 && count <= 14;
}

// --- Dictado ----------------------------------------------------------------

/**
 * Corrección del dictado: 'exact' (con tildes), 'accents' (bien salvo tildes) o 'wrong'.
 * Diferenciar tildes ayuda a fijar la ortografía sin castigarla como un fallo completo.
 */
export function gradeDictation(answer, word) {
  const given = String(answer || '').normalize('NFC').trim().toLocaleLowerCase();
  const expected = String(word || '').normalize('NFC').trim().toLocaleLowerCase();
  if (!given) return 'wrong';
  if (given === expected) return 'exact';
  return normalizeGuess(given) === normalizeGuess(expected) ? 'accents' : 'wrong';
}
