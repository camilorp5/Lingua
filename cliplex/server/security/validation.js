// Validación de palabras recibidas del cliente antes de gastar cuota (YouTube, Groq) o
// guardar nada en caché.

export const MAX_WORD_LENGTH = 60;
// Letras de cualquier alfabeto (incluido coreano), marcas diacríticas, dígitos y los signos
// que aparecen en palabras y expresiones: espacio, apóstrofo, guion, punto.
const WORD_PATTERN = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} '’.-]*$/u;
const HAS_LETTER = /\p{L}/u;

/** true si es una palabra o expresión corta razonable (al menos una letra, sin símbolos raros). */
export function isAcceptableWord(word) {
  if (typeof word !== 'string') return false;
  const trimmed = word.normalize('NFC').trim().replace(/\s+/g, ' ');
  return trimmed.length > 0
    && trimmed.length <= MAX_WORD_LENGTH
    && WORD_PATTERN.test(trimmed)
    && HAS_LETTER.test(trimmed);
}
