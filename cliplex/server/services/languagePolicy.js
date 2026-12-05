// Política de variantes regionales por idioma.
// La app sigue usando el código base ('pt') en el frontend, Qdrant, cachés y bóvedas;
// aquí se decide qué región buscar y qué variantes aceptar o rechazar.

const LANGUAGE_POLICIES = {
  pt: {
    regionCode: 'BR',
    // Orden de preferencia de subtítulos: primero pt-BR, después pt genérico.
    subtitleVariants: ['pt-BR', 'pt'],
    excludedVariants: ['pt-PT'],
  },
};

function normalizeTag(value) {
  return value.trim().replace(/_/g, '-').toLowerCase();
}

function getBaseLanguage(language) {
  return normalizeTag(language).split('-')[0];
}

function getPolicy(language) {
  return typeof language === 'string' && language.trim()
    ? LANGUAGE_POLICIES[getBaseLanguage(language)]
    : undefined;
}

/** true si `language` (p. ej. 'pt-PT', 'pt_PT', 'pt-PT-x') es una variante excluida. */
export function isExcludedLanguageVariant(language, expectedLanguage = language) {
  if (typeof language !== 'string' || !language.trim()) return false;
  const tag = normalizeTag(language);
  return (getPolicy(expectedLanguage)?.excludedVariants || []).some((variant) => {
    const excluded = variant.toLowerCase();
    return tag === excluded || tag.startsWith(`${excluded}-`);
  });
}

/** Mismo idioma base y no excluido: 'pt' y 'pt-BR' coinciden con 'pt'; 'pt-PT' no. */
export function isLanguageMatch(language, expectedLanguage) {
  if (typeof language !== 'string' || !language.trim()) return false;
  return getBaseLanguage(language) === getBaseLanguage(expectedLanguage)
    && !isExcludedLanguageVariant(language, expectedLanguage);
}

/**
 * ¿Los idiomas declarados por un video encajan con el idioma buscado?
 * - Sin idiomas declarados: se acepta (no hay información en contra).
 * - Se acepta si alguno coincide sin ser una variante excluida ("pt" o "pt-BR"), aunque en la
 *   lista también figure una excluida ("pt-PT").
 * - Se rechaza si solo hay variantes excluidas u otros idiomas.
 */
export function isDeclaredLanguageAccepted(languages, expectedLanguage) {
  const declared = (Array.isArray(languages) ? languages : [])
    .filter((language) => typeof language === 'string' && language.trim());
  return declared.length === 0 || declared.some((language) => isLanguageMatch(language, expectedLanguage));
}

/** Códigos de pista a probar, en orden de preferencia (coincidencia exacta). */
export function getSubtitleVariants(language) {
  const policy = getPolicy(language);
  if (policy) return policy.subtitleVariants;
  const normalized = language.trim().replace(/_/g, '-');
  return [...new Set([normalized, getBaseLanguage(language)])];
}

/**
 * Valor de `--sub-langs` para yt-dlp (expresiones regulares ancladas).
 * Para idiomas con política se usan códigos exactos: `pt.*` seleccionaría también pt-PT
 * y traducciones automáticas como `pt-en` o `pt-PT-de`, que no corresponden al audio.
 * `-orig` es la pista automática en el idioma original del video.
 */
export function getYtDlpSubtitlePatterns(language) {
  const policy = getPolicy(language);
  if (!policy) {
    return [...new Set(
      getSubtitleVariants(language).flatMap((variant) => [variant, `${variant}.*`])
    )].join(',');
  }
  return [
    ...policy.subtitleVariants.flatMap((variant) => [variant, `${variant}-orig`]),
    ...policy.excludedVariants.map((variant) => `-${variant}.*`),
  ].join(',');
}

/** Posición de preferencia de un archivo de subtítulos descargado (menor = mejor; null = rechazado). */
export function getSubtitleLanguageRank(fileLanguage, language) {
  if (isExcludedLanguageVariant(fileLanguage, language)) return null;
  const candidates = getSubtitleVariants(language)
    .flatMap((variant) => [variant, `${variant}-orig`])
    .map((variant) => variant.toLowerCase());
  const index = candidates.indexOf(fileLanguage.toLowerCase());
  if (index !== -1) return index;
  return getPolicy(language) ? null : candidates.length;
}

/** regionCode para la búsqueda de YouTube Data API (p. ej. 'BR' para portugués). */
export function getSearchRegionCode(language) {
  return getPolicy(language)?.regionCode;
}

/**
 * Normaliza el idioma recibido al código base de la app ('pt-BR' → 'pt').
 * Devuelve null si está vacío o es una variante excluida ('pt-PT').
 */
export function resolveAppLanguage(language) {
  if (typeof language !== 'string' || !language.trim()) return null;
  if (isExcludedLanguageVariant(language)) return null;
  return getBaseLanguage(language);
}
