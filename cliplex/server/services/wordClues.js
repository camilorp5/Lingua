// Pistas de "Adivina la palabra" (asociaciones, categoría, sinónimos, contrario, definición y
// frase con hueco). Se generan con Groq una vez por palabra e idioma y se guardan para todos.
import { generateWordClues } from './groqService.js';
import { createGeneratedContent } from './generatedContent.js';
import { createPayloadStore } from './payloadStore.js';

const MAX_CLUE_LENGTH = 220;

function normalize(value) {
  return String(value || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').normalize('NFC').toLocaleLowerCase();
}

function clean(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, MAX_CLUE_LENGTH);
}

/**
 * Deja solo pistas que no revelan la palabra. Si una frase o definición la contiene, se tapa
 * con "___"; las pistas sueltas (asociaciones, sinónimos) que la contienen se descartan.
 * Devuelve null si no queda lo mínimo (definición o frase).
 */
export function sanitizeClues(raw, word) {
  if (!raw || raw.known === false) return null;
  const target = normalize(word);
  // Raíz aproximada (sin las 2 últimas letras) para pillar formas como "chapéus" o "decolou".
  const stem = target.length > 5 ? target.slice(0, -2) : target;
  const reveals = (text) => normalize(text).includes(stem);
  const hide = (text) => {
    const value = clean(text);
    if (!reveals(value)) return value;
    // Tapa cada palabra que contiene la raíz.
    return value.split(/(\s+)/).map((part) => (reveals(part) ? part.replace(/[\p{L}\p{N}]+/gu, '___') : part)).join('');
  };
  const list = (items, max) => [...new Set((Array.isArray(items) ? items : []).map(clean).filter((item) => item && !reveals(item)))].slice(0, max);

  const clues = {
    associations: list(raw.associations, 3),
    category: hide(raw.category),
    synonyms: list(raw.synonyms, 3),
    opposite: reveals(raw.opposite) ? '' : clean(raw.opposite),
    definition: hide(raw.definition),
    sentence: hide(raw.sentence)
  };
  if (clues.sentence && !clues.sentence.includes('___')) clues.sentence = '';
  if (!clues.definition && !clues.sentence) return null;
  return clues;
}

export function createWordCluesService({ generate = generateWordClues, store = createPayloadStore('clues') } = {}) {
  return createGeneratedContent({
    namespace: 'word-clues',
    store,
    generate: async ({ word, lang }) => sanitizeClues(await generate({ word, lang }), word)
  });
}

export const getWordClues = createWordCluesService();
