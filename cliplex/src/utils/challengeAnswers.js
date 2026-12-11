// Corrección de los retos con frases (traducción y dictado) y bloques de palabras.
// Funciones puras, probadas con `node --test` (server/tests/feedChallenges.test.js).

/** Minúsculas, sin signos de puntuación y con espacios simples (conserva las tildes). */
export function normalizeSentence(value) {
  return String(value || '')
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^\p{L}\p{N}'\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Igual que normalizeSentence, pero además sin tildes. */
function foldSentence(value) {
  return normalizeSentence(value).normalize('NFD').replace(/\p{Diacritic}/gu, '').normalize('NFC');
}

/** Distancia de edición (inserciones, borrados y cambios de carácter). */
export function editDistance(left, right) {
  const a = [...left];
  const b = [...right];
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

/**
 * Corrige una frase escrita: 'exact' (igual salvo mayúsculas y signos), 'accents' (solo fallan
 * tildes), 'typo' (una errata pequeña: ≤ 1 carácter cada 12) o 'wrong'. Solo 'wrong' es fallo:
 * en un reto rápido no se castiga una tilde o una letra, pero se enseña la forma correcta.
 */
export function gradeSentence(answer, target) {
  const given = normalizeSentence(answer);
  const expected = normalizeSentence(target);
  if (!given || !expected) return 'wrong';
  if (given === expected) return 'exact';
  const foldedGiven = foldSentence(answer);
  const foldedExpected = foldSentence(target);
  if (foldedGiven === foldedExpected) return 'accents';
  const allowed = Math.max(1, Math.floor([...foldedExpected].length / 12));
  return editDistance(foldedGiven, foldedExpected) <= allowed ? 'typo' : 'wrong';
}

export function isSentenceGradeCorrect(grade) {
  return grade === 'exact' || grade === 'accents' || grade === 'typo';
}

/** Palabras de una frase tal como se ven en los bloques (sin signos pegados). */
export function sentenceWords(sentence) {
  return String(sentence || '')
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter(Boolean);
}

/** ¿Los bloques elegidos (en orden) forman la frase? Ignora mayúsculas, tildes y signos. */
export function areBlocksCorrect(chosenWords, target) {
  return foldSentence(chosenWords.join(' ')) === foldSentence(target);
}
