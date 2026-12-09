// Audios de pronunciación grabados localmente, organizados por idioma:
//   server/audio/pronunciations/<idioma>/<palabra>.<ext>
// Ejemplo: server/audio/pronunciations/pt/saudade.mp3
//
// Las rutas nunca se construyen con el texto del usuario: se busca la palabra en un índice
// del contenido real de la carpeta, así que no hay forma de salir de ella.
import { readdir, stat } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePronunciationKey } from '../../shared/pronunciationKey.js';

export { normalizePronunciationKey };

export const PRONUNCIATION_LANGUAGES = ['en', 'es', 'pt', 'it', 'de', 'fr', 'ko'];
export const AUDIO_CONTENT_TYPES = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
  '.webm': 'audio/webm'
};
// Si hay varios archivos para la misma palabra (saudade.mp3 y saudade.wav), gana el primero.
const EXTENSION_PRIORITY = Object.keys(AUDIO_CONTENT_TYPES);
const MAX_WORD_LENGTH = 100;
// Además del cambio de fecha de la carpeta, el índice se refresca cada cierto tiempo
// (algunos sistemas de archivos tienen fechas con precisión de segundos).
const INDEX_MAX_AGE_MS = 30_000;

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../audio/pronunciations');

export function getPronunciationsRoot() {
  return process.env.PRONUNCIATIONS_DIR ? resolve(process.env.PRONUNCIATIONS_DIR) : DEFAULT_ROOT;
}

// Índice por idioma: { mtimeMs, builtAt, files: Map<clave normalizada, ruta absoluta> }.
// Se reconstruye cuando cambia la fecha de modificación de la carpeta (al añadir/borrar audios).
const indexCache = new Map();

async function buildIndex(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = new Map();
  const ranked = entries
    .filter((entry) => entry.isFile() && AUDIO_CONTENT_TYPES[extname(entry.name).toLowerCase()])
    .sort((a, b) => (
      EXTENSION_PRIORITY.indexOf(extname(a.name).toLowerCase())
      - EXTENSION_PRIORITY.indexOf(extname(b.name).toLowerCase())
    ));
  for (const entry of ranked) {
    const key = normalizePronunciationKey(entry.name.slice(0, -extname(entry.name).length));
    if (key && !files.has(key)) files.set(key, join(directory, entry.name));
  }
  return files;
}

async function getLanguageIndex(lang) {
  const directory = join(getPronunciationsRoot(), lang);
  let mtimeMs;
  try {
    mtimeMs = (await stat(directory)).mtimeMs;
  } catch {
    return new Map();
  }
  const cached = indexCache.get(directory);
  if (cached && cached.mtimeMs === mtimeMs && Date.now() - cached.builtAt < INDEX_MAX_AGE_MS) return cached.files;
  const files = await buildIndex(directory);
  indexCache.set(directory, { mtimeMs, builtAt: Date.now(), files });
  return files;
}

/** Ruta absoluta del audio de `word` en `lang`, o null si no existe. */
export async function findPronunciationFile(lang, word) {
  if (!PRONUNCIATION_LANGUAGES.includes(lang)) return null;
  if (typeof word !== 'string' || word.length > MAX_WORD_LENGTH) return null;
  const key = normalizePronunciationKey(word);
  if (!key) return null;
  return (await getLanguageIndex(lang)).get(key) || null;
}

/** Palabras con audio disponible en `lang` (claves normalizadas). */
export async function listPronunciationWords(lang) {
  if (!PRONUNCIATION_LANGUAGES.includes(lang)) return [];
  return [...(await getLanguageIndex(lang)).keys()].sort();
}
