import { cleanTranscriptText } from '../../shared/transcriptText.js';
import { getCachedValue, setCachedValue } from '../cache/cacheStore.js';
import { getInflectedForms, isGroqConfigured } from './groqService.js';

// Variantes flexivas (conjugaciones) para ampliar la búsqueda de clips.
// Se usan formas completas y exactas, nunca raíces: así "acuar" encuentra "acuado"/"acuou"
// pero no palabras distintas que solo comparten la raíz.

export const MAX_WORD_VARIANTS = 3;
const MAX_CANDIDATE_FORMS = 5;
const INFLECTING_PARTS_OF_SPEECH = new Set(['verb', 'adjective']);
const VARIANTS_CACHE_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const VARIANTS_ERROR_TTL_MS = 60 * 60 * 1000;
// Tras un 429 se espera lo que indique Groq (`retry-after`), con un mínimo razonable.
const VARIANTS_RATE_LIMIT_MIN_TTL_MS = 30 * 1000;
const VARIANTS_CACHE_MAX_ENTRIES = 20000;
// Una forma: letras (con tildes), apóstrofo o guion; hasta 4 palabras.
const FORM_PATTERN = /^[\p{L}\p{M}'’-]+(?: [\p{L}\p{M}'’-]+){0,3}$/u;
const inFlightVariants = new Map();
let warnedMissingKey = false;

function normalizeForComparison(value) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase();
}

/**
 * Valida la respuesta del modelo y elige como máximo 3 variantes.
 * Descarta: categorías que no se flexionan, formas marcadas como ambiguas,
 * la propia palabra (o su plural en -s, que ya cubre la búsqueda) y texto con formato inválido.
 */
export function selectWordVariants(word, result) {
  const partOfSpeech = typeof result?.partOfSpeech === 'string' ? result.partOfSpeech : 'other';
  if (!result?.inflects || !INFLECTING_PARTS_OF_SPEECH.has(partOfSpeech)) {
    return { partOfSpeech, variants: [] };
  }

  const base = normalizeForComparison(word.trim());
  const seen = new Set([base, `${base}s`]);
  const variants = [];
  for (const candidate of (Array.isArray(result.forms) ? result.forms : []).slice(0, MAX_CANDIDATE_FORMS)) {
    if (candidate?.ambiguous !== false) continue;
    const form = cleanTranscriptText(candidate.form).toLocaleLowerCase();
    const key = normalizeForComparison(form);
    if (!form || form.length > 40 || !FORM_PATTERN.test(form) || seen.has(key)) continue;
    seen.add(key);
    variants.push(form);
    if (variants.length === MAX_WORD_VARIANTS) break;
  }
  return { partOfSpeech, variants };
}

/**
 * Devuelve { partOfSpeech, variants, source } para una palabra e idioma, con caché.
 * Sin GROQ_API_KEY o si Groq falla, `variants` es [] y la búsqueda sigue siendo exacta.
 */
export async function getWordVariants(word, lang) {
  const normalizedWord = word.trim().toLocaleLowerCase();
  const cacheKey = `${lang}:${normalizedWord}`;

  const cached = await getCachedValue('variants', cacheKey);
  if (cached) return cached;

  if (!isGroqConfigured()) {
    if (!warnedMissingKey) {
      console.warn('[Variantes] GROQ_API_KEY no configurada: la búsqueda usa solo la palabra exacta.');
      warnedMissingKey = true;
    }
    return { partOfSpeech: 'unknown', variants: [], source: 'disabled' };
  }

  if (inFlightVariants.has(cacheKey)) return inFlightVariants.get(cacheKey);
  const request = (async () => {
    try {
      const selection = selectWordVariants(normalizedWord, await getInflectedForms({ word: normalizedWord, lang }));
      const value = { ...selection, source: 'groq' };
      await setCachedValue('variants', cacheKey, value, {
        ttlMs: VARIANTS_CACHE_TTL_MS,
        maxEntries: VARIANTS_CACHE_MAX_ENTRIES
      });
      console.info(`[Variantes] "${normalizedWord}" (${lang}): ${value.partOfSpeech}; variantes=${value.variants.join(', ') || 'ninguna'}.`);
      return value;
    } catch (error) {
      const rateLimited = error.status === 429;
      console.warn(`[Variantes] "${normalizedWord}" (${lang}): Groq falló (${error.message}); búsqueda exacta.`);
      const value = { partOfSpeech: 'unknown', variants: [], source: rateLimited ? 'rate-limited' : 'error' };
      // Caché corta para no repetir la llamada fallida en cada búsqueda.
      await setCachedValue('variants', cacheKey, value, {
        ttlMs: rateLimited
          ? Math.max(error.retryAfterMs ?? VARIANTS_RATE_LIMIT_MIN_TTL_MS, VARIANTS_RATE_LIMIT_MIN_TTL_MS)
          : VARIANTS_ERROR_TTL_MS,
        maxEntries: VARIANTS_CACHE_MAX_ENTRIES
      }).catch(() => {});
      return value;
    } finally {
      inFlightVariants.delete(cacheKey);
    }
  })();
  inFlightVariants.set(cacheKey, request);
  return request;
}
