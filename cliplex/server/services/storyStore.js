// Almacén permanente de las historias de "Completa la historia" en Qdrant.
//
// Colección propia (por defecto <QDRANT_COLLECTION>-stories), un punto por historia. Es pequeña
// (unas decenas por idioma), así que se lee entera por idioma y se guarda en memoria un rato.
import { getQdrantConfig, getVideoPointId, qdrantRequest } from './qdrantClient.js';

let collectionReady = null;

function getStoriesConfig() {
  const config = getQdrantConfig();
  return {
    ...config,
    collection: process.env.QDRANT_STORIES_COLLECTION || `${config.collection}-stories`
  };
}

async function ensureStoriesCollection(config) {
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

export function getStoryPointId(story) {
  return getVideoPointId(`story:${story.lang}:${story.text}`);
}

/** Todas las historias guardadas de un idioma. */
export async function listStoredStories(lang) {
  const config = getStoriesConfig();
  await ensureStoriesCollection(config);
  const stories = [];
  let offset;
  do {
    // Se recorre en vez de filtrar por un campo sin índice (Qdrant Cloud puede prohibirlo).
    const data = await qdrantRequest(config, '/points/scroll', {
      method: 'POST',
      body: { limit: 250, with_payload: true, with_vector: false, ...(offset == null ? {} : { offset }) }
    });
    for (const point of data?.result?.points || []) {
      const payload = point.payload || {};
      if (payload.lang === lang && typeof payload.text === 'string' && Array.isArray(payload.words)) {
        stories.push({ id: String(point.id), lang, title: payload.title || '', text: payload.text, words: payload.words });
      }
    }
    offset = data?.result?.next_page_offset;
  } while (offset !== undefined && offset !== null);
  return stories;
}

/** Guarda una historia y devuelve su id. */
export async function writeStoredStory(story) {
  const config = getStoriesConfig();
  await ensureStoriesCollection(config);
  const id = getStoryPointId(story);
  await qdrantRequest(config, '/points?wait=true', {
    method: 'PUT',
    body: {
      points: [{
        id,
        vector: [1],
        payload: { lang: story.lang, title: story.title, text: story.text, words: story.words, createdAt: new Date().toISOString() }
      }]
    }
  });
  return String(id);
}

export const qdrantStoryStore = { list: listStoredStories, write: writeStoredStory };
