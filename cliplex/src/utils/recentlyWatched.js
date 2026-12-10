// Videos vistos recientemente: { [clave del clip]: marca de tiempo }. Funciones puras, probadas
// con `node --test` (server/tests/recentlyWatched.test.js).

export const RECENT_WATCH_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
export const MAX_RECENT_WATCHES = 3000;

/** Quita lo que ya no es reciente y, si hay demasiado, conserva lo más nuevo. */
export function pruneWatched(watched, now = Date.now()) {
  const entries = Object.entries(watched || {})
    .filter(([, at]) => Number.isFinite(at) && now - at < RECENT_WATCH_WINDOW_MS)
    .sort((left, right) => right[1] - left[1])
    .slice(0, MAX_RECENT_WATCHES);
  return Object.fromEntries(entries);
}

export function markWatched(watched, clipKey, now = Date.now()) {
  if (!clipKey) return watched;
  return pruneWatched({ ...watched, [clipKey]: now }, now);
}

/**
 * Separa los clips en no vistos (en su orden) y vistos recientemente, estos ordenados del que
 * se vio hace más tiempo al más reciente: así, al final de la cola, se repite primero lo más viejo.
 */
export function splitBySeen(clips, seenAt = {}, getKey = () => null) {
  const fresh = [];
  const seen = [];
  clips.forEach((clip, index) => {
    const at = seenAt[getKey(clip)];
    if (Number.isFinite(at)) seen.push({ clip, at, index });
    else fresh.push(clip);
  });
  seen.sort((left, right) => left.at - right.at || left.index - right.index);
  return { fresh, seen: seen.map(({ clip }) => clip) };
}

/** Pone los clips vistos recientemente al final, sin descartarlos. */
export function moveSeenToEnd(clips, seenAt, getKey) {
  const { fresh, seen } = splitBySeen(clips, seenAt, getKey);
  return [...fresh, ...seen];
}
