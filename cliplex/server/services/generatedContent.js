// Contenido que se genera UNA vez por palabra e idioma y se comparte entre todos los usuarios:
//   1. caché en disco (rápida; Render la borra en cada deploy),
//   2. Qdrant (permanente, ver payloadStore.js),
//   3. `generate`, solo si no estaba en ninguna; el resultado se guarda en ambas.
// Varias peticiones simultáneas por la misma palabra comparten una sola generación.
import { getCachedValue, setCachedValue } from '../cache/cacheStore.js';

const DISK_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const DISK_MAX_ENTRIES = 20000;

export function normalizeContentWord(word) {
  return typeof word === 'string' ? word.normalize('NFC').trim().replace(/\s+/g, ' ') : '';
}

/**
 * `generate({ word, lang })` devuelve el contenido (o null si no sirve: no se guarda).
 * `store` puede ser null (sin Qdrant). Devuelve `get(word, lang, { canGenerate })`.
 */
export function createGeneratedContent({ namespace, version = 'v1', store, generate }) {
  const pending = new Map();

  async function readPermanent(key) {
    if (!store) return null;
    try {
      return await store.read(key);
    } catch (error) {
      console.warn(`[${namespace}] No se pudo leer de Qdrant:`, error?.message || error);
      return null;
    }
  }

  async function load(word, lang, key, canGenerate) {
    const stored = await readPermanent(key);
    if (stored) {
      await setCachedValue(namespace, key, stored, { ttlMs: DISK_TTL_MS, maxEntries: DISK_MAX_ENTRIES });
      return stored;
    }
    if (!canGenerate) throw Object.assign(new Error('Generación no disponible.'), { status: 503 });
    const value = await generate({ word, lang });
    if (!value) throw Object.assign(new Error('No se pudo generar el contenido.'), { status: 502 });
    await setCachedValue(namespace, key, value, { ttlMs: DISK_TTL_MS, maxEntries: DISK_MAX_ENTRIES });
    if (store) {
      try {
        await store.write(key, value);
      } catch (error) {
        console.warn(`[${namespace}] No se pudo guardar en Qdrant:`, error?.message || error);
      }
    }
    return value;
  }

  return async function get(rawWord, lang, { canGenerate = true } = {}) {
    const word = normalizeContentWord(rawWord);
    const key = `${version}:${lang}:${word.toLocaleLowerCase()}`;
    const cached = await getCachedValue(namespace, key);
    if (cached) return cached;
    if (!pending.has(key)) {
      pending.set(key, load(word, lang, key, canGenerate).finally(() => pending.delete(key)));
    }
    return pending.get(key);
  };
}
