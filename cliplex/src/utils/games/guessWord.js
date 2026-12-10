// "Adivina la palabra": escalera de pistas de la más difícil a la más fácil. Funciones puras,
// probadas en server/tests/games.test.js.
import { blankWordInSentence, toCells } from './gameWords.js';

// Puntos según cuántas pistas se han visto (la 1.ª vale 10; cuantas más, menos).
export const POINTS_BY_CLUES = [10, 8, 6, 5, 4, 3, 2, 1];

export function getGuessPoints(cluesShown) {
  if (cluesShown < 1) return POINTS_BY_CLUES[0];
  return POINTS_BY_CLUES[Math.min(cluesShown, POINTS_BY_CLUES.length) - 1];
}

/** Dificultad de la pista actual, para mostrarla. */
export function getClueLevel(index, total) {
  const ratio = total > 1 ? index / (total - 1) : 1;
  if (ratio < 0.34) return 'Difícil';
  if (ratio < 0.67) return 'Media';
  return 'Fácil';
}

function letterPattern(word, revealEvery = 3) {
  const cells = toCells(word.normalize('NFC').toLocaleUpperCase());
  let letterIndex = 0;
  return cells.map((cell) => {
    if (!/[\p{L}\p{N}]/u.test(cell)) return cell === ' ' ? '  ' : cell;
    const show = letterIndex === 0 || letterIndex % revealEvery === 0;
    letterIndex += 1;
    return show ? cell : '_';
  }).join(' ');
}

function hideWord(text, word) {
  if (!text) return '';
  const blanked = blankWordInSentence(text, word);
  if (blanked) return blanked;
  return text.toLocaleLowerCase().includes(word.toLocaleLowerCase()) ? '' : text;
}

/**
 * Pistas en orden (difícil → fácil): asociaciones, categoría, sinónimos/contrario, definición,
 * frase con hueco, número de letras con la inicial y, por último, algunas letras.
 * `clues`: las del servidor (pueden faltar); `entry`: la palabra de la bóveda (significado y
 * ejemplo propios como respaldo).
 */
export function buildClueLadder(entry, clues = null) {
  const word = entry.word;
  const ladder = [];
  const add = (type, label, text) => {
    const value = String(text || '').trim();
    if (value) ladder.push({ type, label, text: value });
  };
  if (clues?.associations?.length) add('associations', 'Se relaciona con', clues.associations.join(' · '));
  add('category', 'Qué es', clues?.category);
  const similar = [
    clues?.synonyms?.length ? `Parecido a: ${clues.synonyms.join(', ')}` : '',
    clues?.opposite ? `Lo contrario de: ${clues.opposite}` : ''
  ].filter(Boolean).join(' · ');
  add('synonyms', 'Sinónimos', similar);
  add('definition', 'Definición', clues?.definition || hideWord(entry.meaning, word));
  add('sentence', 'En una frase', clues?.sentence || blankWordInSentence(entry.example, word));
  const cells = toCells(word.normalize('NFC')).filter((cell) => /[\p{L}\p{N}]/u.test(cell));
  add('letters', 'Letras', `${cells.length} letras · empieza por «${cells[0]?.toLocaleUpperCase() || '?'}»`);
  add('pattern', 'Casi la tienes', letterPattern(word));
  return ladder;
}
