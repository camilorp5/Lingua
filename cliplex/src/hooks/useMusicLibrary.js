import { useCallback, useEffect, useState } from 'react';

// Repertorio de Lingua Music: canciones guardadas por perfil e idioma.
// { [perfil]: { [idioma]: [{ videoId, title, artist, thumbnail, addedAt }] } }
// Va en su propia clave (entra sola en la copia de seguridad: prefijo clipLex_).
// El historial de escuchas, igual pero en clipLex_music_history.
const STORAGE_KEY = 'clipLex_music_library';
// Escuchadas (la más reciente primero), con el mismo formato: base de «Para ti».
const HISTORY_KEY = 'clipLex_music_history';
const MAX_HISTORY = 30;
const EMPTY = [];

function readStored(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

function saveStored(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.error(`Could not save ${key}:`, error);
  }
}

export default function useMusicLibrary(profileId) {
  const [library, setLibrary] = useState(() => readStored(STORAGE_KEY));
  const [history, setHistory] = useState(() => readStored(HISTORY_KEY));

  useEffect(() => saveStored(STORAGE_KEY, library), [library]);
  useEffect(() => saveStored(HISTORY_KEY, history), [history]);

  const getHistory = useCallback(
    (lang) => (profileId && Array.isArray(history[profileId]?.[lang]) ? history[profileId][lang] : EMPTY),
    [history, profileId]
  );

  /** Canción escuchada: pasa al principio del historial del idioma. */
  const recordPlay = useCallback((lang, song) => {
    if (!profileId || !song?.videoId) return;
    setHistory((current) => {
      const profile = current[profileId] || {};
      const songs = Array.isArray(profile[lang]) ? profile[lang] : [];
      if (songs[0]?.videoId === song.videoId) return current;
      const entry = { videoId: song.videoId, title: song.title, artist: song.artist, thumbnail: song.thumbnail, playedAt: new Date().toISOString() };
      const next = [entry, ...songs.filter((item) => item.videoId !== song.videoId)].slice(0, MAX_HISTORY);
      return { ...current, [profileId]: { ...profile, [lang]: next } };
    });
  }, [profileId]);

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

  return { getSongs, addSong, removeSong, getHistory, recordPlay };
}
