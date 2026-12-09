// Coreano: las palabras llevan partículas y terminaciones pegadas ("사랑" aparece como "사랑을",
// "사랑이에요"…), así que una palabra coincide con el inicio de un token, no con el token entero.
// Se detecta por el alfabeto (hangul), no por el idioma configurado.

const HANGUL_PATTERN = /\p{Script=Hangul}/u;

export function containsHangul(value) {
  return typeof value === 'string' && HANGUL_PATTERN.test(value);
}

/**
 * ¿`token` (una palabra del texto) corresponde a `form` (la palabra buscada)?
 * Ambos deben venir normalizados igual y con las sílabas compuestas (NFC): con NFD,
 * "가" sería prefijo de "각".
 */
export function tokenMatchesForm(token, form) {
  if (!token || !form) return false;
  return containsHangul(form) ? token.startsWith(form) : token === form || token === `${form}s`;
}
