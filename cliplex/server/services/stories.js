// Historias para el juego "Completa la historia".
//
// Las historias se generan con Groq usando 2–4 palabras y se guardan para siempre en Qdrant
// (storyStore.js), compartidas entre todos los usuarios. `npm run generate-stories` crea unas 50
// por idioma con las palabras que ya tienen videos; si para una bóveda no hay suficientes, el
// servidor genera alguna más con sus palabras y también la guarda.
import { STORY_SETTINGS, generateStory as generateStoryWithGroq } from './groqService.js';
import { qdrantStoryStore } from './storyStore.js';

export const STORY_LANGUAGES = ['en', 'es', 'pt', 'it', 'de', 'fr', 'ko'];
export const STORIES_PER_REQUEST = 5;
export const MAX_GENERATED_PER_REQUEST = 2;
const MIN_STORY_WORDS = 35;
const MAX_STORY_WORDS = 200;
const MAX_TITLE_LENGTH = 60;
const LIST_TTL_MS = 10 * 60 * 1000;
const MARKER = /\[\[([^[\]]{1,60})\]\]/g;

function keyOf(word) {
  return String(word || '').normalize('NFC').trim().toLocaleLowerCase();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wrapUnmarked(plain, words, lang) {
  let result = plain;
  for (const word of words) {
    // En coreano las partículas van pegadas a la palabra (사랑을): solo se mira el inicio.
    const end = lang === 'ko' ? '' : '(?=[^\\p{L}\\p{N}]|$)';
    const pattern = new RegExp(`(^|[^\\p{L}\\p{N}\\[])(${escapeRegExp(word)})${end}`, 'giu');
    result = result.replace(pattern, '$1[[$2]]');
  }
  return result;
}

/** Cuenta palabras (en coreano, bloques separados por espacios). */
function countWords(text) {
  return text.replace(MARKER, '$1').split(/\s+/).filter(Boolean).length;
}

/**
 * Limpia y valida una historia del modelo. Devuelve { title, text, words } o null si no sirve:
 * cada palabra pedida debe aparecer marcada como [[palabra]] y escrita exactamente igual
 * (sin contar mayúsculas). Las marcas sobre otras palabras se quitan; las apariciones sin
 * marcar de las palabras pedidas se marcan (si no, el hueco tendría la respuesta al lado).
 */
export function normalizeStory(raw, words, lang) {
  const wanted = new Map(words.map((word) => [keyOf(word), word.normalize('NFC').trim()]));
  let text = String(raw?.story || '').normalize('NFC')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  text = text.replace(MARKER, (match, inner) => (wanted.has(keyOf(inner)) ? `[[${inner.trim()}]]` : inner));
  // Marca las apariciones sueltas, solo fuera de las marcas existentes.
  text = text.split(/(\[\[[^[\]]+\]\])/).map((part) => (
    part.startsWith('[[') ? part : wrapUnmarked(part, [...wanted.values()], lang)
  )).join('');

  const used = new Set([...text.matchAll(MARKER)].map((match) => keyOf(match[1])));
  if ([...wanted.keys()].some((key) => !used.has(key))) return null;
  const length = countWords(text);
  if (length < MIN_STORY_WORDS || length > MAX_STORY_WORDS) return null;
  const title = String(raw?.title || '').replace(/\[\[|\]\]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_LENGTH);
  return { title, text, words: [...wanted.values()] };
}

/** Elige `size` palabras al azar, dando preferencia a las de `preferred` (rojas, amarillas). */
export function pickStoryWords(words, { size, random = Math.random, usage } = {}) {
  const pool = [...new Map(words.map((word) => [keyOf(word), word])).values()];
  const shuffled = pool
    .map((word) => ({ word, sort: random(), used: usage?.get(keyOf(word)) || 0 }))
    .sort((left, right) => left.used - right.used || left.sort - right.sort)
    .map(({ word }) => word);
  return shuffled.slice(0, Math.min(size, shuffled.length));
}

/** Cuántas palabras lleva una historia según cuántas haya disponibles (2 a 4). */
export function getStoryWordCount(available, random = Math.random) {
  if (available >= 4) return random() < 0.5 ? 3 : 4;
  return Math.min(available, 3);
}

/** Genera y valida una historia (hasta 2 intentos). Devuelve la historia o null. */
export async function createStory({ lang, words, generate = generateStoryWithGroq, random = Math.random }) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const setting = STORY_SETTINGS[Math.floor(random() * STORY_SETTINGS.length)];
    const raw = await generate({ lang, words, setting });
    const story = normalizeStory(raw, words, lang);
    if (story) return { lang, ...story };
  }
  return null;
}

const listCache = new Map(); // lang -> { at, stories }

async function listStories(store, lang, now) {
  const cached = listCache.get(lang);
  if (cached && now - cached.at < LIST_TTL_MS) return cached.stories;
  const stories = await store.list(lang);
  listCache.set(lang, { at: now, stories });
  return stories;
}

export function clearStoryListCache() {
  listCache.clear();
}

/**
 * Historias para una bóveda: las guardadas que usan al menos 2 de sus palabras (primero las que
 * usan solo palabras de la bóveda), al azar. Si no llegan a `count` y `allowGenerate()` lo
 * permite, se generan hasta MAX_GENERATED_PER_REQUEST nuevas con palabras de la bóveda
 * (primero `priorityWords`) y se guardan para todos. Si ya hay alguna historia, las nuevas se
 * escriben en segundo plano (salen en la próxima partida); si no hay ninguna, se esperan.
 */
export async function getStoriesForVault(lang, vaultWords, {
  count = STORIES_PER_REQUEST,
  priorityWords = [],
  store = qdrantStoryStore,
  generate = generateStoryWithGroq,
  allowGenerate = () => false,
  random = Math.random,
  now = Date.now(),
  awaitGeneration
} = {}) {
  const vault = new Map(vaultWords.map((word) => [keyOf(word), word]));
  let stories = [];
  try {
    stories = await listStories(store, lang, now);
  } catch (error) {
    console.warn('[Stories] No se pudieron leer las historias guardadas:', error?.message || error);
  }

  const eligible = stories
    .map((story) => {
      const hits = story.words.filter((word) => vault.has(keyOf(word))).length;
      return { story, hits, complete: hits === story.words.length, sort: random() };
    })
    .filter(({ story, hits }) => hits >= Math.min(2, story.words.length))
    .sort((left, right) => Number(right.complete) - Number(left.complete) || left.sort - right.sort)
    .slice(0, count)
    .map(({ story }) => story);

  const missing = Math.min(count - eligible.length, MAX_GENERATED_PER_REQUEST);
  if (missing <= 0 || vault.size < 2 || !allowGenerate(missing)) return eligible;

  const task = generateForVault({ lang, vault, missing, priorityWords, store, generate, random });
  // Si ya hay alguna historia, se responde al momento y las nuevas quedan para la próxima partida.
  const wait = awaitGeneration ?? eligible.length === 0;
  if (!wait) {
    task.catch(() => {});
    return eligible;
  }
  return [...eligible, ...(await task)];
}

async function generateForVault({ lang, vault, missing, priorityWords, store, generate, random }) {
  const priority = priorityWords.map(keyOf).filter((key) => vault.has(key));
  const usage = new Map([...vault.keys()].map((key) => [key, priority.includes(key) ? -1 : 0]));
  const created = await Promise.all(Array.from({ length: missing }, async () => {
    const words = pickStoryWords([...vault.values()], { size: getStoryWordCount(vault.size, random), random, usage });
    words.forEach((word) => usage.set(keyOf(word), (usage.get(keyOf(word)) || 0) + 1));
    try {
      const story = await createStory({ lang, words, generate, random });
      if (!story) return null;
      let id = null;
      try {
        id = await store.write(story);
        listCache.get(lang)?.stories.push({ id, ...story });
      } catch (error) {
        console.warn('[Stories] No se pudo guardar la historia:', error?.message || error);
      }
      return { id: id || `tmp-${Math.floor(random() * 1e9)}`, ...story };
    } catch (error) {
      console.warn('[Stories] No se pudo generar la historia:', error?.message || error);
      return null;
    }
  }));
  return created.filter(Boolean);
}
