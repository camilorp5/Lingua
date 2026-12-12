import { useCallback, useEffect, useState } from 'react';

// Repertorio de Lingua Music: canciones guardadas por perfil e idioma.
// { [perfil]: { [idioma]: [{ videoId, title, artist, thumbnail, addedAt }] } }
// Va en su propia clave (entra sola en la copia de seguridad: prefijo clipLex_).
const STORAGE_KEY = 'clipLex_music_library';
const EMPTY = [];

function readLibrary() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

export default function useMusicLibrary(profileId) {
  const [library, setLibrary] = useState(readLibrary);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(library));
    } catch (error) {
      console.error('Could not save the music library:', error);
    }
  }, [library]);

  const getSongs = useCallback(
    (lang) => (profileId && Array.isArray(library[profileId]?.[lang]) ? library[profileId][lang] : EMPTY),
    [library, profileId]
  );

  const updateSongs = useCallback((lang, update) => {
    if (!profileId) return;
    setLibrary((current) => {
      const profile = current[profileId] || {};
      const songs = Array.isArray(profile[lang]) ? profile[lang] : [];
      return { ...current, [profileId]: { ...profile, [lang]: update(songs) } };
    });
  }, [profileId]);

  const addSong = useCallback((lang, song) => {
    if (!song?.videoId) return;
    updateSongs(lang, (songs) => (songs.some((item) => item.videoId === song.videoId)
      ? songs
      : [{ videoId: song.videoId, title: song.title, artist: song.artist, thumbnail: song.thumbnail, addedAt: new Date().toISOString() }, ...songs]));
  }, [updateSongs]);

  const removeSong = useCallback((lang, videoId) => {
    updateSongs(lang, (songs) => songs.filter((item) => item.videoId !== videoId));
  }, [updateSongs]);

  return { getSongs, addSong, removeSong };
}
