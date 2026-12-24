// Mejora en segundo plano las palabras con pocos videos, conservando los que ya tienen.
//
// Al eliminar un video, y cada vez que la app pide palabras guardadas o avisa de que sigue en uso
// (/api/clips/refill), se eligen las que menos videos tienen y a las que ya
// les toca otro intento (ver shouldImproveEntry), y se buscan más de una en una. Cada ronda prueba
// consultas distintas; si no aparece nada nuevo, los intentos se van espaciando.
//
// Las que no se pueden completar quedan en un registro (pendingWords.js) y van primero la próxima vez.
import {
  createNotFoundEntry,
  createPartialEntry,
  createPartialNotFoundEntry,
  createSearchEntry,
  shouldImproveEntry
} from '../cache/searchCache.js';
import { CLIPS_PER_WORD } from './clipTopUp.js';

export const MAX_IMPROVED_PER_REQUEST = 3;
const MAX_PENDING = 20;
// Tras un error (p. ej. Qdrant caído) no se insiste con la misma palabra durante este tiempo.
const ERROR_RETRY_MS = 15 * 60 * 1000;
// Palabra registrada como pendiente de la que no hay nada guardado: se busca desde cero.
const EMPTY_ENTRY = { status: 404, body: {}, partial: true, partialSince: 0 };

/**
 * `readEntry(key)`, `saveEntry(key, entry)`, `search(word, lang, clips, { youtube, round })` (como
 * findAdditionalClipsForWord), `getIsExcluded()` → función que dice si un clip está prohibido,
 * `hasQuota()` → si queda cuota de YouTube, y `pendingWords` ({ list, add, remove }).
 */
export function createClipImprover({ readEntry, saveEntry, search, getIsExcluded, pendingWords, hasQuota = () => true, now = Date.now }) {
  const pending = new Set();
  const failedAt = new Map();
  let queue = Promise.resolve();

  const countVisible = (entry, isExcluded) => (
    Array.isArray(entry?.body) ? entry.body.filter((clip) => !isExcluded(clip)).length : 0
  );

  async function improve({ key, word, lang, allowYouTube }) {
    const stored = await readEntry(key);
    const entry = stored || EMPTY_ENTRY;
    const isExcluded = await getIsExcluded();
    const clips = (Array.isArray(entry.body) ? entry.body : []).filter((clip) => !isExcluded(clip));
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
    // Sin cupo (de entrada, o se acabó a mitad): no cuenta como intento.
    const withoutQuota = denied || (incomplete && !hasQuota());
    const unfinished = (withoutQuota || incomplete) && merged.length < CLIPS_PER_WORD;
    const tries = withoutQuota ? entry.tries : (entry.tries || 0) + 1;

    let next;
    if (!merged.length) {
      // Se eliminaron todos y no hay otros: «sin videos» unos días.
      const message = `No quedan videos disponibles para "${word}".`;
      next = unfinished
        ? createPartialNotFoundEntry(message, { now: now(), attempts: entry.attempts, tries })
        : createNotFoundEntry(message, { now: now() });
    } else {
      next = unfinished
        ? createPartialEntry(merged, { now: now(), attempts: entry.attempts, tries })
        : createSearchEntry(merged, { previous: entry, now: now() });
    }
    // Sin nada guardado antes ni ahora, no se anota «sin videos»: impediría que el usuario la buscara.
    if (stored || merged.length || !unfinished) await saveEntry(key, next);
    else failedAt.set(key, now());
    if (unfinished) await pendingWords?.add({ key, word, lang, reason: withoutQuota ? 'quota' : 'incomplete' });
    else await pendingWords?.remove(key);
    console.log(`[Mejora] "${word}" (${lang}): ${clips.length} → ${merged.length} clips${withoutQuota ? ' (sin cupo de YouTube)' : incomplete ? ' (búsqueda incompleta)' : ''}.`);
  }

  /**
   * `items`: [{ key, word, lang, entry, visible, registered? }]. No espera: devuelve las palabras
   * encoladas. Primero las registradas como pendientes y después las que menos videos tienen.
   */
  function enqueue(items, { allowYouTube, run = (task) => task() }) {
    const quota = hasQuota();
    const chosen = [...new Map(items.map((item) => [item.key, item])).values()]
      .filter(({ key, entry, visible }) => (
        !pending.has(key)
        && now() - (failedAt.get(key) ?? -Infinity) >= ERROR_RETRY_MS
        && shouldImproveEntry(entry, { visible, now: now() })
        // A una incompleta solo le falta YouTube: sin cuota, espera a que se renueve.
        && (quota || !entry.partial)
      ))
      .sort((left, right) => Number(Boolean(right.registered)) - Number(Boolean(left.registered)) || left.visible - right.visible)
      .slice(0, Math.max(0, Math.min(MAX_IMPROVED_PER_REQUEST, MAX_PENDING - pending.size)));
    chosen.forEach(({ key, word, lang }) => {
      pending.add(key);
      queue = queue
        .then(() => run(() => improve({ key, word, lang, allowYouTube })))
        .catch(async (error) => {
          console.warn(`[Mejora] No se pudo mejorar "${word}": ${error.message}`);
          failedAt.set(key, now());
          await pendingWords?.add({ key, word, lang, reason: 'error' });
        })
        .finally(() => pending.delete(key));
    });
    return chosen.map(({ word }) => word);
  }

  /** Palabras registradas, listas para `enqueue`. Las que ya se completaron salen del registro. */
  async function listRegistered(readEntries) {
    const registered = await pendingWords?.list() || [];
    if (!registered.length) return [];
    const [entries, isExcluded] = await Promise.all([readEntries(registered.map(({ key }) => key)), getIsExcluded()]);
    const items = [];
    for (const { key, word, lang } of registered) {
      const entry = entries.get(key) || EMPTY_ENTRY;
      const visible = countVisible(entry, isExcluded);
      if (entry.partial || shouldImproveEntry(entry, { visible, now: now() })) {
        items.push({ key, word, lang, entry, visible, registered: true });
      } else {
        pendingWords.remove(key);
      }
    }
    return items;
  }

  return { enqueue, listRegistered, idle: () => queue };
}
