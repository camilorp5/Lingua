// Traducción de la interfaz (botones, textos, avisos). No toca los subtítulos ni el contenido
// que se aprende.
//
// La clave es el propio texto en español: t('Añadir a mi bóveda'). Cada idioma tiene su catálogo
// en ./locales/<código>.js; si falta una traducción se muestra el español. Variables entre
// llaves: t('Palabra {n} de {total}', { n, total }).
// `tk('texto')` solo marca un texto para traducir más tarde (listas definidas fuera de los
// componentes); devuelve el mismo texto. La prueba server/tests/i18n.test.js comprueba que
// todos los textos marcados están traducidos en todos los idiomas.
import en from './locales/en.js';
import pt from './locales/pt.js';
import it from './locales/it.js';
import de from './locales/de.js';
import fr from './locales/fr.js';

export const CATALOGS = { en, pt, it, de, fr };
export const UI_LOCALES = { es: 'es-ES', en: 'en-GB', pt: 'pt-BR', it: 'it-IT', de: 'de-DE', fr: 'fr-FR' };

let current = 'es';

/** Cambia el idioma de la interfaz (lo llama App en cada render con el idioma elegido). */
export function setUiLanguage(lang) {
  current = lang in CATALOGS || lang === 'es' ? lang : 'es';
  if (typeof document !== 'undefined' && document.documentElement.lang !== current) {
    document.documentElement.lang = current;
  }
}

export function getUiLanguage() {
  return current;
}

/** Locale para fechas y números (toLocaleDateString...). */
export function getUiLocale() {
  return UI_LOCALES[current] || 'es-ES';
}

export function t(key, vars) {
  const text = (current !== 'es' && CATALOGS[current]?.[key]) || key;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));
}

export function tk(key) {
  return key;
}
