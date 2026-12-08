import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchBannedVideoIds, syncBannedVideos } from '../services/apiClient.js';

const STORAGE_KEY = 'clipLex_blocked_videos';
const EMPTY_BLOCKED = {};

function readBlockedVideos() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch (error) {
    console.error('Could not read blocked videos:', error);
    return {};
  }
}

function getWordKey(language, word) {
  return `${language}:${(word || '').trim().toLocaleLowerCase()}`;
}

const SYNC_CHUNK_SIZE = 1000;
// Cada cuánto se vuelve a pedir la lista global (además de al volver a la pestaña).
const BANNED_REFRESH_MS = 60_000;
const EMPTY_BANNED = new Set();

// Todos los videos eliminados en este navegador (de todos los perfiles).
function listBlockedVideos(blockedByProfile) {
  const videos = new Map();
  Object.values(blockedByProfile).forEach((profileBlocked) => {
    Object.entries(profileBlocked || {}).forEach(([wordKey, videoIds]) => {
      const separator = wordKey.indexOf(':');
      const targetLang = wordKey.slice(0, separator);
      const word = wordKey.slice(separator + 1);
      (Array.isArray(videoIds) ? videoIds : []).forEach((videoId) => {
        if (!videos.has(videoId)) videos.set(videoId, { videoId, word, targetLang });
      });
    });
  });
  return [...videos.values()];
}

// Un video eliminado desaparece para todos: cualquier perfil, palabra y dispositivo.
// - Este navegador guarda lo que eliminó cada perfil (para ocultarlo al instante y reenviarlo
//   si el servidor no lo recibió): { [profileId]: { [`${idioma}:${palabra}`]: [videoId, ...] } }
// - El servidor lo prohíbe en la lista global, que aquí se consulta periódicamente para
//   ocultar también lo eliminado desde otros dispositivos (`enabled`: tras elegir perfil).
export default function useBlockedVideos(profileId, { enabled = true } = {}) {
  const [blockedByProfile, setBlockedByProfile] = useState(readBlockedVideos);
  const [bannedIds, setBannedIds] = useState(EMPTY_BANNED);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(blockedByProfile));
    } catch (error) {
      console.error('Could not save blocked videos:', error);
    }
  }, [blockedByProfile]);

  // Sincroniza con la lista global los eliminados que el servidor aún no recibió en esta sesión
  // (incluye los eliminados antes de existir la lista global, o cuando falló la petición).
  const syncedIdsRef = useRef(new Set());
  useEffect(() => {
    if (!enabled) return;
    const pending = listBlockedVideos(blockedByProfile)
      .filter(({ videoId }) => !syncedIdsRef.current.has(videoId));
    if (!pending.length) return;
    pending.forEach(({ videoId }) => syncedIdsRef.current.add(videoId));
    (async () => {
      for (let index = 0; index < pending.length; index += SYNC_CHUNK_SIZE) {
        const chunk = pending.slice(index, index + SYNC_CHUNK_SIZE);
        try {
          await syncBannedVideos(chunk);
        } catch (error) {
          // Se reintenta en la próxima sesión.
          chunk.forEach(({ videoId }) => syncedIdsRef.current.delete(videoId));
          console.warn('[Lingua] No se pudieron sincronizar los videos eliminados:', error.message);
        }
      }
    })();
  }, [blockedByProfile, enabled]);

  // Lista global: al entrar, cada minuto y al volver a la pestaña.
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    const refresh = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const ids = await fetchBannedVideoIds({ signal: controller.signal });
        setBannedIds((current) => (
          current.size === ids.length && ids.every((videoId) => current.has(videoId)) ? current : new Set(ids)
        ));
      } catch (error) {
        if (error.name !== 'AbortError') {
          console.warn('[Lingua] No se pudo leer la lista de videos eliminados:', error.message);
        }
      }
    };
    refresh();
    const timer = setInterval(refresh, BANNED_REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [enabled]);

  // Eliminados en este navegador (por cualquier perfil) + lista global.
  const hiddenIds = useMemo(() => {
    const ids = new Set(bannedIds);
    listBlockedVideos(blockedByProfile).forEach(({ videoId }) => ids.add(videoId));
    return ids;
  }, [bannedIds, blockedByProfile]);

  const isVideoBlocked = useCallback((videoId) => hiddenIds.has(videoId), [hiddenIds]);

  const blockVideo = useCallback((videoId, word, language) => {
    if (!profileId || !videoId || !word) return;
    const wordKey = getWordKey(language, word);
    setBlockedByProfile((current) => {
      const profileBlocked = current[profileId] || EMPTY_BLOCKED;
      const videoIds = profileBlocked[wordKey] || [];
      if (videoIds.includes(videoId)) return current;
      return {
        ...current,
        [profileId]: { ...profileBlocked, [wordKey]: [...videoIds, videoId] }
      };
    });
  }, [profileId]);

  return { isVideoBlocked, blockVideo };
}
