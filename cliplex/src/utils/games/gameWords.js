// Utilidades comunes de los juegos de Fricción (sopa de letras, crucigrama, ahorcado…).
// Funciones puras, probadas en server/tests/games.test.js.
import { getCardContent, getWordKey } from '../flashcards.js';
import { t } from '../../i18n/index.js';
import { getPlayPriority, normalizeGameHistory } from './gameHistory.js';
import { hideWordInText, revealsWord } from './hideWord.js';

/** Aleatorio reproducible a partir de un número (para pruebas y partidas repetibles). */
export function createRandom(seed = Date.now()) {
  let value = Math.abs(Math.floor(seed)) % 2147483647 || 1;
  return () => {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
}

export function shuffle(items, random = Math.random) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

/**
 * Forma de una palabra para las cuadrículas: mayúsculas y sin tildes (como en los pasatiempos
 * impresos). El coreano se recompone (NFC) para que cada sílaba sea una casilla.
 */
export function toGridForm(word) {
  return String(word || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .normalize('NFC')
    .toLocaleUpperCase();
}

/** Casillas (caracteres) de una palabra ya en forma de cuadrícula. */
export function toCells(gridWord) {
  return [...gridWord];
}

/** Sin tildes, mayúsculas ni signos: para comparar respuestas escritas. */
export function normalizeGuess(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Una sola palabra de letras (sin espacios ni signos): apta para sopa, crucigrama y ahorcado. */
export function isSingleWord(word) {
  return /^\p{L}+$/u.test(String(word || '').trim());
}

/**
 * Entradas de juego a partir de la bóveda: { key, word, meaning, example, translation? }.
 * Primero las que llevan más partidas sin salir (`history`, ver gameHistory.js); las rojas y
 * amarillas (`statuses`) vuelven antes. En empate, al azar.
 * `filter` deja solo las que sirven para un juego concreto.
 */
export function pickGameEntries(vaultWords, { count = 8, statuses = {}, history, random = Math.random, filter = () => true, uiLang = '' } = {}) {
  const seen = new Set();
  const entries = [];
  for (const entry of vaultWords || []) {
    const word = entry?.word?.trim();
    if (!word) continue;
    const key = getWordKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    const content = getCardContent(entry);
    const item = { key, word, meaning: content.meaning.trim(), example: content.example.trim() };
    // Cuándo se guardó (para dar prioridad a las palabras nuevas, p. ej. en las historias).
    if (entry.savedAt) item.savedAt = entry.savedAt;
    // Traducción del diccionario al idioma de la interfaz: último recurso como pista.
    const translation = uiLang ? entry.dictionaryMeaning?.[uiLang] : '';
    if (typeof translation === 'string' && translation.trim()) item.translation = translation.trim();
    if (filter(item)) entries.push(item);
  }
  const played = normalizeGameHistory(history);
  return shuffle(entries, random)
    .map((item, index) => ({ item, index, priority: getPlayPriority(played, item.key, statuses[item.key]) }))
    .sort((left, right) => right.priority - left.priority || left.index - right.index)
    .slice(0, count)
    .map(({ item }) => item);
}

/**
 * Pista de una palabra para los juegos (sopa, crucigrama, ahorcado…). Siempre sobre el
 * SIGNIFICADO o el USO, nunca sobre la forma (número de letras, inicial): una pista tiene que
 * obligar a recordar qué palabra expresa esa idea. Orden:
 *   1. significado de la tarjeta · 2. definición de la IA (`entry.clues`) · 3. frase de ejemplo
 *   con hueco · 4. frase de la IA con hueco · 5. categoría y sinónimos · 6. traducción al idioma
 *   de la interfaz (si no es un calco de la palabra).
 * Nunca contiene la palabra. Devuelve '' si no hay ninguna pista útil.
 */
export function getClue(entry) {
  if (!entry) return '';
  const word = entry.word;
  const clues = entry.clues || null;
  const meaning = hideWordInText(entry.meaning, word) || hideWordInText(clues?.definition, word);
  if (meaning) return meaning;
  const blank = blankWordInSentence(entry.example, word);
  if (blank) return blank;
  const sentence = hideWordInText(clues?.sentence, word);
  if (sentence.includes('___')) return sentence;
  const category = hideWordInText(clues?.category, word);
  const synonyms = (Array.isArray(clues?.synonyms) ? clues.synonyms : []).filter((item) => item && !revealsWord(item, word));
  const described = [
    category,
    synonyms.length ? t('Parecido a: {words}', { words: synonyms.join(', ') }) : ''
  ].filter(Boolean).join(' · ');
  if (described) return described;
  const translation = hideWordInText(entry.translation, word);
  if (translation && !translation.includes('___')) return t('En tu idioma: {text}', { text: translation });
  return '';
}

/** ¿La palabra tiene alguna pista de significado o de uso? */
export function hasClue(entry) {
  return Boolean(getClue(entry));
}

const CLUE_FETCH_TIMEOUT_MS = 6000;

/**
 * Completa las entradas sin significado ni ejemplo útil (p. ej. palabras iniciales cuya tarjeta
 * aún no se generó) con las pistas de IA del servidor (`fetchClues({ word, lang })`). Si el
 * servidor no responde a tiempo, la entrada queda como estaba.
 */
export async function enrichEntriesWithClues(entries, { lang, fetchClues, timeoutMs = CLUE_FETCH_TIMEOUT_MS } = {}) {
  if (!fetchClues) return entries;
  const needsClues = (entry) => !hideWordInText(entry.meaning, entry.word) && !blankWordInSentence(entry.example, entry.word);
  return Promise.all(entries.map(async (entry) => {
    if (!needsClues(entry) || entry.clues) return entry;
    let timer;
    try {
      const clues = await Promise.race([
        fetchClues({ word: entry.word, lang }),
        new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); })
      ]);
      return clues ? { ...entry, clues } : entry;
    } catch {
      return entry;
    } finally {
      clearTimeout(timer);
    }
  }));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Frase con la palabra tapada por "____", o '' si no aparece. */
export function blankWordInSentence(sentence, word) {
  if (!sentence || !word) return '';
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(word)}(?=[^\\p{L}\\p{N}]|$)`, 'iu');
  return pattern.test(sentence) ? sentence.replace(pattern, '$1____') : '';
}
