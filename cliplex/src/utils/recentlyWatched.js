// Historial de videos vistos: { [clave del clip]: { views, at } } (cuántas veces y cuándo la última).
// Decide el ORDEN en que salen, nunca los descarta. Funciones puras, probadas con `node --test`
// (server/tests/recentlyWatched.test.js).

const DAY_MS = 24 * 60 * 60 * 1000;
// Cuánto descansa un video tras verlo 1, 2, 3 y 4 o más veces: cuanto más visto, menos frecuente.
const REST_DAYS = [14, 21, 30, 45];
const MAX_AGE_MS = 365 * DAY_MS;
export const MAX_WATCHES = 5000;
// Volver a pasar por el mismo video en este rato no cuenta como otra vez.
const SAME_VIEW_MS = 30 * 60 * 1000;

/** Entrada del historial; las antiguas eran solo la fecha. null si no es válida. */
function readEntry(value) {
  if (Number.isFinite(value)) return { views: 1, at: value };
  return Number.isFinite(value?.at) && value.views > 0 ? { views: value.views, at: value.at } : null;
}

/** Quita lo muy antiguo y, si hay demasiado, conserva lo más nuevo. */
export function pruneWatched(watched, now = Date.now()) {
  return Object.fromEntries(Object.entries(watched || {})
    .map(([key, value]) => [key, readEntry(value)])
    .filter(([, entry]) => entry && now - entry.at < MAX_AGE_MS)
    .sort(([, left], [, right]) => right.at - left.at)
    .slice(0, MAX_WATCHES));
}

export function markWatched(watched, clipKey, now = Date.now()) {
  if (!clipKey) return watched;
  const previous = readEntry(watched?.[clipKey]);
  if (previous && now - previous.at < SAME_VIEW_MS) return watched;
  return pruneWatched({ ...watched, [clipKey]: { views: (previous?.views || 0) + 1, at: now } }, now);
}

/** Descanso cumplido: 0 = recién visto; 1 o más = ya puede volver a salir con normalidad. */
function getRested({ views, at }, now) {
  return (now - at) / (REST_DAYS[Math.min(views, REST_DAYS.length) - 1] * DAY_MS);
}

// Videos vistos en cualquiera de sus tramos (la clave es «id:video:segundo», ver reelClipKey.js).
function getSeenVideos(history) {
  return new Set(Object.keys(history).map((key) => key.split(':').at(-2)));
}

/**
 * Reparte los clips en tres grupos, cada uno ya ordenado:
 *  - `ready`: nunca vistos y vistos que ya descansaron. Primero los menos vistos; entre los nunca
 *    vistos, antes los de videos de los que tampoco se vio otro tramo.
 *  - `resting`: a más de la mitad del descanso. `recent`: vistos hace poco.
 *    En ambos, primero el que más ha descansado.
 */
export function groupByNovelty(clips, history = {}, getKey = () => null, now = Date.now()) {
  const seenVideos = getSeenVideos(history);
  const ranked = clips.map((clip, index) => {
    const entry = readEntry(history[getKey(clip)]);
    return { clip, index, entry, views: entry?.views || 0, rested: entry ? getRested(entry, now) : Infinity, known: seenVideos.has(clip.videoId) ? 1 : 0 };
  });
  const pick = (matches, compare) => ranked.filter(matches)
    .sort((left, right) => compare(left, right) || left.index - right.index)
    .map(({ clip }) => clip);
  const mostRested = (left, right) => right.rested - left.rested;
  return {
    ready: pick(({ rested }) => rested >= 1, (left, right) => (
      left.views - right.views || left.known - right.known || (left.entry?.at || 0) - (right.entry?.at || 0)
    )),
    resting: pick(({ rested }) => rested >= 0.5 && rested < 1, mostRested),
    recent: pick(({ rested }) => rested < 0.5, mostRested)
  };
}

/** Todos los clips, los menos vistos primero. */
export function orderByNovelty(clips, history, getKey, now) {
  const { ready, resting, recent } = groupByNovelty(clips, history, getKey, now);
  return [...ready, ...resting, ...recent];
}

/** Qué tiene por ofrecer una palabra: 0 = videos sin ver, 1 = solo descansados, 2 = todo reciente. */
export function getNoveltyRank(clips, history = {}, getKey = () => null, now = Date.now()) {
  const [first] = groupByNovelty(clips, history, getKey, now).ready;
  if (!first) return 2;
  return history[getKey(first)] ? 1 : 0;
}
