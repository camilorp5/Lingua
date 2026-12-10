// Orden del feed y retos de aprendizaje activo. Funciones puras (sin React), probadas con
// `node --test` (server/tests/feedMix.test.js).
import { getCardContent, getWordKey } from './flashcards.js';
import { splitBySeen } from './recentlyWatched.js';

export const CHALLENGE_FREQUENCIES = [0, 3, 5, 8];
export const DEFAULT_CHALLENGE_EVERY = 5;

function shuffle(items, random = Math.random) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function keywordOf(clip) {
  return (clip?.keyword || '').toLocaleLowerCase();
}

/**
 * Intercala los clips por palabra, en rondas: en cada ronda sale un clip de cada palabra (dos de
 * las rojas), en orden aleatorio. Así, con N palabras seleccionadas, en los primeros N videos
 * ya aparecen todas, en vez de ver 15 clips de una antes de pasar a la siguiente.
 * Dentro de cada palabra se respeta el orden recibido. Evita, si puede, que la última palabra
 * de una ronda sea la primera de la siguiente.
 * Con `seenAt` (clave → fecha) y `getKey`, los clips vistos recientemente quedan al final.
 */
export function interleaveByWord(clips, { statuses = {}, random = Math.random, seenAt, getKey } = {}) {
  // Los vistos recientemente van al final de la cola (intercalados igual, del más antiguo al
  // más reciente), para dar variedad sin descartarlos.
  if (seenAt && getKey) {
    const { fresh, seen } = splitBySeen(clips, seenAt, getKey);
    if (seen.length) {
      return [
        ...interleaveByWord(fresh, { statuses, random }),
        ...interleaveByWord(seen, { statuses, random })
      ];
    }
  }
  const groups = new Map();
  clips.forEach((clip) => {
    const key = keywordOf(clip);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(clip);
  });
  const result = [];
  let lastKey = null;
  while (groups.size) {
    let order = shuffle([...groups.keys()], random);
    if (order.length > 1 && order[0] === lastKey) order = [...order.slice(1), order[0]];
    for (const key of order) {
      const queue = groups.get(key);
      const take = statuses[key] === 'red' ? 2 : 1;
      result.push(...queue.splice(0, take));
      if (!queue.length) groups.delete(key);
      lastKey = key;
    }
  }
  return result;
}

/**
 * Acerca el siguiente clip de una palabra (tras fallar un reto): lo mueve a `distance` puestos
 * por delante de `fromIndex`. Solo toca la parte aún no vista.
 */
export function bringWordCloser(clips, word, fromIndex, distance = 2) {
  const key = (word || '').toLocaleLowerCase();
  const target = fromIndex + distance;
  const index = clips.findIndex((clip, position) => position > target && keywordOf(clip) === key);
  if (index === -1 || target >= clips.length) return clips;
  const result = [...clips];
  const [clip] = result.splice(index, 1);
  result.splice(target, 0, clip);
  return result;
}

// --- Retos en el feed ---------------------------------------------------------

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalize(value) {
  return String(value || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase();
}

/** Línea del clip que contiene la palabra (o una de sus formas), con la palabra tapada. */
export function createClipBlank(clip) {
  const forms = [...new Set([clip?.keyword, ...(clip?.keywordForms || [])].filter(Boolean))]
    .sort((left, right) => right.length - left.length);
  const lines = Array.isArray(clip?.lines) && clip.lines.length
    ? clip.lines.map((line) => line.text)
    : [clip?.targetSentence].filter(Boolean);
  for (const text of lines) {
    for (const form of forms) {
      const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])(${escapeRegExp(form)})(?=[^\\p{L}\\p{N}]|$)`, 'iu');
      const match = text.match(pattern);
      if (match) {
        const start = match.index + match[1].length;
        return {
          text: `${text.slice(0, start)}_____${text.slice(start + match[2].length)}`,
          answer: match[2]
        };
      }
    }
  }
  return null;
}

/** Palabra de la bóveda (con su contenido de flashcard) para una clave. */
function findVaultEntry(vaultWords, key) {
  return vaultWords.find((entry) => getWordKey(entry) === key);
}

/**
 * Reto sobre uno de los últimos clips vistos. `recentClips`: los clips anteriores al reto (el
 * más reciente al final). `pool`: palabras del feed y de la bóveda para las opciones falsas.
 * Devuelve null si no hay material para ningún tipo de reto.
 */
export function buildChallenge({ recentClips, vaultWords = [], poolWords = [], canListen = true, random = Math.random }) {
  const candidates = [...recentClips].reverse().filter((clip) => clip?.keyword);
  if (!candidates.length) return null;
  // Se prefiere la palabra más reciente; si no da para un reto, se prueba con las anteriores.
  for (const clip of candidates) {
    const key = keywordOf(clip);
    const word = clip.keyword;
    const otherWords = [...new Set(poolWords.filter((other) => other && other.toLocaleLowerCase() !== key))];
    const entry = findVaultEntry(vaultWords, key);
    const meaning = entry ? getCardContent(entry).meaning.trim() : '';
    const otherMeanings = [...new Set(vaultWords
      .filter((other) => getWordKey(other) !== key)
      .map((other) => getCardContent(other).meaning.trim())
      .filter((text) => text && text !== meaning))];
    const blank = createClipBlank(clip);

    const builders = {
      // Completar la frase que acabas de escuchar.
      cloze: () => (blank && otherWords.length >= 1
        ? { sentence: blank.text, answer: blank.answer, options: shuffle([blank.answer, ...shuffle(otherWords, random).slice(0, 3)], random) }
        : null),
      // ¿Qué significa? (significado en el idioma de la palabra, como en las flashcards).
      meaning: () => (meaning && otherMeanings.length >= 2
        ? { answer: meaning, options: shuffle([meaning, ...shuffle(otherMeanings, random).slice(0, 3)], random) }
        : null),
      // Escucha y elige la palabra.
      listening: () => (canListen && otherWords.length >= 2
        ? { answer: word, options: shuffle([word, ...shuffle(otherWords, random).slice(0, 3)], random) }
        : null)
    };
    for (const type of shuffle(Object.keys(builders), random)) {
      const data = builders[type]();
      if (data) {
        return {
          type,
          word,
          lang: clip.feedLang,
          videoId: clip.videoId,
          correctIndex: data.options.indexOf(data.answer),
          ...data
        };
      }
    }
  }
  return null;
}

/** ¿La opción elegida es la correcta? (sin tildes ni mayúsculas, por si hay duplicados). */
export function isChallengeAnswerCorrect(challenge, optionIndex) {
  if (!challenge || optionIndex === null || optionIndex === undefined) return false;
  return normalize(challenge.options[optionIndex]) === normalize(challenge.answer);
}

/** Generador pseudoaleatorio reproducible (un reto no cambia al volver a dibujar el feed). */
export function seededRandom(seedText) {
  let seed = 0;
  for (const char of String(seedText)) seed = (seed * 31 + char.codePointAt(0)) % 2147483647;
  let value = seed || 1;
  return () => {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
}

/**
 * Elementos del feed: los clips y, cada `every` clips, un reto sobre lo que se acaba de ver.
 * Cada elemento: { kind: 'clip', clip, clipIndex } | { kind: 'challenge', challenge, clipIndex, id }
 * (`clipIndex` del reto = índice del último clip anterior). `every` = 0 desactiva los retos.
 */
export function buildFeedItems(clips, { every = DEFAULT_CHALLENGE_EVERY, vaultWords = [], canListen = true } = {}) {
  const items = [];
  const vaultPool = vaultWords.map((entry) => entry.word).filter(Boolean);
  // Las opciones de un reto salen solo de lo anterior a él (y de la bóveda): así no cambian
  // cuando se cargan palabras nuevas más adelante en el feed.
  const seenKeywords = [];
  clips.forEach((clip, clipIndex) => {
    if (clip.keyword && !seenKeywords.includes(clip.keyword)) seenKeywords.push(clip.keyword);
    items.push({ kind: 'clip', clip, clipIndex });
    const position = clipIndex + 1;
    if (!every || position % every !== 0 || position >= clips.length) return;
    const recentClips = clips.slice(Math.max(0, position - every), position);
    const id = `challenge:${position}:${recentClips.map((item) => `${item.videoId}:${item.startSec || 0}`).join('|')}`;
    const poolWords = [...new Set([...seenKeywords, ...vaultPool])];
    const challenge = buildChallenge({ recentClips, vaultWords, poolWords, canListen, random: seededRandom(id) });
    if (challenge) items.push({ kind: 'challenge', challenge, clipIndex, id });
  });
  return items;
}
