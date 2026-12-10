import { useEffect } from 'react';
import { LANGUAGES, UI_LANGUAGES } from '../config/languages.js';

// Ajustes del último uso: al volver a abrir la app se recupera el idioma que se estaba
// aprendiendo, el idioma de la interfaz y si la traducción estaba oculta. (El encuadre del
// video y la traducción de subtítulos ya se recuerdan en sus propios hooks.)
const STORAGE_KEY = 'clipLex_last_session';
const TARGET_CODES = LANGUAGES.map(({ code }) => code);
const UI_CODES = UI_LANGUAGES.map(({ code }) => code);
const DEFAULTS = { targetLang: 'en', uiLang: 'es', hideTranslation: false };

export function readLastSession() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') || {};
    return {
      targetLang: TARGET_CODES.includes(saved.targetLang) ? saved.targetLang : DEFAULTS.targetLang,
      uiLang: UI_CODES.includes(saved.uiLang) ? saved.uiLang : DEFAULTS.uiLang,
      hideTranslation: typeof saved.hideTranslation === 'boolean' ? saved.hideTranslation : DEFAULTS.hideTranslation
    };
  } catch {
    return DEFAULTS;
  }
}

/** Guarda los ajustes de la sesión cada vez que cambian (se leen con readLastSession). */
export default function useLastSession({ targetLang, uiLang, hideTranslation }) {
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ targetLang, uiLang, hideTranslation }));
    } catch {
      // Sin localStorage: la próxima vez se abre con los valores por defecto.
    }
  }, [targetLang, uiLang, hideTranslation]);
}
