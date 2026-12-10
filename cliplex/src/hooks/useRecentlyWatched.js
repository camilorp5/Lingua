import { useCallback, useEffect, useRef } from 'react';
import { markWatched, pruneWatched } from '../utils/recentlyWatched.js';

// { [perfil]: { [clave del clip]: marca de tiempo } } — solo en este dispositivo.
const STORAGE_KEY = 'clipLex_recent_watches';

function readStore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    const now = Date.now();
    return Object.fromEntries(Object.entries(saved).map(([profile, watched]) => [profile, pruneWatched(watched, now)]));
  } catch {
    return {};
  }
}

/**
 * Recuerda qué videos vio el usuario en los últimos días, para mandarlos al final del feed.
 * Se guarda en una ref (no en estado): solo se consulta al ordenar, no hace falta re-renderizar.
 */
export default function useRecentlyWatched(profileId) {
  const storeRef = useRef(null);
  const profileRef = useRef(profileId);

  useEffect(() => {
    profileRef.current = profileId;
  }, [profileId]);

  const getStore = useCallback(() => {
    if (!storeRef.current) storeRef.current = readStore();
    return storeRef.current;
  }, []);

  /** Mapa clave → fecha de los vistos recientemente por el perfil activo. */
  const getSeenAt = useCallback(() => getStore()[profileRef.current] || {}, [getStore]);

  const recordWatched = useCallback((clipKey) => {
    const profile = profileRef.current;
    if (!profile || !clipKey) return;
    const store = getStore();
    store[profile] = markWatched(store[profile] || {}, clipKey);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (error) {
      console.warn('[Lingua] No se pudo guardar el historial de videos vistos:', error);
    }
  }, [getStore]);

  return { getSeenAt, recordWatched };
}
