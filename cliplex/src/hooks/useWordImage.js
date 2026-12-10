import { useEffect, useState } from 'react';
import { fetchWordImages } from '../services/apiClient.js';

/**
 * Imagen de referencia de una palabra. Si el usuario eligió o subió una, se usa esa; si no, la
 * primera que propone el servidor (Wikimedia, buscada una sola vez por palabra para todos).
 * `enabled: false` no pide nada al servidor (p. ej. en listas largas).
 */
export default function useWordImage(word, lang, chosen, { enabled = true } = {}) {
  const [result, setResult] = useState({ key: '', images: [], failed: false });
  const key = `${lang}:${word}`;
  const needsServer = enabled && Boolean(word) && !chosen?.dataUrl && !chosen?.hidden;

  useEffect(() => {
    if (!needsServer) return undefined;
    let cancelled = false;
    fetchWordImages({ word, lang })
      .then((data) => !cancelled && setResult({ key, images: Array.isArray(data?.images) ? data.images : [], failed: false }))
      .catch(() => !cancelled && setResult({ key, images: [], failed: true }));
    return () => {
      cancelled = true;
    };
  }, [key, lang, needsServer, word]);

  const candidates = result.key === key ? result.images : [];
  const loading = needsServer && result.key !== key;
  let image = null;
  if (chosen?.dataUrl) image = { src: chosen.dataUrl, uploaded: true };
  else if (chosen?.thumb) image = { src: chosen.thumb, title: chosen.title, page: chosen.page };
  else if (!chosen?.hidden && candidates[0]) image = { src: candidates[0].thumb, title: candidates[0].title, page: candidates[0].page };
  return { image, candidates, loading };
}
