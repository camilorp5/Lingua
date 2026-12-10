// Completa hasta CLIPS_PER_WORD (15) clips por palabra SIN borrar la caché de búsquedas: conserva los clips ya
// guardados (en su orden) y añade solo los que faltan, buscándolos en este orden:
//   1. Videos cacheados de los canales preferidos (server/config/preferredChannels.js).
//   2. Transcripciones ya guardadas en Qdrant.
//   3. Búsqueda normal en YouTube (gasta cuota de la YouTube Data API; se omite con --no-youtube).
// Nunca añade videos prohibidos ni de canales vetados, ni clips que repitan o solapen uno existente.
//
// Ejecútalo desde tu red local (como warm-cache), con las variables de producción en .env.
//
// Uso:
//   npm run top-up-clips -- --lang pt saudade chapéu      # solo esas palabras
//   npm run top-up-clips -- --all                         # todas las palabras guardadas
//   npm run top-up-clips -- --all --lang pt               # todas las de un idioma
//   npm run top-up-clips -- --all --no-youtube            # solo canales y Qdrant (sin cuota)
//   npm run top-up-clips -- --all --dry-run               # muestra cuántos clips faltan
//
// Actualiza la caché local (server/cache/clip-cache.json o CLIP_CACHE_FILE) y la de los
// servidores en CLIPLEX_ADMIN_URLS (con ADMIN_TOKEN). Si varios tienen clips distintos,
// cada uno conserva los suyos y recibe los nuevos hasta llegar a CLIPS_PER_WORD.
import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { findAdditionalClipsForWord, listCachedWords } from '../services/youtubeService.js';
import { getBannedVideoIds } from '../services/bannedVideos.js';
import { getBlockedChannels, isChannelBlocked } from '../services/blockedChannels.js';
import { resolveAppLanguage } from '../services/languagePolicy.js';
import { mergeClips, CLIPS_PER_WORD } from '../services/clipTopUp.js';
import {
  getCachedSearchClips,
  listSearchCacheWords,
  normalizeSearchWord,
  topUpCachedSearch
} from '../cache/searchCache.js';
import { adminRequest, getAdminServers } from './lib/remoteCache.js';

const USAGE = 'Uso: npm run top-up-clips -- (--lang <código> <palabra...> | --all [--lang <código>]) [--no-youtube] [--dry-run]';
const LOCAL = 'caché local';

export function parseArgs(argv) {
  const options = { lang: null, all: false, youtube: true, dryRun: false, words: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--lang') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error('Falta el valor de --lang');
      options.lang = value;
      index += 1;
    } else if (arg === '--all') options.all = true;
    else if (arg === '--no-youtube') options.youtube = false;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--help' || arg === '-h') throw new Error('');
    else if (arg.startsWith('--')) throw new Error(`Opción desconocida: ${arg}`);
    else options.words.push(arg);
  }
  if (options.all && options.words.length) throw new Error('Usa --all o una lista de palabras, no ambos.');
  if (!options.all && !options.words.length) throw new Error('Indica las palabras o usa --all.');
  if (options.words.length && !options.lang) throw new Error('Para indicar palabras usa también --lang <código>.');
  return options;
}

async function getWords(options, lang) {
  if (!options.all) return options.words.map((word) => ({ word: normalizeSearchWord(word), lang }));
  const words = new Map();
  for (const entry of [...await listSearchCacheWords(), ...await listCachedWords()]) {
    if (!lang || entry.lang === lang) words.set(`${entry.lang}:${entry.word}`, entry);
  }
  return [...words.values()].sort((a, b) => a.lang.localeCompare(b.lang) || a.word.localeCompare(b.word));
}

// Clips guardados de la palabra en la caché local y en cada servidor que responda.
async function loadTargets(word, lang, servers) {
  const targets = [{ name: LOCAL, clips: await getCachedSearchClips(lang, word) }];
  for (const url of servers) {
    try {
      const data = await adminRequest(url, '/api/admin/search-clips', { word, targetLang: lang });
      targets.push({ name: url, clips: Array.isArray(data?.clips) ? data.clips : [] });
    } catch (error) {
      console.warn(`  ! ${url}: no se pudo leer la caché (${error.message}); se omite.`);
    }
  }
  return targets;
}

async function saveTargets(targets, word, lang, added, isExcluded) {
  const totals = [];
  for (const target of targets) {
    try {
      if (target.name === LOCAL) {
        const result = await topUpCachedSearch(lang, word, added, { isExcluded });
        totals.push(`${target.name} ${result.clips.length}`);
      } else {
        const data = await adminRequest(target.name, '/api/admin/top-up-word', { word, targetLang: lang, clips: added });
        totals.push(`${target.name} ${data.total}`);
      }
    } catch (error) {
      totals.push(`${target.name} sin actualizar (${error.message})`);
    }
  }
  return totals;
}

function describeSources({ channels, qdrant, youtube }) {
  return [
    channels && `${channels} de canales preferidos`,
    qdrant && `${qdrant} de Qdrant`,
    youtube && `${youtube} de YouTube`
  ].filter(Boolean).join(', ') || 'ninguno nuevo';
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
  if (options.dryRun) console.log('Simulación (--dry-run): no se busca ni se cambia nada.\n');
  if (!options.youtube) console.log('Sin búsqueda en YouTube (--no-youtube): solo canales preferidos y Qdrant.\n');

  const [banned, blockedChannels] = await Promise.all([getBannedVideoIds({ fresh: true }), getBlockedChannels()]);
  const isExcluded = (clip) => banned.has(clip.videoId) || isChannelBlocked(clip, blockedChannels);
  const servers = getAdminServers();
  const words = await getWords(options, lang);
  if (!words.length) {
    console.log('No hay palabras que completar.');
    return 0;
  }
  console.log(`Palabras (${words.length}); destinos: ${[LOCAL, ...servers].join(', ')}.\n`);

  let failures = 0;
  let completed = 0;
  for (const { word, lang: wordLang } of words) {
    try {
      const targets = await loadTargets(word, wordLang, servers);
      targets.forEach((target) => { target.valid = target.clips.filter((clip) => !isExcluded(clip)); });
      const needed = CLIPS_PER_WORD - Math.min(...targets.map((target) => target.valid.length));
      const counts = targets.map((target) => `${target.name} ${target.valid.length}`).join(', ');
      if (needed <= 0) {
        console.log(`= "${word}" (${wordLang}): ya tiene ${CLIPS_PER_WORD} clips.`);
        continue;
      }
      if (options.dryRun) {
        console.log(`· "${word}" (${wordLang}): faltan hasta ${needed} clips (${counts}).`);
        continue;
      }

      // Unión de lo guardado en todos los destinos: lo nuevo no repite ninguno de ellos.
      const existing = mergeClips([], targets.flatMap((target) => target.valid), { limit: Infinity }).clips;
      const result = await findAdditionalClipsForWord(word, wordLang, existing, {
        limit: existing.length + needed,
        youtube: options.youtube
      });
      result.errors.forEach((message) => console.warn(`  ! "${word}": ${message}`));
      if (!result.added.length) {
        console.log(`– "${word}" (${wordLang}): no se encontraron clips nuevos (${counts}).`);
        continue;
      }
      const totals = await saveTargets(targets, word, wordLang, result.added, isExcluded);
      completed += 1;
      console.log(`✓ "${word}" (${wordLang}): +${result.added.length} (${describeSources(result.sources)}) → ${totals.join(', ')}.`);
    } catch (error) {
      failures += 1;
      console.error(`✗ "${word}" (${wordLang}): ${error.message}`);
    }
  }
  if (!options.dryRun) console.log(`\nListo: ${completed} palabras completadas, ${failures} con error.`);
  return failures ? 1 : 0;
}

// Solo se ejecuta como comando (las pruebas importan parseArgs).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (error) => {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  });
}
