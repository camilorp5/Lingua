export const LANGUAGES = [
  { code: 'en', name: 'English', flag: '🇬🇧', speechLang: 'en-US' },
  { code: 'es', name: 'Español', flag: '🇪🇸', speechLang: 'es-ES' },
  // Código interno 'pt' (compatible con Qdrant y bóvedas guardadas); contenido solo de Brasil.
  { code: 'pt', name: 'Português (Brasil)', flag: '🇧🇷', speechLang: 'pt-BR' },
  { code: 'it', name: 'Italiano', flag: '🇮🇹', speechLang: 'it-IT' },
  { code: 'de', name: 'Deutsch', flag: '🇩🇪', speechLang: 'de-DE' },
  { code: 'fr', name: 'Français', flag: '🇫🇷', speechLang: 'fr-FR' },
  // Solo para aprender: la interfaz no está traducida al coreano.
  { code: 'ko', name: '한국어', flag: '🇰🇷', speechLang: 'ko-KR', learnOnly: true }
];

// Idiomas en los que se puede poner la interfaz.
export const UI_LANGUAGES = LANGUAGES.filter((language) => !language.learnOnly);
