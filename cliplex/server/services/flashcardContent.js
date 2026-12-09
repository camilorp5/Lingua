// Contenido por defecto de las flashcards (significado + ejemplo en el idioma de la palabra),
// generado con Groq y guardado en caché para no repetir la llamada por cada perfil.
import { getCachedValue, setCachedValue } from '../cache/cacheStore.js';
import { generateFlashcardContent } from './groqService.js';

export const MAX_MEANING_LENGTH = 200;
export const MAX_EXAMPLE_LENGTH = 150;
export const FLASHCARD_LANGUAGES = ['en', 'es', 'pt', 'it', 'de', 'fr', 'ko'];
const MAX_WORD_LENGTH = 80;
const CACHE_NAMESPACE = 'flashcards';
// Cambiar la versión invalida el contenido guardado (por ejemplo, si cambia el prompt).
const CACHE_VERSION = 'v1';
const CACHE_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 20000;
// Las palabras que el modelo no conoce se recuerdan menos tiempo, por si se cambia de modelo.
const UNKNOWN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function normalizeFlashcardWord(word) {
  return typeof word === 'string' ? word.normalize('NFC').trim().replace(/\s+/g, ' ') : '';
}

export function isValidFlashcardWord(word) {
  const normalized = normalizeFlashcardWord(word);
  return normalized.length > 0 && normalized.length <= MAX_WORD_LENGTH;
}

/**
 * Limpia el texto del modelo (espacios, comillas envolventes) y lo deja dentro del límite,
 * cortando en el último espacio para no partir palabras.
 */
export function clampText(value, maxLength) {
  let text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  text = text.replace(/^["'“”«»„]+|["'“”«»„]+$/g, '').trim();
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.–-]+$/, '')}…`;
}

function createUnknownWordError() {
  return Object.assign(new Error('El modelo no conoce esta palabra.'), { status: 422 });
}

function getCacheKey(lang, word) {
  return `${CACHE_VERSION}:${lang}:${normalizeFlashcardWord(word).toLocaleLowerCase()}`;
}

/**
 * Devuelve { meaning, example } para la palabra en su idioma. `generate` se puede inyectar en pruebas.
 */
export async function getFlashcardContent(word, lang, { generate = generateFlashcardContent } = {}) {
  const normalizedWord = normalizeFlashcardWord(word);
  const cacheKey = getCacheKey(lang, normalizedWord);
  const cached = await getCachedValue(CACHE_NAMESPACE, cacheKey);
  if (cached?.meaning && cached?.example) return cached;
  if (cached?.unknown) throw createUnknownWordError();

  const result = await generate({
    word: normalizedWord,
    lang,
    maxMeaningLength: MAX_MEANING_LENGTH,
    maxExampleLength: MAX_EXAMPLE_LENGTH
  });
  if (result?.known === false) {
    // Mejor una tarjeta vacía (editable) que un significado inventado.
    await setCachedValue(CACHE_NAMESPACE, cacheKey, { unknown: true }, { ttlMs: UNKNOWN_TTL_MS, maxEntries: CACHE_MAX_ENTRIES });
    throw createUnknownWordError();
  }
  const content = {
    meaning: clampText(result?.meaning, MAX_MEANING_LENGTH),
    example: clampText(result?.example, MAX_EXAMPLE_LENGTH)
  };
  if (!content.meaning || !content.example) {
    throw Object.assign(new Error('Groq no devolvió significado y ejemplo.'), { status: 502 });
  }

  await setCachedValue(CACHE_NAMESPACE, cacheKey, content, { ttlMs: CACHE_TTL_MS, maxEntries: CACHE_MAX_ENTRIES });
  return content;
}
