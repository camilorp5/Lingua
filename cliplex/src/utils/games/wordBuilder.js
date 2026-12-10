// "Une las letras": las letras de la palabra (y algunas de más) en un círculo; se une con el dedo.
// Funciones puras, probadas en server/tests/games.test.js.
import { shuffle } from './gameWords.js';
import { ALPHABETS } from './miniGames.js';

export const MAX_BUILDER_LETTERS = 10;

/** Letras de la palabra tal cual se escriben (mayúsculas, con tildes). */
export function toBuilderLetters(word) {
  return [...String(word || '').normalize('NFC').toLocaleUpperCase()].filter((cell) => /\p{L}/u.test(cell));
}

/** Palabras aptas: una sola palabra de 3 a MAX_BUILDER_LETTERS letras. */
export function isBuilderWord(word) {
  const text = String(word || '').trim();
  const letters = toBuilderLetters(text);
  return !/\s/.test(text) && letters.length >= 3 && letters.length <= MAX_BUILDER_LETTERS && letters.length === [...text.normalize('NFC')].length;
}

/**
 * Fichas del círculo: { id, letter }. Las de la palabra más 1–3 de distracción (del alfabeto del
 * idioma), mezcladas.
 */
export function buildLetterTiles(word, lang, random = Math.random) {
  const letters = toBuilderLetters(word);
  const extraCount = Math.max(0, Math.min(letters.length <= 4 ? 2 : 3, 12 - letters.length));
  const alphabet = [...(ALPHABETS[lang] || ALPHABETS.en)].filter((letter) => !letters.includes(letter));
  const extra = shuffle(alphabet, random).slice(0, extraCount);
  return shuffle([...letters, ...extra], random).map((letter, index) => ({ id: index, letter }));
}

/** Posición (en %, dentro del cuadrado) de cada ficha en el círculo. */
export function getTilePositions(count, radius = 38) {
  return Array.from({ length: count }, (_, index) => {
    const angle = (-90 + (360 / count) * index) * (Math.PI / 180);
    return { x: 50 + radius * Math.cos(angle), y: 50 + radius * Math.sin(angle) };
  });
}

/** Comprueba la palabra formada. 'exact' | 'wrong'. */
export function gradeBuiltWord(tiles, path, word) {
  const built = path.map((id) => tiles.find((tile) => tile.id === id)?.letter || '').join('');
  return built === toBuilderLetters(word).join('') ? 'exact' : 'wrong';
}
