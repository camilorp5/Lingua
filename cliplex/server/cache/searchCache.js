import { deleteCachedValues } from './cacheStore.js';

// Subir la versión invalida búsquedas guardadas con un formato de clip anterior
// (v2: `lines` con timestamps; v3: portugués solo de Brasil; v4: variantes flexivas;
// v5: prioridad de los canales preferidos).
const SEARCH_CACHE_VERSION = 'v5';

export function normalizeSearchWord(word) {
  return word.trim().toLocaleLowerCase();
}

export function getSearchCacheKey(targetLang, normalizedWord) {
  return `${SEARCH_CACHE_VERSION}:${targetLang}:${normalizedWord}`;
}

// Borra las búsquedas guardadas de una palabra e idioma en todas las versiones
// (`v3:pt:saudade`, `v2:pt:saudade` y las antiguas sin versión `pt:saudade`).
export function purgeSearchCacheForWord(targetLang, word) {
  const suffix = `${targetLang}:${normalizeSearchWord(word)}`;
  return deleteCachedValues('searches', (key) => (
    key === suffix || (/^v\d+:/.test(key) && key.slice(key.indexOf(':') + 1) === suffix)
  ));
}

// Borra todas las búsquedas guardadas de un idioma (todas las versiones de clave).
export function purgeSearchCacheForLanguage(targetLang) {
  return deleteCachedValues('searches', (key) => {
    const parts = key.split(':');
    const lang = /^v\d+$/.test(parts[0]) ? parts[1] : parts[0];
    return lang === targetLang;
  });
}
