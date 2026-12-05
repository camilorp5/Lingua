// Guarda en Qdrant videos al azar de los canales preferidos (server/config/preferredChannels.js):
// por cada canal, VIDEOS_PER_CHANNEL videos de más de MIN_DURATION_SEC con subtítulos en su idioma.
// Al buscar una palabra, la app prioriza estos videos.
//
// Ejecútalo desde tu red local (como warm-cache), con las variables de Qdrant y YouTube en .env:
//   npm run cache-channels -- --dry-run      # muestra qué videos elegiría, sin descargar ni guardar
//   npm run cache-channels                   # completa los canales que tengan menos de 10 videos
//   npm run cache-channels -- --lang pt      # solo un idioma
//   npm run cache-channels -- --refresh      # nueva selección al azar (reemplaza la anterior)
//   npm run cache-channels -- --prune        # borra videos de canales que ya no están en la lista
//
// Cuota de la YouTube Data API: unas 2 unidades por cada 50 videos revisados del canal (≈12 por canal).
import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { MIN_DURATION_SEC, PREFERRED_CHANNELS, VIDEOS_PER_CHANNEL } from '../config/preferredChannels.js';
import {
  deleteLibraryVideos,
  getLibraryPoints,
  listChannelVideos,
  normalizeHandle,
  resolveChannel,
  saveLibraryVideo,
  shuffle
} from '../services/channelLibrary.js';
import { fetchVideoTranscript, isVideoLanguageAllowed } from '../services/youtubeService.js';
import { getBannedVideoIds } from '../services/bannedVideos.js';
import { getBlockedChannels, isChannelBlocked } from '../services/blockedChannels.js';
import { resolveAppLanguage } from '../services/languagePolicy.js';
import { purgeSearchCacheForLanguage } from '../cache/searchCache.js';
import { purgeRemoteServers } from './lib/remoteCache.js';

const USAGE = 'Uso: npm run cache-channels -- [--lang <código>] [--refresh] [--prune] [--dry-run]';

function parseArgs(argv) {
  const options = { lang: null, refresh: false, prune: false, dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--lang') {
      options.lang = argv[index + 1];
      index += 1;
    } else if (arg === '--refresh' || arg === '--force') options.refresh = true;
    else if (arg === '--prune') options.prune = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else throw new Error(arg === '--help' || arg === '-h' ? '' : `Opción desconocida: ${arg}`);
  }
  return options;
}

/** Canales configurados por idioma, normalizados y sin duplicados: { pt: ['@portadosfundos'] }. */
export function getConfiguredChannels(config = PREFERRED_CHANNELS) {
  const result = {};
  for (const [rawLang, handles] of Object.entries(config)) {
    const lang = resolveAppLanguage(rawLang);
    if (!lang) throw new Error(`Idioma no soportado en preferredChannels.js: ${rawLang}`);
    const normalized = [...new Set((Array.isArray(handles) ? handles : []).map(normalizeHandle).filter(Boolean))];
    result[lang] = [...new Set([...(result[lang] || []), ...normalized])];
  }
  return result;
}

/** Videos aptos: duración mínima, idioma permitido, no prohibidos ni ya guardados. */
export function selectCandidates(videos, { lang, bannedIds, excludeIds = new Set(), minDurationSec = MIN_DURATION_SEC }) {
  return videos.filter((video) => video.durationSec > minDurationSec
    && !bannedIds.has(video.videoId)
    && !excludeIds.has(video.videoId)
    && isVideoLanguageAllowed(video.languages, lang));
}

function logRejectedLongVideos(uploads, { lang, bannedIds, excludeIds, minDurationSec }) {
  const longVideos = uploads.filter((video) => video.durationSec > minDurationSec);
  if (!longVideos.length) return;

  const rejected = longVideos.filter((video) => (
    bannedIds.has(video.videoId)
    || excludeIds.has(video.videoId)
    || !isVideoLanguageAllowed(video.languages, lang)
  ));

  if (!rejected.length) return;

  console.log('    [debug] Videos > duración mínima descartados por otros filtros:');
  rejected.forEach((video) => {
    console.log(JSON.stringify({
      videoId: video.videoId,
      title: video.title,
      durationSec: video.durationSec,
      languages: video.languages,
      languageAllowed: isVideoLanguageAllowed(video.languages, lang),
      banned: bannedIds.has(video.videoId),
      excluded: excludeIds.has(video.videoId)
    }));
  });
}

async function skipBlockedChannel(handle, existing, dryRun) {
  if (existing.length && !dryRun) await deleteLibraryVideos(existing.map((video) => video.videoId));
  console.log(`  ✗ ${handle}: está vetado en blockedChannels.js; se omite${existing.length ? ` y ${dryRun ? 'se borrarían' : 'se borraron'} sus ${existing.length} videos guardados` : ''}.`);
  return 0;
}

async function cacheChannel(handle, lang, { refresh, dryRun, bannedIds, blockedChannels }) {
  const existing = await getLibraryPoints({ lang, handle });
  // Un canal vetado (blockedChannels.js) gana a la lista de preferidos.
  if (isChannelBlocked({ channelTitle: existing[0]?.channelTitle }, blockedChannels) || blockedChannels.titles.has(handle)) {
    return skipBlockedChannel(handle, existing, dryRun);
  }
  const keep = refresh ? [] : existing.filter((video) => !bannedIds.has(video.videoId));
  const needed = VIDEOS_PER_CHANNEL - keep.length;
  if (needed <= 0) {
    console.log(`  ✓ ${handle}: ya tiene ${keep.length} videos guardados (usa --refresh para elegir otros).`);
    return 0;
  }

  const channel = await resolveChannel(handle);
  if (isChannelBlocked({ channelId: channel.channelId, channelTitle: channel.title }, blockedChannels)) {
    return skipBlockedChannel(handle, existing, dryRun);
  }
  const uploads = await listChannelVideos(channel.uploadsPlaylistId);
  const excludeIds = new Set(keep.map((video) => video.videoId));
  const candidates = shuffle(selectCandidates(uploads, {
    lang,
    bannedIds,
    excludeIds
  }));
  console.log(`  · ${handle} (${channel.title}): ${uploads.length} videos revisados, ${candidates.length} de más de ${MIN_DURATION_SEC / 60} min aptos; faltan ${needed}.`);

  if (candidates.length === 0) {
    logRejectedLongVideos(uploads, {
      lang,
      bannedIds,
      excludeIds,
      minDurationSec: MIN_DURATION_SEC
    });
  }

  if (dryRun) {
    candidates.slice(0, needed).forEach((video) => {
      console.log(`    - ${video.videoId} (${Math.round(video.durationSec / 60)} min) ${video.title}`);
    });
    console.log('    (sin --dry-run se descargan sus subtítulos; los que no tengan se reemplazan por otros)');
    return 0;
  }

  const saved = [];
  for (const video of candidates) {
    if (saved.length >= needed) break;
    try {
      const { transcript, language: transcriptLanguage } = await fetchVideoTranscript(video.videoId, lang);
      if (!transcript?.length) throw new Error('sin subtítulos');
      await saveLibraryVideo({
        videoId: video.videoId,
        title: video.title,
        channelTitle: video.channelTitle || channel.title,
        channelHandle: handle,
        channelId: channel.channelId,
        language: lang,
        transcriptLanguage,
        durationSec: video.durationSec,
        transcript,
        cachedAt: new Date().toISOString()
      });
      saved.push(video.videoId);
      console.log(`    + ${video.videoId} (${Math.round(video.durationSec / 60)} min, ${transcript.length} líneas) ${video.title}`);
    } catch (error) {
      console.log(`    - ${video.videoId}: descartado (${error.message.split('\n')[0].slice(0, 120)})`);
      // Si YouTube limitó las descargas (429), no tiene sentido seguir con este canal ahora.
      if (error.status === 429) break;
    }
  }

  if (refresh && saved.length) {
    // La selección anterior se borra solo después de guardar la nueva.
    const replaced = existing.map((video) => video.videoId).filter((videoId) => !saved.includes(videoId));
    await deleteLibraryVideos(replaced);
    if (replaced.length) console.log(`    · ${replaced.length} videos de la selección anterior reemplazados.`);
  }
  // Videos que fueron prohibidos después de guardarse.
  const bannedStored = existing.filter((video) => bannedIds.has(video.videoId)).map((video) => video.videoId);
  if (bannedStored.length) await deleteLibraryVideos(bannedStored);

  const total = keep.length + saved.length;
  console.log(`  ${total >= VIDEOS_PER_CHANNEL ? '✓' : '!'} ${handle}: ${total} de ${VIDEOS_PER_CHANNEL} videos guardados.`);
  return saved.length;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message ? `${error.message}\n` : ''}${USAGE}`);
    return 1;
  }
  const onlyLang = options.lang ? resolveAppLanguage(options.lang) : null;
  if (options.lang && !onlyLang) {
    console.error(`Idioma no soportado: ${options.lang}.`);
    return 1;
  }

  const channelsByLang = getConfiguredChannels();
  const bannedIds = await getBannedVideoIds({ fresh: true });
  const blockedChannels = await getBlockedChannels();
  if (options.dryRun) console.log('Simulación (--dry-run): no se descarga ni se guarda nada.\n');

  let failures = 0;
  for (const [lang, handles] of Object.entries(channelsByLang)) {
    if (onlyLang && lang !== onlyLang) continue;

    if (options.prune) {
      const stale = (await getLibraryPoints({ lang })).filter((video) => !handles.includes(video.channelHandle));
      if (stale.length) {
        if (!options.dryRun) await deleteLibraryVideos(stale.map((video) => video.videoId));
        console.log(`[${lang}] ${stale.length} videos de canales que ya no están en la lista ${options.dryRun ? 'se borrarían' : 'borrados'}.`);
      }
    }
    if (!handles.length) continue;

    console.log(`[${lang}] ${handles.length} canal(es): ${handles.join(', ')}`);
    let savedForLang = 0;
    for (const handle of handles) {
      try {
        savedForLang += await cacheChannel(handle, lang, { ...options, bannedIds, blockedChannels });
      } catch (error) {
        failures += 1;
        console.error(`  ✗ ${handle}: ${error.message}`);
      }
    }

    // Las búsquedas guardadas de este idioma se recalculan para priorizar los videos nuevos.
    if (savedForLang && !options.dryRun) {
      const deleted = await purgeSearchCacheForLanguage(lang);
      console.log(`  · Caché de búsquedas (${lang}) limpiada: ${deleted} entradas.`);
      await purgeRemoteServers('*', lang);
    }
  }
  return failures ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (error) => {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  });
}