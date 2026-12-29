import { useCallback, useEffect, useRef } from 'react';
import { markWatched, pruneWatched } from '../utils/recentlyWatched.js';

// { [perfil]: { [clave del clip]: { views, at } } } — solo en este dispositivo.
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
 * Recuerda cuántas veces y cuándo vio el usuario cada video, para que salgan antes los menos vistos.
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

  /** Videos vistos por el perfil activo: clave → { views, at }. */
  const getWatchHistory = useCallback(() => getStore()[profileRef.current] || {}, [getStore]);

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

  return { getWatchHistory, recordWatched };
}
