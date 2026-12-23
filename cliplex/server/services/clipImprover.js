// Mejora en segundo plano las palabras con pocos videos, conservando los que ya tienen.
//
// Cada vez que la app pide palabras guardadas se eligen las que menos videos tienen y a las que ya
// les toca otro intento (ver shouldImproveEntry), y se buscan más de una en una. Cada ronda prueba
// consultas distintas; si no aparece nada nuevo, los intentos se van espaciando.
import { createPartialEntry, createSearchEntry, shouldImproveEntry } from '../cache/searchCache.js';
import { CLIPS_PER_WORD } from './clipTopUp.js';

export const MAX_IMPROVED_PER_REQUEST = 3;
const MAX_PENDING = 20;

/**
 * `readEntry(key)`, `saveEntry(key, entry)`, `search(word, lang, clips, { youtube, round })` (como
 * findAdditionalClipsForWord) e `isExcluded()` → función que dice si un clip está prohibido.
 */
export function createClipImprover({ readEntry, saveEntry, search, getIsExcluded, now = Date.now }) {
  const pending = new Set();
  let queue = Promise.resolve();

  async function improve({ key, word, lang, allowYouTube }) {
    const entry = await readEntry(key);
    const isExcluded = await getIsExcluded();
    const clips = (Array.isArray(entry?.body) ? entry.body : []).filter((clip) => !isExcluded(clip));
    if (!shouldImproveEntry(entry, { visible: clips.length, now: now() })) return;

    let denied = false;
    const { kept, added, incomplete } = await search(word, lang, clips, {
      round: entry.attempts || 0,
      youtube: () => {
        denied = !allowYouTube();
        return !denied;
      }
    });
    const merged = [...kept, ...added];
    if (!merged.length) return;
    const next = denied && merged.length < CLIPS_PER_WORD
      // No se llegó a buscar en YouTube: no cuenta como intento.
      ? createPartialEntry(merged, { now: now(), attempts: entry.attempts, tries: entry.tries })
      : createSearchEntry(merged, { incomplete, previous: entry, now: now() });
    await saveEntry(key, next);
    console.log(`[Mejora] "${word}" (${lang}): ${clips.length} → ${merged.length} clips${denied ? ' (sin cupo de YouTube)' : incomplete ? ' (búsqueda incompleta)' : ''}.`);
  }

  /** `items`: [{ key, word, lang, entry, visible }]. No espera: devuelve las palabras encoladas. */
  function enqueue(items, { allowYouTube, run = (task) => task() }) {
    const chosen = items
      .filter(({ key, entry, visible }) => !pending.has(key) && shouldImproveEntry(entry, { visible, now: now() }))
      .sort((left, right) => left.visible - right.visible)
      .slice(0, Math.max(0, Math.min(MAX_IMPROVED_PER_REQUEST, MAX_PENDING - pending.size)));
    chosen.forEach(({ key, word, lang }) => {
      pending.add(key);
      queue = queue
        .then(() => run(() => improve({ key, word, lang, allowYouTube })))
        .catch((error) => console.warn(`[Mejora] No se pudo mejorar "${word}": ${error.message}`))
        .finally(() => pending.delete(key));
    });
    return chosen.map(({ word }) => word);
  }

  return { enqueue, idle: () => queue };
}
