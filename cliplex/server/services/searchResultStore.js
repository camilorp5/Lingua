// Resultados de búsqueda guardados de forma permanente en Qdrant (colección propia, por
// defecto <QDRANT_COLLECTION>-search-results): la lista de clips ya calculada de cada palabra.
//
// La caché de búsquedas en disco de Render se borra con cada deploy; sin esta copia, después
// de cada push todas las palabras se volvían a calcular recorriendo todas las transcripciones
// (1-9 s por palabra). Con ella, una palabra ya buscada responde en milisegundos siempre.
// Un punto por clave de búsqueda (versión:idioma:palabra); varias claves se leen en una petición.
import { getQdrantConfig, getVideoPointId, qdrantRequest } from './qdrantClient.js';

const READ_BATCH = 200;
let collectionReady = null;

function getStoreConfig() {
  const config = getQdrantConfig();
  return {
    ...config,
    collection: process.env.QDRANT_SEARCH_RESULTS_COLLECTION || `${config.collection}-search-results`
  };
}

async function ensureStoreCollection(config) {
  if (!collectionReady) {
    collectionReady = (async () => {
      const collection = await qdrantRequest(config, '', { allowNotFound: true });
      if (collection) return;
      await qdrantRequest(config, '', {
        method: 'PUT',
        body: { vectors: { size: 1, distance: 'Dot' } },
        allowConflict: true
      });
    })().catch((error) => {
      collectionReady = null;
      throw error;
    });
  }
  await collectionReady;
}

export function getSearchResultPointId(key) {
  return getVideoPointId(`search:${key}`);
}

/**
 * Punto de Qdrant → entrada de búsqueda: { status: 200, body: clips, partial?, partialSince?,
 * attempts?, tries?, checkedAt? }
 * o { status: 404, body: { error }, expiresAt }. Los puntos antiguos (solo `clips`) son 200.
 */
export function toSearchEntry(payload) {
  if (!payload?.key) return null;
  if (payload.status === 404) {
    return Number.isFinite(payload.expiresAt)
      ? { status: 404, body: { error: payload.error || '' }, expiresAt: payload.expiresAt }
      : null;
  }
  if (!Array.isArray(payload.clips)) return null;
  const entry = { status: 200, body: payload.clips };
  if (payload.partial) Object.assign(entry, { partial: true, partialSince: payload.partialSince || 0 });
  for (const field of ['attempts', 'tries', 'checkedAt']) {
    if (Number.isFinite(payload[field])) entry[field] = payload[field];
  }
  return entry;
}

/** Lee varias búsquedas: Map(clave → entrada). Las que no existen no aparecen. */
export async function readStoredSearches(keys) {
  const found = new Map();
  if (!keys.length) return found;
  const config = getStoreConfig();
  await ensureStoreCollection(config);
  for (let index = 0; index < keys.length; index += READ_BATCH) {
    const chunk = keys.slice(index, index + READ_BATCH);
    const data = await qdrantRequest(config, '/points', {
      method: 'POST',
      body: { ids: chunk.map(getSearchResultPointId), with_payload: true, with_vector: false }
    });
    for (const point of data?.result || []) {
      const entry = toSearchEntry(point.payload);
      if (entry) found.set(point.payload.key, entry);
    }
  }
  return found;
}

/** Guarda (o reemplaza) una búsqueda: lista de clips (quizá parcial) o "sin videos" con caducidad. */
export async function writeStoredSearch(key, { lang, word, ...result }) {
  const config = getStoreConfig();
  await ensureStoreCollection(config);
  await qdrantRequest(config, '/points?wait=true', {
    method: 'PUT',
    body: {
      points: [{
        id: getSearchResultPointId(key),
        vector: [1],
        payload: { key, lang, word, ...result, savedAt: new Date().toISOString() }
      }]
    }
  });
}

/** Borra búsquedas guardadas: por claves, o todas las de un idioma (`lang`). Devuelve cuántas. */
export async function deleteStoredSearches({ keys = [], lang } = {}) {
  const config = getStoreConfig();
  await ensureStoreCollection(config);
  const ids = keys.map(getSearchResultPointId);
  if (lang) {
    // Colección pequeña (una entrada por palabra): se recorre en vez de filtrar por un campo
    // sin índice (Qdrant Cloud puede prohibirlo en strict mode).
    let offset;
    do {
      const data = await qdrantRequest(config, '/points/scroll', {
        method: 'POST',
        body: { limit: 250, with_payload: ['lang'], with_vector: false, ...(offset == null ? {} : { offset }) }
      });
      for (const point of data?.result?.points || []) {
        if (point.payload?.lang === lang) ids.push(point.id);
      }
      offset = data?.result?.next_page_offset;
    } while (offset !== undefined && offset !== null);
  }
  if (!ids.length) return 0;
  await qdrantRequest(config, '/points/delete?wait=true', { method: 'POST', body: { points: ids } });
  return ids.length;
}

export const qdrantSearchResultStore = {
  readMany: readStoredSearches,
  write: writeStoredSearch,
  delete: deleteStoredSearches
};
