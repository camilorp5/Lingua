import { useEffect, useRef } from 'react';
import { requestClipRefill } from '../services/apiClient.js';

const FIRST_DELAY_MS = 20 * 1000;
const INTERVAL_MS = 3 * 60 * 1000;

/**
 * Mientras la app está a la vista, pide al servidor de vez en cuando que siga completando por detrás
 * los videos que faltan (p. ej. los eliminados) en las palabras de la bóveda.
 */
export default function useBackgroundRefill({ profileId, targetLang, words }) {
  const wordsRef = useRef(words);
  useEffect(() => {
    wordsRef.current = words;
  }, [words]);

  useEffect(() => {
    const refill = () => {
      if (document.visibilityState !== 'visible') return;
      requestClipRefill({ words: wordsRef.current.map((item) => item.word), targetLang, profileId })
        .catch((error) => console.warn('[Lingua] No se pudieron completar videos:', error.message));
    };
    const first = setTimeout(refill, FIRST_DELAY_MS);
    const interval = setInterval(refill, INTERVAL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [profileId, targetLang]);
}
