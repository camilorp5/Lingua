import { useCallback, useEffect, useRef, useState } from 'react';
import { syncBannedVideos } from '../services/apiClient.js';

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

// Videos que cada perfil eliminó para una palabra concreta:
// { [profileId]: { [`${idioma}:${palabra}`]: [videoId, ...] } }
// Además se envían al servidor, que los prohíbe para siempre (`enabled`: tras elegir perfil).
export default function useBlockedVideos(profileId, { enabled = true } = {}) {
  const [blockedByProfile, setBlockedByProfile] = useState(readBlockedVideos);
  const blocked = (profileId && blockedByProfile[profileId]) || EMPTY_BLOCKED;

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

  const isVideoBlocked = useCallback((videoId, word, language) => (
    Boolean(videoId) && (blocked[getWordKey(language, word)] || []).includes(videoId)
  ), [blocked]);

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
