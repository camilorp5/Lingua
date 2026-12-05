// Lista global de videos prohibidos (los que el usuario eliminó en la app).
//
// Se guarda en Qdrant, en una colección propia, para que sea permanente (el disco de Render
// se borra en cada deploy) y compartida entre el servidor local, Render y los comandos.
// Un video prohibido nunca se vuelve a mostrar, cachear ni descargar, para ninguna palabra.
import { getQdrantConfig, getVideoPointId, qdrantRequest } from './qdrantClient.js';

const VIDEO_ID_PATTERN = /^[\w-]{11}$/;
// El servidor recarga la lista cada cierto tiempo para ver lo prohibido desde otro servidor.
const CACHE_TTL_MS = 60_000;
const DELETE_BATCH_SIZE = 100;

let bannedCache = null; // { ids: Set<string>, loadedAt: number }
let loadingPromise = null;
let collectionReady = null;

export function isValidVideoId(videoId) {
  return typeof videoId === 'string' && VIDEO_ID_PATTERN.test(videoId);
}

function getBannedConfig() {
  const config = getQdrantConfig();
  return {
    ...config,
    collection: process.env.QDRANT_BANNED_COLLECTION || `${config.collection}-banned`
  };
}

async function ensureBannedCollection(config) {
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

async function loadBannedVideoIds() {
  const config = getBannedConfig();
  await ensureBannedCollection(config);
  const ids = new Set();
  let offset;
  do {
    const data = await qdrantRequest(config, '/points/scroll', {
      method: 'POST',
      body: { limit: 250, with_payload: ['videoId'], with_vector: false, ...(offset == null ? {} : { offset }) }
    });
    for (const point of data?.result?.points || []) {
      if (isValidVideoId(point.payload?.videoId)) ids.add(point.payload.videoId);
    }
    offset = data?.result?.next_page_offset;
  } while (offset !== undefined && offset !== null);
  return ids;
}

/** IDs de videos prohibidos (con caché en memoria de 1 minuto). */
export async function getBannedVideoIds({ fresh = false } = {}) {
  if (!fresh && bannedCache && Date.now() - bannedCache.loadedAt < CACHE_TTL_MS) return bannedCache.ids;
  if (!loadingPromise) {
    loadingPromise = loadBannedVideoIds()
      .then((ids) => {
        bannedCache = { ids, loadedAt: Date.now() };
        return ids;
      })
      .finally(() => {
        loadingPromise = null;
      });
  }
  return loadingPromise;
}

/**
 * Prohíbe videos. `entries`: [{ videoId, word?, lang?, source? }].
 * Además borra su transcripción de la caché de Qdrant. Devuelve los IDs que eran nuevos.
 */
export async function banVideos(entries, { dryRun = false } = {}) {
  const valid = new Map();
  for (const entry of entries) {
    if (isValidVideoId(entry?.videoId) && !valid.has(entry.videoId)) valid.set(entry.videoId, entry);
  }
  if (!valid.size) return [];

  const current = await getBannedVideoIds({ fresh: true });
  const added = [...valid.values()].filter(({ videoId }) => !current.has(videoId));
  if (dryRun) return added.map(({ videoId }) => videoId);

  if (added.length) {
    const config = getBannedConfig();
    const bannedAt = new Date().toISOString();
    await qdrantRequest(config, '/points?wait=true', {
      method: 'PUT',
      body: {
        points: added.map(({ videoId, word, lang, source }) => ({
          id: getVideoPointId(videoId),
          vector: [1],
          payload: {
            videoId,
            bannedAt,
            ...(typeof word === 'string' && word.trim() ? { word: word.trim().slice(0, 100) } : {}),
            ...(typeof lang === 'string' && lang ? { lang: lang.slice(0, 10) } : {}),
            source: typeof source === 'string' ? source.slice(0, 20) : 'app'
          }
        }))
      }
    });
    added.forEach(({ videoId }) => current.add(videoId));
  }

  // Siempre (también para los ya prohibidos): que su transcripción no quede en la caché.
  await deleteCachedTranscripts([...valid.keys()]);
  return added.map(({ videoId }) => videoId);
}

/** Borra de la colección de transcripciones los puntos de estos videos. */
export async function deleteCachedTranscripts(videoIds) {
  if (!videoIds.length) return;
  const config = getQdrantConfig();
  for (let index = 0; index < videoIds.length; index += DELETE_BATCH_SIZE) {
    await qdrantRequest(config, '/points/delete?wait=true', {
      method: 'POST',
      body: { points: videoIds.slice(index, index + DELETE_BATCH_SIZE).map(getVideoPointId) },
      allowNotFound: true
    });
  }
}

/** Quita de una lista de clips los de videos prohibidos. */
export function withoutBannedClips(clips, bannedIds) {
  return bannedIds?.size ? clips.filter((clip) => !bannedIds.has(clip?.videoId)) : clips;
}
