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

// Palabras con las que el modelo no logró escribir una historia válida: no se reintentan en un tiempo
// (evita gastar cuota de Groq en cada partida con una palabra rara o mal escrita).
const FAILED_WORD_COOLDOWN_MS = 24 * 60 * 60 * 1000;
// Si hay palabras NUEVAS sin historia, se espera a escribir una como mucho este tiempo; si tarda
// más, la partida empieza con lo que hay y la historia queda para la próxima.
const NEW_WORD_WAIT_MS = 15_000;
// Peso de cada palabra al elegir historias: primero las nuevas, luego las que cuestan.
const WEIGHT_NEW = 4;
const WEIGHT_PRIORITY = 2;
const WEIGHT_OTHER = 1;
// Las que acaban de salir en el juego pesan mucho menos, sean del tipo que sean.
const RECENT_FACTOR = 0.1;
const failedWords = new Map(); // `${lang}:${clave}` -> instante hasta el que no se reintenta

export function clearFailedStoryWords() {
  failedWords.clear();
}

function hasRecentFailure(lang, key, now) {
  const until = failedWords.get(`${lang}:${key}`);
  return Boolean(until && until > now);
}

/**
 * Elige hasta `count` historias que cubran el máximo de palabras de la bóveda (algoritmo voraz de
 * cobertura): cada vez toma la que aporta más peso en palabras aún no cubiertas en esta partida
 * (nuevas > rojas/amarillas > resto). En empate, primero las que solo usan palabras de la bóveda.
 */
export function selectStoriesByCoverage(candidates, weightOf, count) {
  const remaining = [...candidates];
  const covered = new Set();
  const selected = [];
  while (selected.length < count && remaining.length) {
    let bestIndex = 0;
    let bestGain = -1;
    remaining.forEach((candidate, index) => {
      const gain = candidate.keys.reduce((sum, key) => sum + (covered.has(key) ? 0 : weightOf(key)), 0);
      const best = remaining[bestIndex];
      if (gain > bestGain
        || (gain === bestGain && (Number(candidate.complete) - Number(best.complete) || best.sort - candidate.sort) > 0)) {
        bestIndex = index;
        bestGain = gain;
      }
    });
    const [chosen] = remaining.splice(bestIndex, 1);
    chosen.keys.forEach((key) => covered.add(key));
    selected.push(chosen);
  }
  return selected;
}

/**
 * Historias para una bóveda.
 *  1. Elige entre las guardadas (con al menos 2 palabras de la bóveda) las que cubren más palabras,
 *     empezando por las nuevas (`newWords`) y las que cuestan (`priorityWords`). Las palabras de
 *     `recentWords` pesan menos, y las historias ya vistas (`recentStoryIds`, de la más antigua a la
 *     más reciente) solo completan la partida si faltan; entonces se escriben otras nuevas.
 *  2. Las palabras de la bóveda que no salen en NINGUNA historia guardada se apuntan para escribir
 *     historias nuevas con ellas (hasta MAX_GENERATED_PER_REQUEST por petición, si `allowGenerate()`
 *     lo permite), aunque ya haya historias suficientes: así cada palabra nueva acaba teniendo la suya.
 *  3. Si alguna palabra NUEVA no tiene historia, se espera a escribirla (como mucho NEW_WORD_WAIT_MS)
 *     para que salga ya en esta partida; si no, las nuevas se escriben en segundo plano.
 * Devuelve { stories, pendingWords }: `pendingWords` son las palabras que aún no tienen historia y se
 * están escribiendo (saldrán en la próxima partida).
 */
export async function getStoriesForVaultDetailed(lang, vaultWords, {
  count = STORIES_PER_REQUEST,
  priorityWords = [],
  newWords = [],
  recentWords = [],
  recentStoryIds = [],
  store = qdrantStoryStore,
  generate = generateStoryWithGroq,
  allowGenerate = () => false,
  random = Math.random,
  now = Date.now(),
  awaitGeneration,
  newWordWaitMs = NEW_WORD_WAIT_MS
} = {}) {
  const vault = new Map(vaultWords.map((word) => [keyOf(word), word]));
  const fresh = new Set(newWords.map(keyOf).filter((key) => vault.has(key)));
  const priority = new Set(priorityWords.map(keyOf).filter((key) => vault.has(key)));
  const recent = new Set(recentWords.map(keyOf));
  const weightOf = (key) => (fresh.has(key) ? WEIGHT_NEW : priority.has(key) ? WEIGHT_PRIORITY : WEIGHT_OTHER)
    * (recent.has(key) ? RECENT_FACTOR : 1);
  const seenOrder = new Map(recentStoryIds.map((id, index) => [id, index]));

  let stories = [];
  try {
    stories = await listStories(store, lang, now);
  } catch (error) {
    console.warn('[Stories] No se pudieron leer las historias guardadas:', error?.message || error);
  }

  const storyCount = new Map(); // clave de palabra de la bóveda -> historias que la usan
  const candidates = [];
  for (const story of stories) {
    const keys = [...new Set(story.words.map(keyOf).filter((key) => vault.has(key)))];
    keys.forEach((key) => storyCount.set(key, (storyCount.get(key) || 0) + 1));
    if (keys.length >= Math.min(2, story.words.length)) {
      candidates.push({ story, keys, complete: keys.length === story.words.length, sort: random() });
    }
  }
  const unseen = selectStoriesByCoverage(candidates.filter(({ story }) => !seenOrder.has(story.id)), weightOf, count);
  const seen = candidates
    .filter(({ story }) => seenOrder.has(story.id))
    .sort((left, right) => seenOrder.get(left.story.id) - seenOrder.get(right.story.id));
  const eligible = [...unseen, ...seen].slice(0, count).map(({ story }) => story);

  // Palabras sin ninguna historia (las que fallaron hace poco no se reintentan).
  const uncovered = [...vault.keys()]
    .filter((key) => !storyCount.get(key) && !hasRecentFailure(lang, key, now))
    .sort((left, right) => weightOf(right) - weightOf(left) || random() - 0.5);
  const storiesForUncovered = Math.ceil(uncovered.length / 2);
  const missing = Math.min(Math.max(count - unseen.length, storiesForUncovered), MAX_GENERATED_PER_REQUEST);
  if (missing <= 0 || vault.size < 2 || !allowGenerate(missing)) {
    return { stories: eligible, pendingWords: [] };
  }

  const task = generateForVault({ lang, vault, missing, targets: uncovered, priority, recent, store, generate, random, now });
  const pendingWords = uncovered.slice(0, missing * 2).map((key) => vault.get(key));
  const newUncovered = uncovered.some((key) => fresh.has(key));
  const wait = awaitGeneration ?? (eligible.length === 0 || newUncovered);
  if (!wait) {
    task.catch(() => {});
    return { stories: eligible, pendingWords };
  }

  // Con historias ya disponibles, la espera tiene un límite; sin ninguna, se espera lo necesario.
  let timer;
  const timeout = eligible.length && awaitGeneration === undefined
    ? new Promise((resolve) => { timer = setTimeout(() => resolve(null), newWordWaitMs); })
    : null;
  const created = await (timeout ? Promise.race([task, timeout]) : task);
  clearTimeout(timer);
  if (!created) {
    task.catch(() => {});
    return { stories: eligible, pendingWords };
  }
  const coveredNow = new Set(created.flatMap((story) => story.words.map(keyOf)));
  // Las recién escritas van primero (traen las palabras nuevas); se mantiene el total pedido.
  const combined = [...created, ...eligible].slice(0, Math.max(count, created.length));
  return { stories: combined, pendingWords: pendingWords.filter((word) => !coveredNow.has(keyOf(word))) };
}

/** Igual que getStoriesForVaultDetailed, pero devuelve solo la lista de historias. */
export async function getStoriesForVault(lang, vaultWords, options = {}) {
  return (await getStoriesForVaultDetailed(lang, vaultWords, options)).stories;
}

/**
 * Escribe `missing` historias. Cada una incluye hasta 2 palabras de `targets` (las que no tienen
 * historia, en orden de importancia) y se completa con otras de la bóveda (primero las que cuestan).
 */
async function generateForVault({ lang, vault, missing, targets, priority, recent, store, generate, random, now }) {
  const usage = new Map([...vault.keys()].map((key) => [key, (priority.has(key) ? -1 : 0) + (recent.has(key) ? 2 : 0)]));
  const queue = [...targets];
  const plans = Array.from({ length: missing }, () => {
    const size = getStoryWordCount(vault.size, random);
    const picked = queue.splice(0, Math.min(2, size)).map((key) => vault.get(key));
    picked.forEach((word) => usage.set(keyOf(word), Infinity));
    const rest = pickStoryWords([...vault.values()].filter((word) => !picked.includes(word)), {
      size: size - picked.length,
      random,
      usage
    });
    const words = [...picked, ...rest];
    rest.forEach((word) => usage.set(keyOf(word), (usage.get(keyOf(word)) || 0) + 1));
    return { words, targets: picked };
  });

  const created = await Promise.all(plans.map(async ({ words, targets: planTargets }) => {
    try {
      const story = await createStory({ lang, words, generate, random });
      if (!story) {
        // No se pudo usar bien alguna palabra: las objetivo descansan un día.
        planTargets.forEach((word) => failedWords.set(`${lang}:${keyOf(word)}`, now + FAILED_WORD_COOLDOWN_MS));
        return null;
      }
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
