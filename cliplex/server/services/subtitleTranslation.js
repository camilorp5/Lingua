// Traducción de los subtítulos de un clip (línea por línea) con Groq, guardada en caché para
// no repetir la llamada cada vez que alguien ve el mismo clip.
//  - Caché en disco (rápida, pero Render la borra en cada reinicio/deploy) + Qdrant (persistente).
//  - Las líneas vacías (por ejemplo, solo "[Música]") no se envían al modelo y quedan como "".
//  - Si el modelo junta o parte líneas, el bloque se divide en mitades y se reintenta; lo que siga
//    fallando queda como "" (traducción parcial) en vez de perder el clip entero.
import { createHash } from 'node:crypto';
import { cleanTranscriptText } from '../../shared/transcriptText.js';
import { getCachedValue, setCachedValue } from '../cache/cacheStore.js';
import { LANGUAGE_NAMES, translateSubtitleLines } from './groqService.js';
import { createPayloadStore } from './payloadStore.js';

export const TRANSLATION_LANGUAGES = Object.keys(LANGUAGE_NAMES);
export const MAX_TRANSLATION_LINES = 60;
export const MAX_TRANSLATION_LINE_LENGTH = 400;
// Divisiones como mucho (1 bloque → 2 → 4 → 8): limita las llamadas extra a Groq.
const MAX_SPLIT_DEPTH = 3;
const CACHE_NAMESPACE = 'translations';
// Cambiar la versión invalida las traducciones guardadas (por ejemplo, si cambia el prompt).
const CACHE_VERSION = 'v1';
const CACHE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
// Una traducción parcial se guarda poco tiempo, para volver a intentarlo pronto.
const PARTIAL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 5000;
const inFlight = new Map();

let defaultStore;
function getDefaultStore() {
  // Sin Qdrant (desarrollo local, pruebas) solo se usa la caché en disco.
  if (!process.env.QDRANT_URL) return null;
  defaultStore ??= createPayloadStore('translations');
  return defaultStore;
}

/**
 * Líneas limpias (las que quedan vacías se mantienen como "" para conservar el orden; las muy
 * largas se recortan), o null si la lista no es válida o no tiene nada que traducir.
 */
export function normalizeTranslationLines(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > MAX_TRANSLATION_LINES) return null;
  const cleaned = lines.map((line) => (
    typeof line === 'string' ? cleanTranscriptText(line).slice(0, MAX_TRANSLATION_LINE_LENGTH).trim() : ''
  ));
  return cleaned.some(Boolean) ? cleaned : null;
}

function getCacheKey(from, to, lines) {
  const hash = createHash('sha1').update(lines.join('\n')).digest('hex');
  return `${CACHE_VERSION}:${from}:${to}:${hash}`;
}

function isValidCached(value, lines) {
  return Array.isArray(value) && value.length === lines.length && value.every((line) => typeof line === 'string');
}

async function readStore(store, key) {
  if (!store) return null;
  try {
    return await store.read(key);
  } catch (error) {
    console.warn('[Traducción] No se pudo leer Qdrant:', error.message);
    return null;
  }
}

async function writeStore(store, key, value) {
  if (!store) return;
  try {
    await store.write(key, value);
  } catch (error) {
    console.warn('[Traducción] No se pudo guardar en Qdrant:', error.message);
  }
}

/** Traducción guardada (disco o Qdrant) o null. No llama a Groq. */
export async function getCachedLineTranslations({ lines, from, to }, { store = getDefaultStore() } = {}) {
  const cacheKey = getCacheKey(from, to, lines);
  const cached = await getCachedValue(CACHE_NAMESPACE, cacheKey);
  if (isValidCached(cached, lines)) return cached;
  const stored = await readStore(store, cacheKey);
  if (!isValidCached(stored, lines)) return null;
  // Se copia al disco para no volver a consultar Qdrant mientras dure esta instancia.
  await setCachedValue(CACHE_NAMESPACE, cacheKey, stored, { ttlMs: CACHE_TTL_MS, maxEntries: CACHE_MAX_ENTRIES });
  return stored;
}

/**
 * Traduce `texts` (todas no vacías). Si el modelo no devuelve una traducción por línea, divide el
 * bloque en mitades; los bloques mínimos que sigan fallando devuelven "" por línea.
 * Los errores de Groq (429, 503...) se propagan.
 */
async function translateBlock(texts, from, to, translate, depth = 0) {
  const result = await translate({ lines: texts, from, to });
  const translations = (Array.isArray(result) ? result : [])
    .map((line) => (typeof line === 'string' ? cleanTranscriptText(line) : ''));
  if (translations.length === texts.length) return translations;
  if (texts.length < 2 || depth >= MAX_SPLIT_DEPTH) {
    console.warn(`[Traducción] ${from}→${to}: el modelo devolvió ${translations.length} de ${texts.length} líneas.`);
    return texts.map(() => '');
  }
  const middle = Math.ceil(texts.length / 2);
  const first = await translateBlock(texts.slice(0, middle), from, to, translate, depth + 1);
  const second = await translateBlock(texts.slice(middle), from, to, translate, depth + 1);
  return [...first, ...second];
}

/**
 * Traduce `lines` (ya normalizadas) de `from` a `to`. Devuelve una traducción por línea, en el
 * mismo orden ("" si una línea no tiene texto o no se pudo traducir). `translate` y `store` se
 * pueden inyectar en pruebas.
 */
export async function getLineTranslations({ lines, from, to }, { translate = translateSubtitleLines, store = getDefaultStore() } = {}) {
  const cacheKey = getCacheKey(from, to, lines);
  const cached = await getCachedLineTranslations({ lines, from, to }, { store });
  if (cached) return cached;
  if (inFlight.has(cacheKey)) return inFlight.get(cacheKey);

  const request = (async () => {
    const indexes = lines.flatMap((line, index) => (line ? [index] : []));
    const translated = await translateBlock(indexes.map((index) => lines[index]), from, to, translate);
    const translations = lines.map(() => '');
    indexes.forEach((lineIndex, position) => {
      translations[lineIndex] = translated[position] || '';
    });

    const complete = indexes.every((index) => translations[index]);
    if (!indexes.some((index) => translations[index])) {
      throw Object.assign(new Error('Groq no devolvió una traducción por línea.'), { status: 502 });
    }
    await setCachedValue(CACHE_NAMESPACE, cacheKey, translations, {
      ttlMs: complete ? CACHE_TTL_MS : PARTIAL_CACHE_TTL_MS,
      maxEntries: CACHE_MAX_ENTRIES
    });
    // Solo las traducciones completas se guardan de forma permanente.
    if (complete) await writeStore(store, cacheKey, translations);
    return translations;
  })().finally(() => inFlight.delete(cacheKey));
  inFlight.set(cacheKey, request);
  return request;
}
