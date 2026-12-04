import { useCallback, useEffect, useState } from 'react';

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

// Videos que cada perfil eliminó para una palabra concreta:
// { [profileId]: { [`${idioma}:${palabra}`]: [videoId, ...] } }
export default function useBlockedVideos(profileId) {
  const [blockedByProfile, setBlockedByProfile] = useState(readBlockedVideos);
  const blocked = (profileId && blockedByProfile[profileId]) || EMPTY_BLOCKED;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(blockedByProfile));
    } catch (error) {
      console.error('Could not save blocked videos:', error);
    }
  }, [blockedByProfile]);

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
