// Traducción de los subtítulos de un clip (línea por línea) con Groq, guardada en caché para
// no repetir la llamada cada vez que alguien ve el mismo clip.
import { createHash } from 'node:crypto';
import { cleanTranscriptText } from '../../shared/transcriptText.js';
import { getCachedValue, setCachedValue } from '../cache/cacheStore.js';
import { LANGUAGE_NAMES, translateSubtitleLines } from './groqService.js';

export const TRANSLATION_LANGUAGES = Object.keys(LANGUAGE_NAMES);
export const MAX_TRANSLATION_LINES = 60;
export const MAX_TRANSLATION_LINE_LENGTH = 400;
const CACHE_NAMESPACE = 'translations';
// Cambiar la versión invalida las traducciones guardadas (por ejemplo, si cambia el prompt).
const CACHE_VERSION = 'v1';
const CACHE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 5000;
const inFlight = new Map();

/** Líneas limpias, o null si la lista no es válida (vacía, demasiado larga o con algo que no es texto). */
export function normalizeTranslationLines(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > MAX_TRANSLATION_LINES) return null;
  const cleaned = lines.map((line) => (typeof line === 'string' ? cleanTranscriptText(line) : null));
  return cleaned.every((line) => line && line.length <= MAX_TRANSLATION_LINE_LENGTH) ? cleaned : null;
}

function getCacheKey(from, to, lines) {
  const hash = createHash('sha1').update(lines.join('\n')).digest('hex');
  return `${CACHE_VERSION}:${from}:${to}:${hash}`;
}

/**
 * Traduce `lines` (ya normalizadas) de `from` a `to`. Devuelve una traducción por línea, en el
 * mismo orden. `translate` se puede inyectar en pruebas.
 */
export async function getLineTranslations({ lines, from, to }, { translate = translateSubtitleLines } = {}) {
  const cacheKey = getCacheKey(from, to, lines);
  const cached = await getCachedValue(CACHE_NAMESPACE, cacheKey);
  if (Array.isArray(cached) && cached.length === lines.length) return cached;
  if (inFlight.has(cacheKey)) return inFlight.get(cacheKey);

  const request = (async () => {
    const result = await translate({ lines, from, to });
    const translations = (Array.isArray(result) ? result : []).map((line) => cleanTranscriptText(line));
    // Una traducción por línea: si el modelo junta o parte líneas, quedarían desfasadas.
    if (translations.length !== lines.length || translations.some((line) => !line)) {
      throw Object.assign(new Error('Groq no devolvió una traducción por línea.'), { status: 502 });
    }
    await setCachedValue(CACHE_NAMESPACE, cacheKey, translations, { ttlMs: CACHE_TTL_MS, maxEntries: CACHE_MAX_ENTRIES });
    return translations;
  })().finally(() => inFlight.delete(cacheKey));
  inFlight.set(cacheKey, request);
  return request;
}
