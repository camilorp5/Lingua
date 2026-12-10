// Actualiza los videos de las palabras actuales sin volver a traer nunca los videos prohibidos
// (los que eliminaste en la app). Se ejecuta desde tu red local, con las variables de producción
// de Qdrant en .env, igual que warm-cache.
//
// Uso:
//   npm run refresh-videos -- --dry-run                    # solo muestra qué haría
//   npm run refresh-videos                                 # todas las palabras con clips en Qdrant
//   npm run refresh-videos -- --lang pt                    # solo portugués
//   npm run refresh-videos -- --lang pt saudade chapéu     # solo esas palabras
//   npm run refresh-videos -- --import eliminados.json     # suma los eliminados exportados del navegador
//   npm run refresh-videos -- --ban dQw4w9WgXcQ,abcdefghijk  # prohíbe videos a mano
//
// Pasos:
//   1. Añade a la lista global de prohibidos (en Qdrant) lo indicado con --import / --ban.
//   2. Borra de la caché de transcripciones de Qdrant todos los videos prohibidos.
//   3. Para cada palabra: limpia la caché de búsquedas (local y CLIPLEX_ADMIN_URLS) y vuelve a
//      buscar. Los prohibidos se excluyen de Qdrant y de YouTube, y los huecos se rellenan con
//      videos nuevos de YouTube (gasta cuota de la YouTube Data API).
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { findClipsForWord, listCachedWords } from '../services/youtubeService.js';
import { banVideos, deleteCachedTranscripts, getBannedVideoIds, isValidVideoId } from '../services/bannedVideos.js';
import { resolveAppLanguage } from '../services/languagePolicy.js';
import { normalizeSearchWord, purgeSearchCacheForWord } from '../cache/searchCache.js';
import { purgeRemoteServers } from './lib/remoteCache.js';
import { CLIPS_PER_WORD } from '../services/clipTopUp.js';

const USAGE = `Uso: npm run refresh-videos -- [--lang <código>] [--import <archivo.json>] [--ban <id,id...>] [--dry-run] [palabra...]`;

function parseArgs(argv) {
  const options = { lang: null, imports: [], ban: [], dryRun: false, words: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`Falta el valor de ${arg}`);
      index += 1;
      return value;
    };
    if (arg === '--lang') options.lang = next();
    else if (arg === '--import') options.imports.push(next());
    else if (arg === '--ban') options.ban.push(...next().split(',').map((id) => id.trim()).filter(Boolean));
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--help' || arg === '-h') throw new Error('');
    else if (arg.startsWith('--')) throw new Error(`Opción desconocida: ${arg}`);
    else options.words.push(arg);
  }
  return options;
}

/**
 * Lee un archivo exportado del navegador. Acepta:
 * - el valor de localStorage "clipLex_blocked_videos": { perfil: { "idioma:palabra": [ids] } }
 * - una lista de IDs o de objetos { videoId, word?, targetLang? }.
 */
export function parseBannedExport(data) {
  if (Array.isArray(data)) {
    return data.map((item) => (typeof item === 'string' ? { videoId: item } : item))
      .filter((item) => isValidVideoId(item?.videoId))
      .map(({ videoId, word, targetLang }) => ({ videoId, word, lang: resolveAppLanguage(targetLang ?? '') || undefined }));
  }
  if (!data || typeof data !== 'object') throw new Error('Formato no reconocido.');
  const entries = [];
  Object.values(data).forEach((profileBlocked) => {
    Object.entries(profileBlocked || {}).forEach(([wordKey, videoIds]) => {
      const separator = wordKey.indexOf(':');
      const lang = resolveAppLanguage(wordKey.slice(0, separator)) || undefined;
      const word = wordKey.slice(separator + 1);
      (Array.isArray(videoIds) ? videoIds : []).filter(isValidVideoId)
        .forEach((videoId) => entries.push({ videoId, word, lang }));
    });
  });
  return entries;
}

async function readImport(path) {
  const text = await readFile(path, 'utf8');
  let data = JSON.parse(text);
  // Si se copió como texto JSON entre comillas (copy(localStorage.getItem(...))), se decodifica otra vez.
  if (typeof data === 'string') data = JSON.parse(data);
  return parseBannedExport(data);
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message ? `${error.message}\n` : ''}${USAGE}`);
    return 1;
  }

  const lang = options.lang ? resolveAppLanguage(options.lang) : null;
  if (options.lang && !lang) {
    console.error(`Idioma no soportado: ${options.lang}. Para portugués usa pt o pt-BR.`);
    return 1;
  }
  if (options.words.length && !lang) {
    console.error('Para indicar palabras usa también --lang <código>.');
    return 1;
  }
  const invalidIds = options.ban.filter((id) => !isValidVideoId(id));
  if (invalidIds.length) {
    console.error(`IDs de video no válidos: ${invalidIds.join(', ')}`);
    return 1;
  }
  const { dryRun } = options;
  if (dryRun) console.log('Simulación (--dry-run): no se cambia nada.\n');

  // 1. Nuevos prohibidos.
  const toBan = options.ban.map((videoId) => ({ videoId, source: 'cli' }));
  for (const path of options.imports) {
    const entries = await readImport(path);
    console.log(`· ${path}: ${entries.length} videos eliminados encontrados.`);
    toBan.push(...entries.map((entry) => ({ ...entry, source: 'cli-import' })));
  }
  if (toBan.length) {
    const added = await banVideos(toBan, { dryRun });
    console.log(`· Prohibidos nuevos: ${added.length}${dryRun ? ' (se añadirían)' : ''}${added.length ? ` → ${added.join(', ')}` : ''}`);
  }

  // 2. Palabras a actualizar (antes de borrar transcripciones: una palabra cuyos únicos clips
  //    eran de videos prohibidos también debe rellenarse).
  const words = options.words.length
    ? options.words.map((word) => ({ word: normalizeSearchWord(word), lang }))
    : (await listCachedWords()).filter((entry) => !lang || entry.lang === lang);

  const banned = await getBannedVideoIds({ fresh: true });
  console.log(`· Lista global de prohibidos: ${banned.size} videos.`);
  if (!dryRun && banned.size) {
    await deleteCachedTranscripts([...banned]);
    console.log('· Sus transcripciones se borraron de la caché de Qdrant (si estaban).');
  }

  if (!words.length) {
    console.log('\nNo hay palabras que actualizar.');
    return 0;
  }
  console.log(`\nPalabras a actualizar (${words.length}): ${words.map(({ word, lang: wordLang }) => `${word} (${wordLang})`).join(', ')}`);
  if (dryRun) {
    console.log(`\nCada palabra con menos de ${CLIPS_PER_WORD} clips en Qdrant hará búsquedas en YouTube (cuota de la YouTube Data API).`);
    return 0;
  }

  // 3. Volver a buscar cada palabra sin los prohibidos.
  let failures = 0;
  for (const { word, lang: wordLang } of words) {
    try {
      const deletedSearches = await purgeSearchCacheForWord(wordLang, word);
      await purgeRemoteServers(word, wordLang);
      const clips = await findClipsForWord(word, wordLang);
      const leaked = clips.filter((clip) => banned.has(clip.videoId)).length;
      if (leaked) throw new Error(`${leaked} clips prohibidos en el resultado`);
      console.log(`✓ "${word}" (${wordLang}): ${clips.length} clips (caché local limpiada: ${deletedSearches}).`);
    } catch (error) {
      failures += 1;
      console.error(`✗ "${word}" (${wordLang}): ${error.message}`);
    }
  }
  console.log(`\nListo: ${words.length - failures} palabras actualizadas, ${failures} con error.`);
  return failures ? 1 : 0;
}

// Solo se ejecuta como comando (las pruebas importan parseBannedExport).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (error) => {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  });
}
