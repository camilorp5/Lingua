import { useEffect } from 'react';
import { LANGUAGES, UI_LANGUAGES } from '../config/languages.js';

// Ajustes del último uso: al volver a abrir la app se recupera el idioma que se estaba
// aprendiendo, el idioma de la interfaz, si la traducción estaba oculta y el modo (videos o música). (El encuadre del
// video y la traducción de subtítulos ya se recuerdan en sus propios hooks.)
const STORAGE_KEY = 'clipLex_last_session';
const TARGET_CODES = LANGUAGES.map(({ code }) => code);
const UI_CODES = UI_LANGUAGES.map(({ code }) => code);
const APP_MODES = ['videos', 'music', 'team'];
// appMode: Lingua Videos (feed de clips) o Lingua Music (canciones con letra).
const DEFAULTS = { targetLang: 'en', uiLang: 'es', hideTranslation: false, appMode: 'videos' };

export function readLastSession() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') || {};
    return {
      targetLang: TARGET_CODES.includes(saved.targetLang) ? saved.targetLang : DEFAULTS.targetLang,
      uiLang: UI_CODES.includes(saved.uiLang) ? saved.uiLang : DEFAULTS.uiLang,
      hideTranslation: typeof saved.hideTranslation === 'boolean' ? saved.hideTranslation : DEFAULTS.hideTranslation,
      appMode: APP_MODES.includes(saved.appMode) ? saved.appMode : DEFAULTS.appMode
    };
  } catch {
    return DEFAULTS;
  }
}

/** Guarda los ajustes de la sesión cada vez que cambian (se leen con readLastSession). */
export default function useLastSession({ targetLang, uiLang, hideTranslation, appMode = 'videos' }) {
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ targetLang, uiLang, hideTranslation, appMode }));
    } catch {
      // Sin localStorage: la próxima vez se abre con los valores por defecto.
    }
  }, [targetLang, uiLang, hideTranslation, appMode]);
}
