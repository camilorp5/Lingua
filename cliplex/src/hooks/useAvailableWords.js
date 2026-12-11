import { useEffect, useState } from 'react';
import { fetchAvailableWords } from '../services/apiClient.js';
import { t } from '../i18n/index.js';

const EMPTY_WORDS = [];
// Última lista por idioma: al volver a la bóveda se muestra al instante mientras se actualiza.
const lastWordsByLanguage = new Map();

/** Palabras del idioma con videos ya guardados en el servidor: [{ word, clips }]. */
export default function useAvailableWords(language) {
  const [state, setState] = useState({ language: null, words: EMPTY_WORDS, error: '' });

  useEffect(() => {
    if (!language) return undefined;
    const controller = new AbortController();
    fetchAvailableWords({ targetLang: language, signal: controller.signal })
      .then((words) => {
        lastWordsByLanguage.set(language, words);
        setState({ language, words, error: '' });
      })
      .catch((error) => {
        if (error.name === 'AbortError') return;
        console.error('Could not load the available words:', error);
        setState({
          language,
          words: lastWordsByLanguage.get(language) || EMPTY_WORDS,
          error: t('No se pudieron cargar las palabras disponibles.')
        });
      });
    return () => controller.abort();
  }, [language]);

  const isCurrent = state.language === language;
  return {
    words: isCurrent ? state.words : lastWordsByLanguage.get(language) || EMPTY_WORDS,
    isLoading: !isCurrent && !lastWordsByLanguage.has(language),
    error: isCurrent ? state.error : ''
  };
}
