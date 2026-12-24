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

const DAY_MS = 24 * 60 * 60 * 1000;
export const SEARCH_CACHE_TTL_MS = 30 * DAY_MS;
// "Sin videos" (404, o lista que se quedó vacía): se recuerda unos días, también en Qdrant, para
// no volver a recorrer todas las transcripciones en cada arranque de Render.
export const NOT_FOUND_CACHE_TTL_MS = 7 * DAY_MS;
// Resultado parcial (faltó YouTube por el límite de búsquedas): se usa tal cual y se intenta
// completar en segundo plano como mucho una vez cada PARTIAL_RETRY_MS.
export const PARTIAL_RETRY_MS = 60 * 60 * 1000;
// Un parcial que vuelve a quedar incompleto espera cada vez más (cada búsqueda gasta cuota).
const PARTIAL_BACKOFF_MS = [PARTIAL_RETRY_MS, DAY_MS / 4, DAY_MS, 3 * DAY_MS, 7 * DAY_MS];
// Con menos clips que estos, una palabra se intenta mejorar aunque su búsqueda terminara bien.
export const MIN_CLIPS_PER_WORD = 12;
// Espera tras cada búsqueda completa (1.ª, 2.ª, siguientes) antes de probar otra vez.
const IMPROVE_BACKOFF_MS = [DAY_MS, 7 * DAY_MS, 30 * DAY_MS];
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

function isExpired(entry, now = Date.now()) {
  return Number.isFinite(entry?.expiresAt) && entry.expiresAt <= now;
}

/** Entrada "sin videos" que caduca en `ttlMs`. */
export function createNotFoundEntry(error, { ttlMs = NOT_FOUND_CACHE_TTL_MS, now = Date.now() } = {}) {
  return { status: 404, body: { error }, expiresAt: now + ttlMs };
}

/**
 * "Sin videos" porque la búsqueda quedó a medias: se responde 404 al instante, pero se vuelve a
 * intentar en segundo plano como cualquier parcial.
 */
export function createPartialNotFoundEntry(error, { now = Date.now(), attempts, tries } = {}) {
  return { ...createNotFoundEntry(error, { now }), ...createPartialEntry([], { now, attempts, tries }), status: 404, body: { error } };
}

/** Resultado con clips pero incompleto (no se pudo consultar YouTube, o falló a medias). */
export function createPartialEntry(clips, { now = Date.now(), attempts, tries } = {}) {
  return { status: 200, body: clips, partial: true, partialSince: now, ...(attempts ? { attempts } : {}), ...(tries ? { tries } : {}) };
}

/**
 * Resultado de una búsqueda. `attempts`: búsquedas terminadas (decide qué consultas se prueban la
 * próxima vez); `tries`: intentos seguidos que quedaron a medias.
 */
export function createSearchEntry(clips, { incomplete = false, previous = null, now = Date.now() } = {}) {
  if (incomplete && clips.length < CLIPS_PER_WORD) {
    return createPartialEntry(clips, { now, attempts: previous?.attempts, tries: (previous?.tries || 0) + 1 });
  }
  return { status: 200, body: clips, attempts: (previous?.attempts || 0) + 1, checkedAt: now };
}

/** ¿Toca intentar completar este resultado parcial? */
export function shouldCompletePartial(entry, { now = Date.now() } = {}) {
  const wait = PARTIAL_BACKOFF_MS[Math.min(entry?.tries || 0, PARTIAL_BACKOFF_MS.length - 1)];
  return Boolean(entry?.partial) && now - (entry.partialSince || 0) >= wait;
}

/**
 * ¿Toca buscar más videos? Parciales, y completas con pocos clips (`visible`: los que quedan sin los
 * prohibidos). Si falta alguno porque se eliminó, toca ya. Las guardadas antes de contar intentos se revisan la primera vez que se piden.
 */
export function shouldImproveEntry(entry, { visible, now = Date.now() } = {}) {
  // Se eliminó algún video desde la última búsqueda: hay hueco que rellenar cuanto antes.
  if (entry?.gap) return (visible ?? 0) < CLIPS_PER_WORD;
  if (entry?.partial) return shouldCompletePartial(entry, { now });
  if (entry?.status !== 200 || !Array.isArray(entry.body)) return false;
  const count = visible ?? entry.body.length;
  if (count < entry.body.length && count < CLIPS_PER_WORD) return true;
  if (count >= MIN_CLIPS_PER_WORD) return false;
  if (!entry.attempts) return true;
  const wait = IMPROVE_BACKOFF_MS[Math.min(entry.attempts, IMPROVE_BACKOFF_MS.length) - 1];
  return now - (entry.checkedAt || 0) >= wait;
}

// En disco, una entrada con fecha de caducidad no dura más que ella.
function diskOptionsFor(entry, ttlMs = SEARCH_CACHE_TTL_MS, now = Date.now()) {
  const untilExpiry = Number.isFinite(entry?.expiresAt) ? entry.expiresAt - now : Infinity;
  return { ...DISK_OPTIONS, ttlMs: Math.max(1, Math.min(ttlMs, untilExpiry)) };
}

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
      // Un "sin videos" caducado cuenta como no guardado: se vuelve a buscar.
      if (isExpired(entry)) continue;
      entries.set(key, entry);
      await setCachedValue('searches', key, entry, diskOptionsFor(entry));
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
 * Guarda una búsqueda en disco y en Qdrant (sobrevive a los deploys):
 * - con clips: permanente; si es parcial, con `partial` y `partialSince`;
 * - "sin videos" (404): con `expiresAt` (createNotFoundEntry), pasado el cual se vuelve a buscar.
 * Las listas vacías no se guardan como tales: pásalas como createNotFoundEntry.
 */
export async function saveSearchEntry(key, entry, { ttlMs = SEARCH_CACHE_TTL_MS } = {}) {
  await setCachedValue('searches', key, entry, diskOptionsFor(entry, ttlMs));
  const store = getStore();
  if (!store) return;
  const clips = entry?.status === 200 && Array.isArray(entry.body) ? entry.body : null;
  let payload = null;
  if (clips?.length) {
    payload = { ...parseSearchKey(key), clips };
  } else if (entry?.status === 404 && Number.isFinite(entry.expiresAt)) {
    payload = { ...parseSearchKey(key), status: 404, error: entry.body?.error || '', expiresAt: entry.expiresAt };
  }
  if (!payload) return;
  if (entry.partial) Object.assign(payload, { partial: true, partialSince: entry.partialSince });
  for (const field of ['attempts', 'tries', 'checkedAt']) {
    if (Number.isFinite(entry[field])) payload[field] = entry[field];
  }
  if (entry.gap) payload.gap = true;
  try {
    await store.write(key, payload);
  } catch (error) {
    console.warn(`[Caché búsquedas] No se pudo guardar en Qdrant: ${error.message}`);
  }
}

/** Búsquedas de la versión actual (disco y Qdrant): [{ key, lang, word, entry }]. */
export async function listSearchEntries() {
  const entries = new Map();
  for (const { key, entry } of await getStore()?.list?.() || []) entries.set(key, entry);
  for (const key of await listCachedKeys('searches')) entries.set(key, await getCachedValue('searches', key));
  return [...entries]
    .filter(([key, entry]) => entry && key.startsWith(`${SEARCH_CACHE_VERSION}:`))
    .map(([key, entry]) => ({ key, ...parseSearchKey(key), entry }));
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
