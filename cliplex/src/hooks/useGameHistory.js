import { useCallback } from 'react';
import { normalizeGameHistory, recordGame } from '../utils/games/gameHistory.js';

// { [perfil]: { [idioma]: historial } } — ver utils/games/gameHistory.js.
const STORAGE_KEY = 'clipLex_game_history';
// Copia en memoria: si no se puede guardar, la rotación sigue funcionando en esta sesión.
let store = null;

function getStore() {
  if (store) return store;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    store = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    store = {};
  }
  return store;
}

/** Qué palabras e historias han salido en Fricción. Solo se consulta al empezar una partida. */
export default function useGameHistory(profileId) {
  const getHistory = useCallback((lang) => normalizeGameHistory(getStore()[profileId]?.[lang]), [profileId]);

  const record = useCallback((lang, keys, storyIds) => {
    const current = getStore();
    store = { ...current, [profileId]: { ...current[profileId], [lang]: recordGame(current[profileId]?.[lang], keys, storyIds) } };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (error) {
      console.warn('[Lingua] No se pudo guardar el historial de juegos:', error);
    }
  }, [profileId]);

  return { getHistory, record };
}
