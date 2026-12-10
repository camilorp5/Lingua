// Almacén permanente del contenido de las flashcards (significado + ejemplo) en Qdrant.
//
// La caché en disco de Render se borra con cada deploy; aquí, en una colección propia
// (por defecto <QDRANT_COLLECTION>-flashcards), cada palabra se genera con Groq una sola vez
// y queda guardada para todos los usuarios. Un punto por idioma + palabra.
import { getQdrantConfig, getVideoPointId, qdrantRequest } from './qdrantClient.js';

let collectionReady = null;

function getFlashcardsConfig() {
  const config = getQdrantConfig();
  return {
    ...config,
    collection: process.env.QDRANT_FLASHCARDS_COLLECTION || `${config.collection}-flashcards`
  };
}

async function ensureFlashcardsCollection(config) {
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

/** ID determinista del punto a partir de la clave (versión:idioma:palabra). */
export function getFlashcardPointId(key) {
  return getVideoPointId(`flashcard:${key}`);
}

/** Contenido guardado para la clave, o null si no existe. */
export async function readStoredFlashcard(key) {
  const config = getFlashcardsConfig();
  await ensureFlashcardsCollection(config);
  const data = await qdrantRequest(config, `/points/${getFlashcardPointId(key)}`, { allowNotFound: true });
  const payload = data?.result?.payload;
  if (payload?.key !== key || !payload.meaning || !payload.example) return null;
  return { meaning: payload.meaning, example: payload.example };
}

/** Guarda (o reemplaza) el contenido de la clave. */
export async function writeStoredFlashcard(key, { word, lang, meaning, example }) {
  const config = getFlashcardsConfig();
  await ensureFlashcardsCollection(config);
  await qdrantRequest(config, '/points?wait=true', {
    method: 'PUT',
    body: {
      points: [{
        id: getFlashcardPointId(key),
        vector: [1],
        payload: { key, word, lang, meaning, example, createdAt: new Date().toISOString() }
      }]
    }
  });
}

export const qdrantFlashcardStore = { read: readStoredFlashcard, write: writeStoredFlashcard };
