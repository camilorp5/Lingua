// Tapa la palabra objetivo dentro de una pista (significado, definición, frase...) para que la
// pista no regale la respuesta. Local y sin IA: sirve también para pistas ya guardadas.
// Probado en server/tests/hideWord.test.js.

export const WORD_BLANK = '___';

const TOKEN = /[\p{L}\p{N}]+/gu;

/** Minúsculas y sin tildes (é → e, ç → c); el hangul queda en sus letras (jamo). */
function fold(value) {
  return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

/** ¿`token` es la palabra o una forma suya (plural, conjugación, partícula coreana)? */
function isFormOf(token, target) {
  if (token === target) return true;
  if (/[ᄀ-ᇿ]/.test(target)) return token.startsWith(target); // coreano: 사랑 → 사랑은
  if (target.length <= 5) {
    // Palabras cortas: solo plurales, para no tapar otras palabras que empiezan igual.
    return token === `${target}s` || token === `${target}es`;
  }
  // Raíz sin las 2 últimas letras: chapéu → chapéus, madrugar → madrugamos.
  return token.startsWith(target.slice(0, -2)) && token.length <= target.length + 4;
}

/**
 * Devuelve `text` con la palabra (o expresión de varias palabras) tapada por "___". Si la pista
 * empieza por la palabra como título ("Saudade: nostalgia…", "Polvo (n.) — …"), quita ese
 * comienzo. Devuelve '' si no queda nada útil.
 */
export function hideWordInText(text, word) {
  const value = String(text || '').trim();
  const targets = [...fold(word).matchAll(TOKEN)].map((match) => match[0]);
  if (!value || !targets.length) return value;

  const tokens = [...value.matchAll(TOKEN)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    folded: fold(match[0])
  }));
  const spans = [];
  for (let index = 0; index + targets.length <= tokens.length; index += 1) {
    const matches = targets.every((target, offset) => (
      offset === targets.length - 1
        ? isFormOf(tokens[index + offset].folded, target)
        : tokens[index + offset].folded === target
    ));
    if (matches) {
      spans.push([tokens[index].start, tokens[index + targets.length - 1].end]);
      index += targets.length - 1;
    }
  }
  if (!spans.length) return value;

  let result = '';
  let cursor = 0;
  for (const [start, end] of spans) {
    result += value.slice(cursor, start) + WORD_BLANK;
    cursor = end;
  }
  result += value.slice(cursor);

  // "___: …", "___ (n.) — …", "___ = …" al principio: es la palabra como título, sobra.
  const withoutTitle = result.replace(/^[\s"'“«]*___[\s"'”»]*(\([^)]*\)\s*)?[:=\-–—,.]\s*/u, '');
  const trimmed = withoutTitle.trim();
  if (!trimmed || trimmed === WORD_BLANK || !/[\p{L}\p{N}]/u.test(trimmed.replaceAll(WORD_BLANK, ''))) return '';
  return trimmed === result.trim() ? trimmed : trimmed.charAt(0).toLocaleUpperCase() + trimmed.slice(1);
}

/** ¿El texto contiene la palabra (o una forma suya)? */
export function revealsWord(text, word) {
  return Boolean(text) && hideWordInText(text, word) !== String(text).trim();
}
