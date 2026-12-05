// Utilidades para completar la lista de clips de una palabra sin tocar los que ya tiene
// (`npm run top-up-clips` y POST /api/admin/top-up-word).

export const TOP_UP_CLIP_LIMIT = 10;

/** Dos clips son el mismo si son del mismo video y sus intervalos se solapan. */
export function clipsOverlap(left, right) {
  if (!left || !right || left.videoId !== right.videoId) return false;
  const leftStart = Number(left.startSec) || 0;
  const rightStart = Number(right.startSec) || 0;
  const leftEnd = Number(left.endSec) || leftStart;
  const rightEnd = Number(right.endSec) || rightStart;
  if (leftStart === rightStart) return true;
  return leftStart < rightEnd && rightStart < leftEnd;
}

/**
 * Conserva `existing` (en su orden, sin los excluidos) y añade al final los clips de
 * `additions` que no repiten ni solapan ninguno, hasta `limit`.
 */
export function mergeClips(existing, additions, { limit = TOP_UP_CLIP_LIMIT, isExcluded = () => false } = {}) {
  const merged = (Array.isArray(existing) ? existing : []).filter((clip) => clip?.videoId && !isExcluded(clip));
  const added = [];
  for (const clip of Array.isArray(additions) ? additions : []) {
    if (merged.length >= limit) break;
    if (!clip?.videoId || isExcluded(clip) || merged.some((other) => clipsOverlap(other, clip))) continue;
    merged.push(clip);
    added.push(clip);
  }
  return { clips: merged, added };
}

/** Clips de una entrada de la caché de búsquedas ({ status, body }); [] si no hay o era un 404. */
export function clipsFromSearchEntry(entry) {
  return entry?.status === 200 && Array.isArray(entry.body) ? entry.body : [];
}
