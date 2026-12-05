// Cliente mínimo de Qdrant compartido por la caché de transcripciones y la lista de videos prohibidos.
import { createHash } from 'node:crypto';

export function getQdrantConfig() {
  const url = process.env.QDRANT_URL;
  if (!url) {
    const error = new Error('Falta QDRANT_URL en la configuración del servidor.');
    error.status = 503;
    throw error;
  }

  return {
    url: url.replace(/\/+$/, ''),
    apiKey: process.env.QDRANT_API_KEY,
    collection: process.env.QDRANT_COLLECTION || 'youtube-transcripts'
  };
}

export async function qdrantRequest(config, path, { method = 'GET', body, allowNotFound = false, allowConflict = false } = {}) {
  const response = await fetch(
    `${config.url}/collections/${encodeURIComponent(config.collection)}${path}`,
    {
      method,
      headers: {
        ...(config.apiKey ? { 'api-key': config.apiKey } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    }
  );
  const data = await response.json().catch(() => null);

  if (allowNotFound && response.status === 404) return null;
  if (allowConflict && response.status === 409) {
    return data;
  }
  if (!response.ok) {
    const error = new Error(
      data?.status?.error || data?.result?.error || `Qdrant request failed (${response.status}).`
    );
    error.status = 503;
    throw error;
  }
  return data;
}

// ID de punto determinista (UUID) a partir del ID del video de YouTube.
export function getVideoPointId(videoId) {
  const hash = createHash('sha256').update(videoId).digest('hex').slice(0, 32).split('');
  hash[12] = '5';
  hash[16] = ((parseInt(hash[16], 16) & 0x3) | 0x8).toString(16);
  const id = hash.join('');
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
}
