// Orden del feed y retos de aprendizaje activo. Funciones puras (sin React), probadas con
// `node --test` (server/tests/feedMix.test.js).
import { getCardContent, getWordKey } from './flashcards.js';
import { groupByNovelty } from './recentlyWatched.js';
import { hideWordInText } from './games/hideWord.js';
import { sentenceWords } from './challengeAnswers.js';
import { cleanTranscriptText } from '../../shared/transcriptText.js';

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
 * Con `history` (videos vistos) y `getKey`, los vistos hace poco quedan al final y en cada ronda
 * salen antes las palabras a las que les quedan videos sin ver.
 */
export function interleaveByWord(clips, { statuses = {}, random = Math.random, history, getKey, now } = {}) {
  // Primero lo no visto (y lo que ya descansó), luego lo que está descansando y al final lo recién
  // visto; cada grupo, intercalado igual. No se descarta nada.
  if (history && getKey) {
    const isNew = (clip) => !history[getKey(clip)];
    const { ready, resting, recent } = groupByNovelty(clips, history, getKey, now);
    return [ready, resting, recent].flatMap((group) => mixRounds(group, { statuses, random, isNew }));
  }
  return mixRounds(clips, { statuses, random });
}

function mixRounds(clips, { statuses, random, isNew }) {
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
    if (isNew) order = [...order.filter((key) => isNew(groups.get(key)[0])), ...order.filter((key) => !isNew(groups.get(key)[0]))];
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

// Categorías de retos del feed (se reparten al azar):
//  - choice: selección múltiple (completar la frase, significado o qué palabra oíste).
//  - translate: la frase del video traducida → reconstruirla en el idioma que se aprende.
//  - pairs: unir parejas (palabra ↔ significado o pronunciación ↔ significado).
//  - dictation: escuchar la frase del video y escribirla u ordenarla.
// translate y dictation tienen dos niveles: 'blocks' (fácil, bloques de palabras) y 'write'
// (difícil, escribir desde cero). El usuario puede cambiar de nivel antes de responder.
export const CHALLENGE_CATEGORIES = ['choice', 'translate', 'pairs', 'dictation'];
const MIN_SENTENCE_WORDS = 3;
const MAX_SENTENCE_WORDS = 12;
const BLOCK_DISTRACTORS = 2;
const MAX_PAIRS = 4;
const MIN_PAIRS = 3;
// Probabilidad del nivel difícil para palabras que aún no se dominan (las verdes siempre van en difícil).
const HARD_MODE_CHANCE = 0.3;

function foldWord(value) {
  return normalize(value).trim();
}

/**
 * Frase del clip para traducir o dictar: la línea con la palabra (o, si no, la frase del clip),
 * limpia y de 3 a 12 palabras. Devuelve { sentence, lines, lineIndex } o null.
 */
export function getClipSentence(clip) {
  const lines = (Array.isArray(clip?.lines) && clip.lines.length ? clip.lines.map((line) => line.text) : [clip?.targetSentence])
    .map((text) => cleanTranscriptText(text || ''));
  const forms = [...new Set([clip?.keyword, ...(clip?.keywordForms || [])].filter(Boolean))].map(foldWord);
  let lineIndex = lines.findIndex((text) => sentenceWords(text).some((word) => forms.includes(foldWord(word))));
  if (lineIndex === -1) lineIndex = lines.findIndex(Boolean);
  const sentence = lines[lineIndex];
  const count = sentenceWords(sentence).length;
  if (!sentence || count < MIN_SENTENCE_WORDS || count > MAX_SENTENCE_WORDS) return null;
  return { sentence, lines, lineIndex };
}

/**
 * Bloques para armar una frase: sus palabras más `BLOCK_DISTRACTORS` palabras que no están en
 * ella, barajadas (nunca en el orden correcto). [{ id, text }].
 */
export function buildSentenceBlocks(sentence, otherWords, random = Math.random) {
  const words = sentenceWords(sentence);
  const used = new Set(words.map(foldWord));
  const distractors = shuffle([...new Set(otherWords.filter((word) => word && !/\s/.test(word.trim())))]
    .filter((word) => !used.has(foldWord(word))), random)
    .slice(0, BLOCK_DISTRACTORS);
  const blocks = [...words, ...distractors].map((text, index) => ({ id: `b${index}`, text }));
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = shuffle(blocks, random);
    if (candidate.slice(0, words.length).some((block, index) => block.id !== `b${index}`)) return candidate;
  }
  return [...blocks].reverse();
}

/**
 * Parejas palabra ↔ significado: la palabra del reto primero, luego las de los últimos clips y
 * luego otras de la bóveda. El significado lleva la palabra tapada. null si hay menos de 3.
 */
export function buildPairs(vaultWords, preferredKeys, random = Math.random) {
  const seenMeanings = new Set();
  const candidates = [];
  for (const entry of vaultWords) {
    const word = entry?.word?.trim();
    const meaning = word ? hideWordInText(getCardContent(entry).meaning.trim(), word) : '';
    if (!meaning || seenMeanings.has(meaning.toLocaleLowerCase())) continue;
    seenMeanings.add(meaning.toLocaleLowerCase());
    candidates.push({ key: getWordKey(entry), word, meaning });
  }
  const rank = (key) => {
    const index = preferredKeys.indexOf(key);
    return index === -1 ? preferredKeys.length : index;
  };
  const ordered = shuffle(candidates, random).sort((left, right) => rank(left.key) - rank(right.key));
  const picked = ordered.slice(0, MAX_PAIRS);
  if (picked.length < MIN_PAIRS) return null;
  return picked.map((item, index) => ({ id: `p${index}`, word: item.word, meaning: item.meaning }));
}

/**
 * Reto sobre uno de los últimos clips vistos. `recentClips`: los clips anteriores al reto (el
 * más reciente al final). `poolWords`: palabras del feed y de la bóveda para las opciones falsas.
 * `uiLang`: idioma al que se traduce (reto de traducción). `statuses`: colores de la evaluación
 * (las verdes van en nivel difícil). `categories`: categorías permitidas.
 * Devuelve null si no hay material para ningún reto.
 */
export function buildChallenge({
  recentClips,
  vaultWords = [],
  poolWords = [],
  canListen = true,
  uiLang = '',
  statuses = {},
  categories = CHALLENGE_CATEGORIES,
  random = Math.random
}) {
  const candidates = [...recentClips].reverse().filter((clip) => clip?.keyword);
  if (!candidates.length) return null;
  const recentKeys = [...new Set(candidates.map(keywordOf))];
  const categoryOrder = shuffle(categories, random);
  // Se prefiere la palabra más reciente; si no da para un reto, se prueba con las anteriores.
  for (const clip of candidates) {
    const key = keywordOf(clip);
    const word = clip.keyword;
    const lang = clip.feedLang;
    const otherWords = [...new Set(poolWords.filter((other) => other && other.toLocaleLowerCase() !== key))];
    const entry = findVaultEntry(vaultWords, key);
    const meaning = entry ? getCardContent(entry).meaning.trim() : '';
    const otherMeanings = [...new Set(vaultWords
      .filter((other) => getWordKey(other) !== key)
      .map((other) => getCardContent(other).meaning.trim())
      .filter((text) => text && text !== meaning))];
    const blank = createClipBlank(clip);
    const mode = statuses[key] === 'green' || random() < HARD_MODE_CHANCE ? 'write' : 'blocks';
    const base = { word, lang, videoId: clip.videoId };

    const choiceBuilders = {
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

    const builders = {
      choice: () => {
        for (const type of shuffle(Object.keys(choiceBuilders), random)) {
          const data = choiceBuilders[type]();
          if (data) return { type, ...base, correctIndex: data.options.indexOf(data.answer), ...data };
        }
        return null;
      },
      translate: () => {
        if (!uiLang || !lang || uiLang === lang) return null;
        const source = getClipSentence(clip);
        if (!source) return null;
        return {
          type: 'translate', ...base, mode, from: lang, to: uiLang,
          sentence: source.sentence, lines: source.lines, lineIndex: source.lineIndex,
          blocks: buildSentenceBlocks(source.sentence, otherWords, random)
        };
      },
      dictation: () => {
        if (!canListen) return null;
        const source = getClipSentence(clip);
        if (!source) return null;
        return { type: 'dictation', ...base, mode, sentence: source.sentence, blocks: buildSentenceBlocks(source.sentence, otherWords, random) };
      },
      pairs: () => {
        const pairs = buildPairs(vaultWords, [key, ...recentKeys.filter((other) => other !== key)], random);
        if (!pairs) return null;
        const main = pairs.find((pair) => pair.word.toLocaleLowerCase() === key) || pairs[0];
        return {
          type: 'pairs', ...base, word: main.word,
          variant: canListen && random() < 0.5 ? 'audio' : 'meaning',
          pairs,
          rightOrder: shuffle(pairs.map((pair) => pair.id), random)
        };
      }
    };
    for (const category of categoryOrder) {
      const challenge = builders[category]?.();
      if (challenge) return { category, ...challenge };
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
export function buildFeedItems(clips, { every = DEFAULT_CHALLENGE_EVERY, vaultWords = [], canListen = true, uiLang = '', statuses = {} } = {}) {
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
    const challenge = buildChallenge({ recentClips, vaultWords, poolWords, canListen, uiLang, statuses, random: seededRandom(id) });
    if (challenge) items.push({ kind: 'challenge', challenge, clipIndex, id });
  });
  return items;
}
