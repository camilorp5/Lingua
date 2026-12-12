// "Adivina la palabra": escalera de pistas de la más difícil a la más fácil. Funciones puras,
// probadas en server/tests/games.test.js.
import { blankWordInSentence, toCells } from './gameWords.js';
import { hideWordInText, revealsWord } from './hideWord.js';
import { t } from '../../i18n/index.js';

// Puntos según cuántas pistas se han visto (la 1.ª vale 10; cuantas más, menos).
export const POINTS_BY_CLUES = [10, 8, 6, 5, 4, 3, 2, 1];

export function getGuessPoints(cluesShown) {
  if (cluesShown < 1) return POINTS_BY_CLUES[0];
  return POINTS_BY_CLUES[Math.min(cluesShown, POINTS_BY_CLUES.length) - 1];
}

/** Dificultad de la pista actual, para mostrarla. */
export function getClueLevel(index, total) {
  const ratio = total > 1 ? index / (total - 1) : 1;
  if (ratio < 0.34) return 'hard';
  if (ratio < 0.67) return 'medium';
  return 'easy';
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
  // Las pistas guardadas también se revisan aquí: ninguna puede contener la palabra.
  const hide = (text) => hideWordInText(text, word);
  const safeList = (items) => (Array.isArray(items) ? items : []).filter((item) => item && !revealsWord(item, word));
  const associations = safeList(clues?.associations);
  const synonyms = safeList(clues?.synonyms);
  const opposite = clues?.opposite && !revealsWord(clues.opposite, word) ? clues.opposite : '';
  if (associations.length) add('associations', t('Se relaciona con'), associations.join(' · '));
  add('category', t('Qué es'), hide(clues?.category));
  const similar = [
    synonyms.length ? t('Parecido a: {words}', { words: synonyms.join(', ') }) : '',
    opposite ? t('Lo contrario de: {word}', { word: opposite }) : ''
  ].filter(Boolean).join(' · ');
  add('synonyms', t('Sinónimos'), similar);
  add('definition', t('Definición'), hide(clues?.definition) || hide(entry.meaning));
  const sentence = hide(clues?.sentence);
  add('sentence', t('En una frase'), (sentence.includes('___') && sentence) || blankWordInSentence(entry.example, word) || (hide(entry.example).includes('___') ? hide(entry.example) : ''));
  // Traducción al idioma de la interfaz (si no delata la palabra): antes de las pistas de forma.
  const translation = hide(entry.translation);
  if (translation && !translation.includes('___')) add('translation', t('En tu idioma'), translation);
  // Las pistas de forma (letras) van al final: solo ayudan a rematar una palabra ya recordada.
  const cells = toCells(word.normalize('NFC')).filter((cell) => /[\p{L}\p{N}]/u.test(cell));
  add('letters', t('Letras'), t('{count} letras · empieza por «{first}»', { count: cells.length, first: cells[0]?.toLocaleUpperCase() || '?' }));
  add('pattern', t('Casi la tienes'), letterPattern(word));
  return ladder;
}
