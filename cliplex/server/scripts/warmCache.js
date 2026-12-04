// Precarga Qdrant con clips buscados desde tu red local (IP residencial).
// Render sirve después esos clips desde Qdrant sin pedir transcripciones a YouTube.
//
// Uso:
//   npm run warm-cache -- --lang en wardrobe overwhelmed "look forward to"
//   npm run warm-cache -- --lang pt --refresh saudade      # borra y vuelve a precargar
//   npm run warm-cache -- --lang pt --refresh --dry-run saudade   # solo muestra qué borraría
//
// Portugués: --lang pt o --lang pt-BR (se guarda como 'pt'); pt-PT no está soportado.
//
// --refresh (o --force) borra, para cada palabra:
//   1. En Qdrant, los videos que generan clips o tienen intervalos para esa palabra
//      (transcripción completa + intervalos: así se descartan transcripciones malas).
//   2. La caché local de búsquedas (server/cache/clip-cache.json o CLIP_CACHE_FILE).
//   3. La caché de los servidores en CLIPLEX_ADMIN_URLS (separadas por comas), usando ADMIN_TOKEN.
// y después vuelve a buscar y descargar.
import 'dotenv/config';
import { findClipsForWord, purgeCachedWord } from '../services/youtubeService.js';
import { getWordVariants } from '../services/wordVariants.js';
import { resolveAppLanguage } from '../services/languagePolicy.js';
import { purgeSearchCacheForWord } from '../cache/searchCache.js';

const USAGE = 'Uso: npm run warm-cache -- --lang <código> [--refresh|--force] [--dry-run] <palabra> [palabra...]';

function parseArgs(argv) {
  const options = { lang: 'en', refresh: false, dryRun: false, words: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--lang') {
      options.lang = argv[index + 1];
      index += 1;
    } else if (arg === '--refresh' || arg === '--force') {
      options.refresh = true;
    } else if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg.startsWith('--')) {
      throw new Error(`Opción desconocida: ${arg}`);
    } else {
      options.words.push(arg);
    }
  }
  return options;
}

async function purgeRemoteServers(word, lang) {
  const urls = (process.env.CLIPLEX_ADMIN_URLS || '')
    .split(',')
    .map((url) => url.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (!urls.length) return;
  if (!process.env.ADMIN_TOKEN) {
    console.warn('  ! CLIPLEX_ADMIN_URLS está definido pero falta ADMIN_TOKEN; no se limpian servidores.');
    return;
  }

  for (const url of urls) {
    try {
      const response = await fetch(`${url}/api/admin/purge-word`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.ADMIN_TOKEN}`
        },
        body: JSON.stringify({ word, targetLang: lang }),
        signal: AbortSignal.timeout(30_000)
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
      console.log(`  · ${url}: ${data.deletedSearches} búsquedas borradas.`);
    } catch (error) {
      console.warn(`  ! ${url}: no se pudo limpiar la caché (${error.message}).`);
    }
  }
}

async function refreshWord(word, lang, dryRun) {
  const purged = await purgeCachedWord(word, lang, { dryRun });
  console.log(`  · Qdrant: ${purged.length} videos ${dryRun ? 'se borrarían' : 'borrados'}.`);
  for (const point of purged) {
    const shared = point.otherWords.length ? `; también usado por: ${point.otherWords.join(', ')}` : '';
    console.log(`    - ${point.videoId} [${point.transcriptLanguage}, ${point.reason}] ${point.title}${shared}`);
  }
  if (dryRun) return;

  const deletedSearches = await purgeSearchCacheForWord(lang, word);
  console.log(`  · Caché local: ${deletedSearches} búsquedas borradas.`);
  await purgeRemoteServers(word, lang);
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(`${error.message}\n${USAGE}`);
  process.exit(1);
}

if (!options.lang || !options.words.length) {
  console.error(USAGE);
  process.exit(1);
}
if (options.dryRun && !options.refresh) {
  console.error('--dry-run solo tiene sentido junto con --refresh.');
  process.exit(1);
}

const lang = resolveAppLanguage(options.lang);
if (!lang) {
  console.error(`Idioma no soportado: ${options.lang}. Para portugués usa pt o pt-BR.`);
  process.exit(1);
}

let failures = 0;
for (const word of options.words) {
  try {
    if (options.refresh) {
      console.log(`↻ "${word}" (${lang}): ${options.dryRun ? 'simulación de limpieza' : 'limpiando caché'}...`);
      await refreshWord(word, lang, options.dryRun);
      if (options.dryRun) continue;
    }
    const clips = await findClipsForWord(word, lang);
    const { variants, partOfSpeech } = await getWordVariants(word, lang);
    const variantClips = clips.filter((clip) => clip.matchType === 'variant').length;
    const variantInfo = variants.length
      ? ` (${partOfSpeech}; variantes: ${variants.join(', ')}; ${variantClips} clips por variante)`
      : '';
    console.log(`✓ "${word}" (${lang}): ${clips.length} clips disponibles en Qdrant${variantInfo}.`);
  } catch (error) {
    failures += 1;
    console.error(`✗ "${word}" (${lang}): ${error.message}`);
  }
}
process.exit(failures ? 1 : 0);
