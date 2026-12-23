// Consultas de YouTube con la palabra EN CONTEXTO ("topa sair comigo", "avião pousar vento forte").
//
// Buscar la palabra suelta trae sobre todo videos que la llevan en el título (canciones, marcas,
// nombres), y en muchos nadie la dice. Con una expresión cotidiana o una situación en la que se usa,
// YouTube devuelve videos donde sí aparece en los subtítulos.
import { cleanTranscriptText } from '../../shared/transcriptText.js';
import { getCachedValue, setCachedValue } from '../cache/cacheStore.js';
import { generateSearchPhrases, isGroqConfigured } from './groqService.js';

export const PHRASES_PER_ROUND = 3;
export const MAX_SEARCH_PHRASES = PHRASES_PER_ROUND * 2;
const MAX_PHRASE_LENGTH = 60;
const CACHE_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 20000;

/** Limpia la respuesta del modelo: sin operadores de búsqueda, repetidas ni la palabra sola. */
export function selectSearchPhrases(word, result) {
  const seen = new Set([word.trim().toLocaleLowerCase()]);
  const phrases = [];
  for (const candidate of Array.isArray(result?.queries) ? result.queries : []) {
    if (typeof candidate !== 'string') continue;
    const phrase = cleanTranscriptText(candidate.replace(/["“”«»|]/g, ' ').replace(/(^|\s)-+/g, ' ')).trim();
    const key = phrase.toLocaleLowerCase();
    if (!/\p{L}/u.test(phrase) || phrase.length > MAX_PHRASE_LENGTH || seen.has(key)) continue;
    seen.add(key);
    phrases.push(phrase);
    if (phrases.length === MAX_SEARCH_PHRASES) break;
  }
  return phrases;
}

/** { phrases, failed }: `failed` si el modelo no respondió (conviene reintentar más tarde). */
export async function getSearchPhrases(word, lang) {
  const normalizedWord = word.trim().toLocaleLowerCase();
  const cacheKey = `${lang}:${normalizedWord}`;
  const cached = await getCachedValue('phrases', cacheKey);
  if (cached) return { phrases: cached, failed: false };
  if (!isGroqConfigured()) return { phrases: [], failed: false };
  try {
    const phrases = selectSearchPhrases(normalizedWord, await generateSearchPhrases({ word: normalizedWord, lang, count: MAX_SEARCH_PHRASES }));
    await setCachedValue('phrases', cacheKey, phrases, { ttlMs: CACHE_TTL_MS, maxEntries: CACHE_MAX_ENTRIES });
    console.info(`[Frases] "${normalizedWord}" (${lang}): ${phrases.join(' · ') || 'ninguna'}.`);
    return { phrases, failed: false };
  } catch (error) {
    console.warn(`[Frases] "${normalizedWord}" (${lang}): Groq falló (${error.message}).`);
    return { phrases: [], failed: true };
  }
}
