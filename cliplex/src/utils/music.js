// Lingua Music: utilidades puras de la letra sincronizada (probadas en server/tests/music.test.js).
import { tokenMatchesForm } from '../../shared/hangul.js';

/** Minúsculas y sin tildes; el coreano se recompone (NFC) para comparar sílabas enteras. */
export function normalizeLyricToken(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/**
 * Índice de la línea que suena en `timeSec`: la última que ya empezó, mientras no haya pasado
 * más de `gapSec` desde que acabó (en los instrumentales no queda ninguna marcada). -1 si
 * ninguna.
 */
export function findActiveLyricIndex(lines, timeSec, { gapSec = 3 } = {}) {
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lines[middle].startSec <= timeSec + 0.15) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  if (found < 0) return -1;
  return timeSec <= lines[found].endSec + gapSec ? found : -1;
}

/**
 * Buscador de palabras de la bóveda dentro de la letra: devuelve, para un trozo de texto, la
 * palabra de la bóveda que es (o su plural), o null. Solo palabras sueltas.
 */
export function createVaultMatcher(vaultWords) {
  const forms = new Map();
  for (const entry of vaultWords || []) {
    const word = String(entry?.word || '').trim();
    if (!word || /\s/.test(word)) continue;
    const form = normalizeLyricToken(word);
    if (form && !forms.has(form)) forms.set(form, word);
  }
  const list = [...forms.entries()];
  return (piece) => {
    const token = normalizeLyricToken(piece);
    if (!token) return null;
    if (forms.has(token)) return forms.get(token);
    const match = list.find(([form]) => tokenMatchesForm(token, form));
    return match ? match[1] : null;
  };
}

/** Palabras de la bóveda que aparecen en la letra, en orden de aparición y sin repetir. */
export function findVaultWordsInLyrics(lines, matcher) {
  const found = [];
  for (const line of lines || []) {
    for (const piece of String(line.text || '').split(/\s+/)) {
      const word = matcher(piece);
      if (word && !found.includes(word)) found.push(word);
    }
  }
  return found;
}

/** Bloques de líneas para traducir por partes (el servidor acepta hasta 60 por petición). */
export function chunkLines(lines, size = 50) {
  const chunks = [];
  for (let index = 0; index < lines.length; index += size) chunks.push(lines.slice(index, index + size));
  return chunks;
}
