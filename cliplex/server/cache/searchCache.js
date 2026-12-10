import { deleteCachedValues, getCachedValue, listCachedKeys, setCachedValue } from './cacheStore.js';
import { clipsFromSearchEntry, mergeClips, CLIPS_PER_WORD } from '../services/clipTopUp.js';
import { qdrantSearchResultStore } from '../services/searchResultStore.js';

// Copia permanente de las búsquedas (Qdrant): sobrevive a los deploys de Render, que borran
// el disco. Orden de lectura: disco (instantáneo) → Qdrant (permanente) → calcular.
// Se puede sustituir en pruebas con setSearchResultStore (null = solo disco). Se decide al
// usarla (no al importar), porque los scripts cargan el .env después de los imports.
let storeOverride;

export function setSearchResultStore(store) {
  storeOverride = store;
}

function getStore() {
  if (storeOverride !== undefined) return storeOverride;
  return process.env.QDRANT_URL ? qdrantSearchResultStore : null;
}

export const SEARCH_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const NOT_FOUND_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const SEARCH_CACHE_MAX_ENTRIES = 5000;

// Subir la versión invalida búsquedas guardadas con un formato de clip anterior
// (v2: `lines` con timestamps; v3: portugués solo de Brasil; v4: variantes flexivas;
// v5: prioridad de los canales preferidos; v6: 15 clips por palabra, varios por video y
// canales + Qdrant + YouTube combinados).
const SEARCH_CACHE_VERSION = 'v6';

export function normalizeSearchWord(word) {
  return word.trim().toLocaleLowerCase();
}

export function getSearchCacheKey(targetLang, normalizedWord) {
  return `${SEARCH_CACHE_VERSION}:${targetLang}:${normalizedWord}`;
}

function parseSearchKey(key) {
  const [, lang, ...rest] = key.split(':');
  return { lang, word: rest.join(':') };
}

const DISK_OPTIONS = { ttlMs: SEARCH_CACHE_TTL_MS, maxEntries: SEARCH_CACHE_MAX_ENTRIES };

/**
 * Búsquedas guardadas para varias claves: Map(clave → entrada). Lo que no está en disco se
 * pide a Qdrant en una sola petición y se copia al disco. Si Qdrant falla, solo cuenta el disco.
 */
export async function getSearchEntries(keys) {
  const entries = new Map();
  const missing = [];
  for (const key of keys) {
    const entry = await getCachedValue('searches', key);
    if (entry) entries.set(key, entry);
    else missing.push(key);
  }
  const store = getStore();
  if (!missing.length || !store) return entries;
  try {
    const stored = await store.readMany(missing);
    for (const [key, entry] of stored) {
      entries.set(key, entry);
      await setCachedValue('searches', key, entry, DISK_OPTIONS);
    }
  } catch (error) {
    console.warn(`[Caché búsquedas] No se pudo leer de Qdrant: ${error.message}`);
  }
  return entries;
}

/** Búsqueda guardada de una clave (disco → Qdrant), o null. */
export async function getSearchEntry(key) {
  return (await getSearchEntries([key])).get(key) || null;
}

/**
 * Guarda una búsqueda. Las que tienen clips van también a Qdrant (permanentes); los 404 solo
 * al disco y con su TTL corto (`ttlMs`), para reintentarlos más adelante.
 */
export async function saveSearchEntry(key, entry, { ttlMs = SEARCH_CACHE_TTL_MS } = {}) {
  await setCachedValue('searches', key, entry, { ...DISK_OPTIONS, ttlMs });
  const clips = entry?.status === 200 && Array.isArray(entry.body) ? entry.body : null;
  const store = getStore();
  if (!clips?.length || !store) return;
  try {
    await store.write(key, { ...parseSearchKey(key), clips });
  } catch (error) {
    console.warn(`[Caché búsquedas] No se pudo guardar en Qdrant: ${error.message}`);
  }
}

async function deleteFromStore(options) {
  const store = getStore();
  if (!store) return 0;
  try {
    return await store.delete(options);
  } catch (error) {
    console.warn(`[Caché búsquedas] No se pudo borrar de Qdrant: ${error.message}`);
    return 0;
  }
}

// Borra las búsquedas guardadas de una palabra e idioma en todas las versiones
// (`v3:pt:saudade`, `v2:pt:saudade` y las antiguas sin versión `pt:saudade`), también en Qdrant.
export async function purgeSearchCacheForWord(targetLang, word) {
  const suffix = `${targetLang}:${normalizeSearchWord(word)}`;
  const deleted = await deleteCachedValues('searches', (key) => (
    key === suffix || (/^v\d+:/.test(key) && key.slice(key.indexOf(':') + 1) === suffix)
  ));
  await deleteFromStore({ keys: [getSearchCacheKey(targetLang, normalizeSearchWord(word))] });
  return deleted;
}

// Borra todas las búsquedas guardadas de un idioma (todas las versiones de clave y Qdrant).
export async function purgeSearchCacheForLanguage(targetLang) {
  const deleted = await deleteCachedValues('searches', (key) => {
    const parts = key.split(':');
    const lang = /^v\d+$/.test(parts[0]) ? parts[1] : parts[0];
    return lang === targetLang;
  });
  await deleteFromStore({ lang: targetLang });
  return deleted;
}

// Clips guardados de una palabra (búsqueda actual); [] si no hay búsqueda o fue un 404.
export async function getCachedSearchClips(targetLang, word) {
  const entry = await getSearchEntry(getSearchCacheKey(targetLang, normalizeSearchWord(word)));
  return clipsFromSearchEntry(entry);
}

// Añade clips a la búsqueda guardada de una palabra sin quitar ni reordenar los que ya tiene
// (salvo los excluidos), hasta `limit`. Devuelve { clips, added }.
export async function topUpCachedSearch(targetLang, word, additions, { limit = CLIPS_PER_WORD, isExcluded } = {}) {
  const cacheKey = getSearchCacheKey(targetLang, normalizeSearchWord(word));
  const existing = clipsFromSearchEntry(await getSearchEntry(cacheKey));
  const result = mergeClips(existing, additions, { limit, isExcluded });
  const removed = existing.length + result.added.length - result.clips.length;
  if (result.added.length || removed) {
    await saveSearchEntry(cacheKey, { status: 200, body: result.clips });
  }
  return result;
}

// Palabras con una búsqueda guardada en la versión actual: [{ word, lang }].
export async function listSearchCacheWords() {
  const prefix = `${SEARCH_CACHE_VERSION}:`;
  return (await listCachedKeys('searches'))
    .filter((key) => key.startsWith(prefix))
    .map((key) => {
      const rest = key.slice(prefix.length);
      const separator = rest.indexOf(':');
      return { lang: rest.slice(0, separator), word: rest.slice(separator + 1) };
    });
}

// Palabras de un idioma con videos guardados: [{ word, clips }] (clips = cuántos quedan tras
// quitar los excluidos). Sin búsquedas vacías ni 404.
export async function listSearchCacheWordsWithClips(targetLang, { isExcluded = () => false } = {}) {
  const words = [];
  for (const { lang, word } of await listSearchCacheWords()) {
    if (lang !== targetLang) continue;
    const clips = (await getCachedSearchClips(lang, word)).filter((clip) => !isExcluded(clip)).length;
    if (clips) words.push({ word, clips });
  }
  return words.sort((left, right) => left.word.localeCompare(right.word, targetLang));
}
