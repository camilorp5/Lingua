// Registro de palabras que no se pudieron completar (cuota de YouTube agotada, un fallo, un reinicio
// a mitad de la búsqueda...). Es común a todos los usuarios y está en Qdrant, así que sobrevive a
// los reinicios: la próxima vez que alguien entre a la app se intentan otra vez, aunque sean
// palabras o idiomas que esa persona no estudia.
import { createPayloadStore } from './payloadStore.js';

export const MAX_PENDING_WORDS = 500;
const DOCUMENT_KEY = 'all';
const CACHE_MS = 60 * 1000;

/** `store`: { read(key), write(key, value) }. Los cambios que no se pudieron guardar se reintentan. */
export function createPendingWords({ store = createPayloadStore('pending-words'), now = Date.now } = {}) {
  let saved = new Map(); // clave → { key, word, lang, reason, since }
  let readAt = -Infinity;
  let changes = []; // aún sin guardar: { key, item } (item null = quitar)
  let queue = Promise.resolve();

  function applyChanges(base, list) {
    const words = new Map(base);
    for (const { key, item } of list) {
      if (item) words.set(key, { ...item, since: words.get(key)?.since ?? item.since });
      else words.delete(key);
    }
    // Si se llena, salen las más antiguas.
    return new Map([...words].slice(-MAX_PENDING_WORDS));
  }

  async function read({ fresh = false } = {}) {
    if (!fresh && now() - readAt < CACHE_MS) return;
    const document = await store.read(DOCUMENT_KEY);
    saved = new Map((Array.isArray(document?.words) ? document.words : [])
      .filter((item) => item?.key && item.word && item.lang)
      .map((item) => [item.key, item]));
    readAt = now();
  }

  // De una en una: leer, cambiar y guardar.
  function run(task) {
    queue = queue.then(task).catch((error) => {
      console.warn(`[Pendientes] No se pudo usar el registro de palabras sin completar: ${error.message}`);
    });
    return queue;
  }

  async function flush() {
    if (!changes.length) return;
    await read();
    // Quitar una palabra que no está (lo normal tras cada búsqueda) no necesita escribir.
    changes = changes.filter(({ key, item }) => item || saved.has(key));
    if (!changes.length) return;
    await read({ fresh: true });
    const batch = changes;
    const next = applyChanges(saved, batch);
    await store.write(DOCUMENT_KEY, { words: [...next.values()] });
    saved = next;
    changes = changes.filter((change) => !batch.includes(change));
  }

  function change(key, item) {
    changes = [...changes.filter((other) => other.key !== key), { key, item }];
    return run(flush);
  }

  return {
    /** Palabras pendientes, de la más antigua a la más reciente. */
    async list() {
      await run(flush);
      await run(read);
      return [...applyChanges(saved, changes).values()];
    },
    add({ key, word, lang, reason }) {
      return change(key, { key, word, lang, reason, since: new Date(now()).toISOString() });
    },
    remove(key) {
      return change(key, null);
    }
  };
}
