// "Completa la historia": trocea el texto (con las palabras marcadas como [[palabra]]) en partes
// de texto y huecos. Funciones puras, probadas con `node --test` (server/tests/games.test.js).
import { gradeDictation } from './miniGames.js';

const MARKER_SPLIT = /(\[\[[^[\]]+\]\])/;

function keyOf(word) {
  return String(word || '').normalize('NFC').trim().toLocaleLowerCase();
}

/**
 * Partes de la historia: { type: 'text', value } | { type: 'blank', id, word } |
 * { type: 'word', value }. Solo son huecos las palabras de `blankWords` (las de la bóveda);
 * el resto de palabras marcadas se muestran resaltadas.
 */
export function parseStory(text, blankWords = []) {
  const blanks = new Set(blankWords.map(keyOf));
  let blankId = 0;
  return String(text || '').split(MARKER_SPLIT).filter(Boolean).map((part) => {
    const marker = part.match(/^\[\[([^[\]]+)\]\]$/);
    if (!marker) return { type: 'text', value: part };
    const word = marker[1];
    if (!blanks.has(keyOf(word))) return { type: 'word', value: word };
    blankId += 1;
    return { type: 'blank', id: blankId, word };
  });
}

/** Texto limpio, sin marcas (para escucharlo). */
export function storyPlainText(text) {
  return String(text || '').replace(/\[\[([^[\]]+)\]\]/g, '$1');
}

/** Califica cada hueco: { [id]: 'exact' | 'accents' | 'wrong' }. */
export function gradeStory(segments, answers) {
  return Object.fromEntries(segments
    .filter((segment) => segment.type === 'blank')
    .map((segment) => [segment.id, gradeDictation(answers[segment.id], segment.word)]));
}
