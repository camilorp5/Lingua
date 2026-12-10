// Almacén clave → datos en una colección propia de Qdrant (<QDRANT_COLLECTION>-<sufijo>).
// Para contenido generado una vez por palabra y compartido por todos (pistas, imágenes...).
// La caché en disco de Render se borra con cada deploy; esto no.
import { getQdrantConfig, getVideoPointId, qdrantRequest } from './qdrantClient.js';

export function createPayloadStore(suffix) {
  let collectionReady = null;

  function getConfig() {
    const config = getQdrantConfig();
    return { ...config, collection: `${config.collection}-${suffix}` };
  }

  async function ensureCollection(config) {
    if (!collectionReady) {
      collectionReady = (async () => {
        const collection = await qdrantRequest(config, '', { allowNotFound: true });
        if (collection) return;
        await qdrantRequest(config, '', { method: 'PUT', body: { vectors: { size: 1, distance: 'Dot' } }, allowConflict: true });
      })().catch((error) => {
        collectionReady = null;
        throw error;
      });
    }
    await collectionReady;
  }

  const pointId = (key) => getVideoPointId(`${suffix}:${key}`);

  return {
    async read(key) {
      const config = getConfig();
      await ensureCollection(config);
      const data = await qdrantRequest(config, `/points/${pointId(key)}`, { allowNotFound: true });
      const payload = data?.result?.payload;
      return payload?.key === key ? payload.value ?? null : null;
    },
    async write(key, value) {
      const config = getConfig();
      await ensureCollection(config);
      await qdrantRequest(config, '/points?wait=true', {
        method: 'PUT',
        body: { points: [{ id: pointId(key), vector: [1], payload: { key, value, createdAt: new Date().toISOString() } }] }
      });
    }
  };
}
