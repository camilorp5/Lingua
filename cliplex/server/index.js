import 'dotenv/config';
import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import { createClipImprover } from './services/clipImprover.js';
import { createPendingWords } from './services/pendingWords.js';
import { hasBackgroundYouTubeQuota } from './security/youtubeQuota.js';
import {
  fetchVideoTranscript,
  findAdditionalClipsForWord,
  getTranscriptLines,
  listCachedWordCounts,
  rebuildClip,
  replaceStoredTranscript,
  searchClipsForWord
} from './services/youtubeService.js';
import { createSubtitleReviewer } from './services/subtitleReviewer.js';
import { banVideos, getBannedVideoIds } from './services/bannedVideos.js';
import {
  listSubtitleReports,
  postponeSubtitleReport,
  reportSubtitles,
  resolveSubtitleReports
} from './services/subtitleReports.js';
import { CLIPS_PER_WORD } from './services/clipTopUp.js';
import { getBlockedChannels, isChannelBlocked } from './services/blockedChannels.js';
import { logYouTubeNetworkConfig } from './services/youtubeNetwork.js';
import { resolveAppLanguage } from './services/languagePolicy.js';
import { FLASHCARD_LANGUAGES, getFlashcardContent, isValidFlashcardWord } from './services/flashcardContent.js';
import { STORY_LANGUAGES, getStoriesForVaultDetailed } from './services/stories.js';
import { isGroqConfigured, judgeSubtitles, reviewLearnerSentence } from './services/groqService.js';
import { getWordClues } from './services/wordClues.js';
import { detectVerbs, getConjugation, MAX_DETECT_WORDS } from './services/verbs.js';
import { MAX_QUERY_LENGTH, MAX_SEEDS, MUSIC_LANGUAGES, musicService } from './services/musicService.js';
import { TRANSLATION_LANGUAGES, getCachedLineTranslations, getLineTranslations, normalizeTranslationLines } from './services/subtitleTranslation.js';
import {
  AUDIO_CONTENT_TYPES,
  PRONUNCIATION_LANGUAGES,
  findPronunciationFile,
  listPronunciationWords
} from './services/pronunciationAudio.js';
import {
  createNotFoundEntry,
  createPartialEntry,
  createPartialNotFoundEntry,
  createSearchEntry,
  getCachedSearchClips,
  getSearchCacheKey,
  getSearchEntries,
  getSearchEntry,
  saveSearchEntry,
  listSearchCacheWordsWithClips,
  listSearchEntries,
  normalizeSearchWord,
  purgeSearchCacheForLanguage,
  purgeSearchCacheForWord,
  topUpCachedSearch
} from './cache/searchCache.js';
import {
  installOriginLogPrefix,
  runWithOrigin,
  sanitizeClientOrigin,
  setOriginReason
} from './services/executionOrigin.js';
import {
  getCachedValue,
  initializeCacheStore,
  setCachedValue
} from './cache/cacheStore.js';
import { createRateLimiter, getClientKey, sendRateLimited } from './security/rateLimit.js';
import { isAcceptableWord } from './security/validation.js';
import { createTeamRouter } from './services/teamRoutes.js';

const app = express();
const PORT = process.env.PORT || 3001;
// Los videos eliminados por un perfil no deben volver a sugerirse: TTL prácticamente permanente.
const BLOCKED_TTL_MS = 100 * 365 * 24 * 60 * 60 * 1000;
const BLOCKED_MAX_ENTRIES = 50000;
const VIDEO_ID_PATTERN = /^[\w-]{11}$/;
const PROFILE_ID_PATTERN = /^[\w-]{1,100}$/;

// Render pone un proxy delante: sin esto todas las peticiones parecerían venir de la misma IP
// y los límites por IP no servirían. TRUST_PROXY=0 lo desactiva (servidor sin proxy).
app.set('trust proxy', process.env.TRUST_PROXY === undefined ? 1 : Number(process.env.TRUST_PROXY) || false);
app.disable('x-powered-by');

// La API no usa cookies ni sesiones, así que un CORS abierto no expone datos de nadie.
installOriginLogPrefix();

// maxAge: el navegador recuerda el permiso de la cabecera X-Lingua-Origin (menos preflights).
// Retry-After expuesta para que la app sepa cuándo reintentar (traducciones, límites).
app.use(cors({ maxAge: 2 * 60 * 60, exposedHeaders: ['Retry-After'] }));
app.use(express.json({ limit: '100kb' }));

// Cada petición lleva su origen en los logs: ruta + lo que la pidió en la app (X-Lingua-Origin).
app.use((req, res, next) => runWithOrigin({
  origen: `http:${req.method} ${req.path}`,
  cliente: sanitizeClientOrigin(req.get('x-lingua-origin'))
}, next));

// Cabeceras de seguridad básicas para una API que solo devuelve JSON y audio.
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer'
  });
  next();
});

// Límites por IP (ver security/rateLimit.js). Los valores son holgados para un uso normal y
// solo frenan scripts. Cada límite se puede ajustar sin tocar código con variables de entorno.
const limitFromEnv = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
const HOUR_MS = 60 * 60 * 1000;
const rateLimits = {
  // Cualquier petición a la API.
  api: createRateLimiter({ name: 'api', windowMs: 60 * 1000, max: limitFromEnv('RATE_LIMIT_API_PER_MINUTE', 240) }),
  // Palabras que no están en caché y obligan a buscar (YouTube + Qdrant + subtítulos).
  newSearches: createRateLimiter({ name: 'búsquedas nuevas', windowMs: HOUR_MS, max: limitFromEnv('RATE_LIMIT_NEW_SEARCHES_PER_HOUR', 20) }),
  // Palabras que se completan solas mientras se usa la app: cupo propio, no gasta el del usuario.
  backgroundSearches: createRateLimiter({ name: 'búsquedas en segundo plano', windowMs: HOUR_MS, max: limitFromEnv('RATE_LIMIT_BACKGROUND_SEARCHES_PER_HOUR', 20) }),
  // Llamadas que pueden acabar en Groq (significados y traducciones).
  groq: createRateLimiter({ name: 'groq', windowMs: HOUR_MS, max: limitFromEnv('RATE_LIMIT_GROQ_PER_HOUR', 300) }),
  // Traducciones de subtítulos que no están en caché (cupo propio: no compite con historias y pistas).
  translations: createRateLimiter({ name: 'traducciones', windowMs: HOUR_MS, max: limitFromEnv('RATE_LIMIT_TRANSLATIONS_PER_HOUR', 300) }),
  // Videos NUEVOS prohibidos para todos (eliminar video + sincronización del navegador).
  bans: createRateLimiter({ name: 'prohibir videos', windowMs: HOUR_MS, max: limitFromEnv('RATE_LIMIT_BANS_PER_HOUR', 30) }),
  // Lingua Music: búsquedas de canciones y letras que no están guardadas (gastan cuota de YouTube).
  musicSearches: createRateLimiter({ name: 'búsquedas de música', windowMs: HOUR_MS, max: limitFromEnv('RATE_LIMIT_MUSIC_SEARCHES_PER_HOUR', 30) }),
  // «Para ti»: puede buscar canciones de varios artistas a la vez.
  musicForYou: createRateLimiter({ name: 'recomendaciones de música', windowMs: HOUR_MS, max: limitFromEnv('RATE_LIMIT_MUSIC_FOR_YOU_PER_HOUR', 20) }),
  musicLyrics: createRateLimiter({ name: 'letras de canciones', windowMs: HOUR_MS, max: limitFromEnv('RATE_LIMIT_MUSIC_LYRICS_PER_HOUR', 60) }),
  // Canciones que el reproductor no pudo reproducir dentro de la app (se excluyen para todos).
  musicReports: createRateLimiter({ name: 'canciones no reproducibles', windowMs: HOUR_MS, max: limitFromEnv('RATE_LIMIT_MUSIC_REPORTS_PER_HOUR', 30) }),
  // Reportes de subtítulos.
  reports: createRateLimiter({ name: 'reportes', windowMs: HOUR_MS, max: limitFromEnv('RATE_LIMIT_REPORTS_PER_HOUR', 30) })
};
app.use('/api', rateLimits.api.middleware);

function getBlockedKey(profileId, targetLang, normalizedWord) {
  return `${profileId}:${targetLang}:${normalizedWord}`;
}

async function getBlockedVideoIds(profileId, targetLang, normalizedWord) {
  if (!profileId) return new Set();
  const blocked = await getCachedValue('blocked', getBlockedKey(profileId, targetLang, normalizedWord));
  return new Set(Array.isArray(blocked) ? blocked : []);
}

// Une los videos eliminados por el perfil con la lista global de prohibidos.
async function getExcludedVideoIds(profileId, targetLang, normalizedWord) {
  const [blocked, banned] = await Promise.all([
    getBlockedVideoIds(profileId, targetLang, normalizedWord),
    getBannedVideoIds()
  ]);
  banned.forEach((videoId) => blocked.add(videoId));
  return blocked;
}

// Quita videos eliminados/prohibidos y de canales vetados (también de búsquedas ya guardadas).
function filterBlockedResponse(response, blockedIds, word, blockedChannels) {
  const hasChannels = blockedChannels && !blockedChannels.isEmpty;
  if ((!blockedIds.size && !hasChannels) || response.status !== 200 || !Array.isArray(response.body)) return response;
  const clips = response.body.filter((clip) => (
    !blockedIds.has(clip.videoId) && !(hasChannels && isChannelBlocked(clip, blockedChannels))
  ));
  return clips.length
    ? { status: 200, body: clips }
    : { status: 404, body: { error: `No quedan videos disponibles para "${word}".` } };
}

app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'ClipLex API' });
});

// El límite de búsquedas nuevas solo se gasta si hay que ir a YouTube: las palabras que se
// completan con lo guardado (canales, Qdrant) no cuentan. `onDenied` recibe el saldo agotado.
function createLiveSearchAllowance(clientKey, onDenied) {
  return () => {
    const allowance = rateLimits.newSearches.consume(clientKey);
    if (!allowance.allowed) onDenied(allowance);
    return allowance.allowed;
  };
}

// Palabras incompletas o con pocos videos: se mejoran en segundo plano (clipImprover.js). Tiene un
// cupo propio por cliente y solo usa una parte de la cuota diaria de YouTube. Las que no se pueden
// completar quedan registradas (pendingWords.js) para la próxima vez que alguien entre a la app.
const pendingWords = createPendingWords();
const clipImprover = createClipImprover({
  readEntry: getSearchEntry,
  saveEntry: saveSearchEntry,
  search: findAdditionalClipsForWord,
  hasQuota: hasBackgroundYouTubeQuota,
  pendingWords,
  getIsExcluded: async () => {
    const [banned, blockedChannels] = await Promise.all([getBannedVideoIds(), getBlockedChannels()]);
    return (clip) => banned.has(clip.videoId) || isChannelBlocked(clip, blockedChannels);
  }
});

function improveInBackground(req, items) {
  const clientKey = getClientKey(req);
  const cliente = sanitizeClientOrigin(req.get('x-lingua-origin'));
  clipImprover.enqueue(items, {
    allowYouTube: () => hasBackgroundYouTubeQuota() && rateLimits.backgroundSearches.consume(clientKey).allowed,
    run: (task) => runWithOrigin({ origen: 'fondo:mejorar-palabra', cliente, motivo: 'pocos-videos' }, task)
  });
}

// Al entrar a la app y mientras se usa: las palabras pedidas y las que quedaron sin completar, de
// cualquier usuario e idioma. No hace esperar a la respuesta.
async function improveWithRegistered(req, items) {
  let registered = [];
  try {
    registered = await clipImprover.listRegistered(getSearchEntries);
  } catch (error) {
    console.warn(`[Pendientes] No se pudieron retomar las palabras sin completar: ${error.message}`);
  }
  improveInBackground(req, [...items, ...registered]);
}

// Subtítulos reportados: se revisan solos en segundo plano (subtitleReviewer.js).
const subtitleReviewer = createSubtitleReviewer({
  listReports: () => listSubtitleReports({ status: 'pending' }),
  getStoredClip: async ({ videoId, contexts = [], startSec = 0 }) => {
    const entries = await getSearchEntries(contexts.map(({ word, lang }) => getSearchCacheKey(lang, word)));
    return [...entries.values()]
      .flatMap((entry) => (Array.isArray(entry.body) ? entry.body : []))
      .filter((clip) => clip.videoId === videoId)
      .sort((left, right) => Math.abs(left.startSec - startSec) - Math.abs(right.startSec - startSec))[0] || null;
  },
  download: fetchVideoTranscript,
  getLines: getTranscriptLines,
  judge: async (options) => {
    if (!isGroqConfigured()) return null;
    try {
      return await judgeSubtitles(options);
    } catch (error) {
      console.warn(`[Reportes] La IA no pudo revisar los subtítulos: ${error.message}`);
      return null;
    }
  },
  applyTranscript: async ({ videoId, lang, transcript, language }) => {
    await replaceStoredTranscript(videoId, lang, transcript, language);
    // El mismo video puede salir en varias palabras: se corrige en todas.
    for (const { key, word, lang: entryLang, entry } of await listSearchEntries()) {
      if (entryLang !== lang || !Array.isArray(entry.body) || !entry.body.some((clip) => clip.videoId === videoId)) continue;
      const clips = [];
      for (const clip of entry.body) {
        const next = clip.videoId === videoId ? await rebuildClip(clip, word, lang, transcript) : clip;
        if (next && !clips.some((other) => other.id && other.id === next.id)) clips.push(next);
      }
      const gap = clips.length < entry.body.length ? { gap: true } : {};
      if (gap.gap) await pendingWords.add({ key, word, lang, reason: 'deleted' });
      await saveSearchEntry(key, clips.length
        ? { ...entry, body: clips, ...gap }
        : { ...createNotFoundEntry(`No quedan videos disponibles para "${word}".`), gap: true });
    }
  },
  ban: async ({ videoId, contexts = [] }) => {
    await banVideos([{ videoId, word: contexts[0]?.word, lang: contexts[0]?.lang, source: 'subtitles' }]);
    for (const { word, lang } of contexts) {
      await pendingWords.add({ key: getSearchCacheKey(lang, normalizeSearchWord(word)), word, lang, reason: 'deleted' });
    }
  },
  resolve: (videoId, resolution) => resolveSubtitleReports([videoId], resolution),
  postpone: postponeSubtitleReport
});

function reviewReportsInBackground(options) {
  runWithOrigin({ origen: 'fondo:revisar-subtitulos' }, () => { subtitleReviewer.check(options); });
}

app.get('/api/clips', async (req, res) => {
  const { word, uiLang = 'es', profileId } = req.query;
  // 'pt-BR' → 'pt'; 'pt-PT' no está soportado.
  const targetLang = resolveAppLanguage(req.query.targetLang ?? 'en');
  console.log(`[Server] /api/clips -> word="${word}" targetLang=${targetLang} uiLang=${uiLang} profile=${profileId || '-'}`);

  if (typeof word !== 'string' || !word.trim()) {
    return res.status(400).json({ error: 'Falta la palabra' });
  }
  if (!isAcceptableWord(word)) {
    return res.status(400).json({ error: 'Palabra inválida' });
  }
  if (!targetLang) {
    return res.status(400).json({ error: `Idioma no soportado: ${req.query.targetLang}` });
  }
  if (profileId !== undefined && (typeof profileId !== 'string' || !PROFILE_ID_PATTERN.test(profileId))) {
    return res.status(400).json({ error: 'Perfil inválido' });
  }

  const normalizedWord = normalizeSearchWord(word);
  const cacheKey = getSearchCacheKey(targetLang, normalizedWord);
  let liveSearchDenied = null;

  try {
    const [blockedIds, blockedChannels] = await Promise.all([
      getExcludedVideoIds(profileId, targetLang, normalizedWord),
      getBlockedChannels()
    ]);
    let cachedResponse = await getSearchEntry(cacheKey);
    // Lista que se quedó vacía (antiguo): es un "sin videos" por unos días, no un motivo para
    // recorrer otra vez todas las transcripciones.
    if (cachedResponse?.status === 200 && Array.isArray(cachedResponse.body) && !cachedResponse.body.length) {
      cachedResponse = createNotFoundEntry(`No quedan videos disponibles para "${word.trim()}".`);
      await saveSearchEntry(cacheKey, cachedResponse);
    }
    if (cachedResponse) {
      const filtered = filterBlockedResponse(cachedResponse, blockedIds, word.trim(), blockedChannels);
      improveInBackground(req, [{
        key: cacheKey, word: word.trim(), lang: targetLang, entry: cachedResponse, visible: filtered.status === 200 ? filtered.body.length : 0
      }]);
      return res.status(filtered.status).json(filtered.body);
    }

    // Sin búsqueda guardada (nunca buscada, o su "sin videos" caducó): se busca de cero.
    setOriginReason('sin-entrada');
    const { clips, incomplete } = await searchClipsForWord(word.trim(), targetLang, {
      allowLiveSearch: createLiveSearchAllowance(getClientKey(req), (allowance) => { liveSearchDenied = allowance; })
    });
    if (liveSearchDenied) {
      // Incompleto (faltó YouTube por el límite): se guarda como parcial para no volver a
      // recorrer Qdrant en cada arranque de la app; se completará en segundo plano más tarde.
      console.log(`[Server] Clips parciales para "${word}": ${clips.length} (sin YouTube por el límite); guardados como parciales.`);
      const partialResponse = createPartialEntry(clips);
      await saveSearchEntry(cacheKey, partialResponse);
      pendingWords.add({ key: cacheKey, word: normalizedWord, lang: targetLang, reason: 'quota' });
      const partial = filterBlockedResponse(partialResponse, blockedIds, word.trim(), blockedChannels);
      return res.status(partial.status).json(partial.body);
    }
    console.log(`[Server] Clips encontrados para "${word}": ${clips.length}`);
    // Si YouTube falló a medias queda como parcial: se completará solo más tarde.
    const response = createSearchEntry(clips, { incomplete });
    // Disco + Qdrant: la próxima vez (aunque haya un deploy por medio) sale al instante.
    await saveSearchEntry(cacheKey, response);
    if (response.partial) pendingWords.add({ key: cacheKey, word: normalizedWord, lang: targetLang, reason: 'incomplete' });
    const filtered = filterBlockedResponse(response, blockedIds, word.trim(), blockedChannels);
    return res.status(filtered.status).json(filtered.body);
  } catch (err) {
    // Denegada, a medias o fallida: queda anotada para intentarla otra vez.
    if (liveSearchDenied || err?.incomplete || err?.status !== 404) {
      pendingWords.add({ key: cacheKey, word: normalizedWord, lang: targetLang, reason: liveSearchDenied ? 'quota' : 'error' });
    }
    if (liveSearchDenied) return sendRateLimited(res, liveSearchDenied, rateLimits.newSearches.name);
    const status = err?.status || 500;
    const body = { error: err?.message || 'Error interno al buscar clips' };
    console.error('[Server] Error en /api/clips:', err);

    // "Sin videos": se recuerda unos días (disco + Qdrant), así sobrevive a los reinicios.
    if (status === 404) {
      await saveSearchEntry(cacheKey, err.incomplete ? createPartialNotFoundEntry(body.error) : createNotFoundEntry(body.error));
    }

    return res.status(status).json(body);
  }
});

// Varias palabras de una vez, SOLO desde lo ya guardado (disco + Qdrant, una petición): el feed
// de la bóveda carga así todas las palabras buscadas antes en un instante. Las que no están
// guardadas se devuelven en `missing` y el cliente las pide después con /api/clips.
const MAX_BATCH_WORDS = 300;
app.post('/api/clips/batch', async (req, res) => {
  const { words, profileId } = req.body || {};
  const targetLang = resolveAppLanguage(req.body?.targetLang ?? '');
  if (!targetLang) return res.status(400).json({ error: 'Idioma no soportado' });
  if (!Array.isArray(words) || words.length > MAX_BATCH_WORDS) {
    return res.status(400).json({ error: `Envía una lista de hasta ${MAX_BATCH_WORDS} palabras.` });
  }
  if (profileId !== undefined && (typeof profileId !== 'string' || !PROFILE_ID_PATTERN.test(profileId))) {
    return res.status(400).json({ error: 'Perfil inválido' });
  }
  const valid = [...new Map(words
    .filter(isAcceptableWord)
    .map((word) => [normalizeSearchWord(word), word.trim()])).entries()];

  try {
    const [entries, banned, blockedChannels] = await Promise.all([
      getSearchEntries(valid.map(([normalized]) => getSearchCacheKey(targetLang, normalized))),
      getBannedVideoIds(),
      getBlockedChannels()
    ]);
    const clips = {};
    const missing = [];
    const stored = [];
    for (const [normalized, original] of valid) {
      const entry = entries.get(getSearchCacheKey(targetLang, normalized));
      // Los 404 guardados también se resuelven aquí (no hace falta volver a pedirlos).
      if (!entry) {
        missing.push(original);
        continue;
      }
      const excluded = new Set(banned);
      (await getBlockedVideoIds(profileId, targetLang, normalized)).forEach((videoId) => excluded.add(videoId));
      const filtered = filterBlockedResponse(entry, excluded, original, blockedChannels);
      clips[original] = filtered.status === 200 ? filtered.body : [];
      stored.push({
        key: getSearchCacheKey(targetLang, normalized), word: original, lang: targetLang, entry, visible: clips[original].length
      });
    }
    improveWithRegistered(req, stored);
    return res.json({ lang: targetLang, clips, missing });
  } catch (err) {
    console.error('[Server] Error en /api/clips/batch:', err);
    return res.status(503).json({ error: 'No se pudieron leer las búsquedas guardadas' });
  }
});

// La app lo llama cada pocos minutos mientras se usa: sigue rellenando por detrás los huecos de las
// palabras de la bóveda (videos eliminados, búsquedas incompletas) y revisando subtítulos reportados.
// Responde enseguida con cuántos videos tiene ya cada palabra.
app.post('/api/clips/refill', async (req, res) => {
  const { words, profileId } = req.body || {};
  const targetLang = resolveAppLanguage(req.body?.targetLang ?? '');
  if (!targetLang) return res.status(400).json({ error: 'Idioma no soportado' });
  if (!Array.isArray(words) || words.length > MAX_BATCH_WORDS) {
    return res.status(400).json({ error: `Envía una lista de hasta ${MAX_BATCH_WORDS} palabras.` });
  }
  if (profileId !== undefined && (typeof profileId !== 'string' || !PROFILE_ID_PATTERN.test(profileId))) {
    return res.status(400).json({ error: 'Perfil inválido' });
  }
  try {
    const valid = words.filter(isAcceptableWord).map((word) => ({ word, normalized: normalizeSearchWord(word) }));
    const [entries, blockedChannels] = await Promise.all([
      getSearchEntries([...new Set(valid.map(({ normalized }) => getSearchCacheKey(targetLang, normalized)))]),
      getBlockedChannels()
    ]);
    const counts = {};
    const items = [];
    for (const { word, normalized } of valid) {
      const key = getSearchCacheKey(targetLang, normalized);
      const entry = entries.get(key);
      if (!entry) continue;
      const filtered = filterBlockedResponse(entry, await getExcludedVideoIds(profileId, targetLang, normalized), word, blockedChannels);
      counts[word] = filtered.status === 200 ? filtered.body.length : 0;
      items.push({ key, word: word.trim(), lang: targetLang, entry, visible: counts[word] });
    }
    improveWithRegistered(req, items);
    reviewReportsInBackground();
    return res.json({ counts });
  } catch (err) {
    console.error('[Server] Error en /api/clips/refill:', err);
    return res.status(503).json({ error: 'No se pudieron completar los videos' });
  }
});

// Palabras con videos guardados en Qdrant, por idioma. Recorrer la colección es lento, así que
// se recuerda unos minutos. Si Qdrant falla, la lista sale solo de la caché de búsquedas.
const STORED_WORDS_TTL_MS = 5 * 60 * 1000;
const MAX_LISTED_CLIPS = CLIPS_PER_WORD;
const storedWordsByLang = new Map();

async function getStoredWordCounts(targetLang, isExcluded) {
  const cached = storedWordsByLang.get(targetLang);
  if (cached && cached.expiresAt > Date.now()) return cached.words;
  try {
    const words = await listCachedWordCounts(targetLang, { isExcluded });
    storedWordsByLang.set(targetLang, { words, expiresAt: Date.now() + STORED_WORDS_TTL_MS });
    return words;
  } catch (error) {
    console.warn(`[Server] No se pudieron listar las palabras de Qdrant (${targetLang}): ${error.message}`);
    return cached?.words || [];
  }
}

// Palabras del idioma que ya tienen videos guardados (búsquedas en caché y Qdrant): la bóveda
// las ofrece sin lanzar búsquedas.
app.get('/api/words', async (req, res) => {
  const targetLang = resolveAppLanguage(req.query.targetLang ?? 'en');
  if (!targetLang) {
    return res.status(400).json({ error: `Idioma no soportado: ${req.query.targetLang}` });
  }

  try {
    const [banned, blockedChannels] = await Promise.all([getBannedVideoIds(), getBlockedChannels()]);
    const isExcluded = (clip) => banned.has(clip.videoId) || isChannelBlocked(clip, blockedChannels);
    const [searched, stored] = await Promise.all([
      listSearchCacheWordsWithClips(targetLang, { isExcluded }),
      getStoredWordCounts(targetLang, isExcluded)
    ]);
    // La búsqueda guardada manda (es lo que devolverá /api/clips); Qdrant aporta el resto.
    const byWord = new Map(stored.map((item) => [item.word, Math.min(item.clips, MAX_LISTED_CLIPS)]));
    searched.forEach((item) => byWord.set(item.word, item.clips));
    const words = [...byWord]
      .map(([word, clips]) => ({ word, clips }))
      .sort((left, right) => left.word.localeCompare(right.word, targetLang));
    return res.json({ lang: targetLang, words });
  } catch (err) {
    console.error('[Server] Error en /api/words:', err);
    return res.status(500).json({ error: 'No se pudieron listar las palabras disponibles' });
  }
});

// Elimina un video para todos: lo prohíbe en la lista global (ningún perfil ni dispositivo
// vuelve a recibirlo, para ninguna palabra) y lo quita de la caché de búsqueda.
app.post('/api/clips/block', async (req, res) => {
  const { profileId, word, videoId } = req.body || {};
  const targetLang = resolveAppLanguage(req.body?.targetLang ?? 'en');

  if (typeof profileId !== 'string' || !PROFILE_ID_PATTERN.test(profileId)) {
    return res.status(400).json({ error: 'Perfil inválido' });
  }
  if (typeof word !== 'string' || !word.trim()) {
    return res.status(400).json({ error: 'Falta la palabra' });
  }
  if (typeof videoId !== 'string' || !VIDEO_ID_PATTERN.test(videoId)) {
    return res.status(400).json({ error: 'Video inválido' });
  }
  if (!targetLang) {
    return res.status(400).json({ error: 'Idioma no soportado' });
  }

  const normalizedWord = normalizeSearchWord(word);

  try {
    // Prohibir un video afecta a todos los usuarios: se limita por IP (los ya prohibidos no cuentan).
    if (!(await getBannedVideoIds()).has(videoId)) {
      const allowance = rateLimits.bans.consume(getClientKey(req));
      if (!allowance.allowed) return sendRateLimited(res, allowance, rateLimits.bans.name);
    }
    const blockedIds = await getBlockedVideoIds(profileId, targetLang, normalizedWord);
    blockedIds.add(videoId);
    await setCachedValue(
      'blocked',
      getBlockedKey(profileId, targetLang, normalizedWord),
      [...blockedIds],
      { ttlMs: BLOCKED_TTL_MS, maxEntries: BLOCKED_MAX_ENTRIES }
    );

    // Se quita de la búsqueda guardada (disco + Qdrant) y se marca el hueco (`gap`) para buscar otro.
    const searchKey = getSearchCacheKey(targetLang, normalizedWord);
    const cached = await getSearchEntry(searchKey);
    let withGap = null;
    if (cached?.status === 200 && Array.isArray(cached.body) && cached.body.some((clip) => clip.videoId === videoId)) {
      const remaining = cached.body.filter((clip) => clip.videoId !== videoId);
      withGap = remaining.length
        ? { ...cached, body: remaining, gap: true }
        : { ...createNotFoundEntry(`No quedan videos disponibles para "${normalizedWord}".`), gap: true };
      await saveSearchEntry(searchKey, withGap);
    }

    // Prohibido para siempre y para todas las palabras: no se vuelve a mostrar, cachear ni descargar.
    await banVideos([{ videoId, word: normalizedWord, lang: targetLang, source: 'app' }]);

    if (withGap) {
      // Se anota antes de buscar: si no hay cuota o el servidor se reinicia, se retoma más tarde.
      await pendingWords.add({ key: searchKey, word: normalizedWord, lang: targetLang, reason: 'deleted' });
      improveInBackground(req, [{
        key: searchKey, word: normalizedWord, lang: targetLang, entry: withGap, visible: withGap.status === 200 ? withGap.body.length : 0
      }]);
    }

    console.log(`[Server] Video ${videoId} eliminado para todos ("${normalizedWord}", ${targetLang}, desde el perfil ${profileId}).`);
    return res.json({ ok: true });
  } catch (err) {
    console.error('[Server] Error en /api/clips/block:', err);
    return res.status(500).json({ error: 'No se pudo eliminar el video' });
  }
});

// Reporte de subtítulos con errores (menú ⋮ del feed): se guarda y se revisa en segundo plano.
app.post('/api/clips/subtitle-report', async (req, res) => {
  const { profileId, word, videoId, startSec, lines } = req.body || {};
  const targetLang = resolveAppLanguage(req.body?.targetLang ?? 'en');

  if (typeof profileId !== 'string' || !PROFILE_ID_PATTERN.test(profileId)) {
    return res.status(400).json({ error: 'Perfil inválido' });
  }
  if (typeof videoId !== 'string' || !VIDEO_ID_PATTERN.test(videoId)) {
    return res.status(400).json({ error: 'Video inválido' });
  }
  if (!targetLang) {
    return res.status(400).json({ error: 'Idioma no soportado' });
  }
  const reportAllowance = rateLimits.reports.consume(getClientKey(req));
  if (!reportAllowance.allowed) return sendRateLimited(res, reportAllowance, rateLimits.reports.name);

  try {
    const report = await reportSubtitles({
      videoId,
      profileId,
      word: typeof word === 'string' && word.trim() ? normalizeSearchWord(word).slice(0, 100) : undefined,
      lang: targetLang,
      startSec: Number(startSec),
      lines
    });
    console.log(`[Server] Subtítulos de ${videoId} reportados (${report.reportCount} reportes, perfil ${profileId}).`);
    reviewReportsInBackground({ force: true });
    return res.json({ ok: true });
  } catch (err) {
    console.error('[Server] Error en /api/clips/subtitle-report:', err);
    return res.status(503).json({ error: 'No se pudo guardar el reporte' });
  }
});

// Lista global de videos eliminados. La app la consulta para ocultarlos también en los
// perfiles y dispositivos que ya los tenían cargados.
app.get('/api/clips/banned', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json({ videoIds: [...await getBannedVideoIds()] });
  } catch (err) {
    console.error('[Server] Error en GET /api/clips/banned:', err);
    return res.status(503).json({ error: 'No se pudo leer la lista de videos eliminados' });
  }
});

// Sincroniza los videos eliminados que el navegador tiene guardados (incluidos los eliminados
// antes de existir la lista global) para que queden prohibidos en todos los servidores.
const MAX_SYNC_VIDEOS = 1000;
app.post('/api/clips/banned', async (req, res) => {
  const videos = req.body?.videos;
  if (!Array.isArray(videos) || videos.length > MAX_SYNC_VIDEOS) {
    return res.status(400).json({ error: `Envía una lista de hasta ${MAX_SYNC_VIDEOS} videos.` });
  }
  const entries = videos
    .filter((video) => typeof video?.videoId === 'string' && VIDEO_ID_PATTERN.test(video.videoId))
    .map((video) => ({
      videoId: video.videoId,
      word: typeof video.word === 'string' ? normalizeSearchWord(video.word) : undefined,
      lang: resolveAppLanguage(video.targetLang ?? '') || undefined,
      source: 'browser-sync'
    }));

  try {
    // Solo cuentan para el límite los videos que aún no estaban prohibidos.
    const alreadyBanned = await getBannedVideoIds();
    const newEntries = entries.filter((entry, index) => (
      !alreadyBanned.has(entry.videoId) && entries.findIndex((other) => other.videoId === entry.videoId) === index
    ));
    let accepted = newEntries;
    let limited = null;
    if (newEntries.length) {
      const key = getClientKey(req);
      const allowance = rateLimits.bans.consume(key, newEntries.length);
      if (!allowance.allowed) {
        // Se guardan los que caben en el saldo; el navegador reintenta el resto otro día.
        accepted = allowance.remaining > 0 && rateLimits.bans.consume(key, allowance.remaining).allowed
          ? newEntries.slice(0, allowance.remaining)
          : [];
        limited = allowance;
      }
    }
    const added = await banVideos(accepted);
    if (limited) {
      if (added.length) console.log(`[Server] ${added.length} videos eliminados sincronizados como prohibidos (resto limitado).`);
      return sendRateLimited(res, limited, rateLimits.bans.name);
    }
    if (added.length) console.log(`[Server] ${added.length} videos eliminados sincronizados como prohibidos.`);
    return res.json({ ok: true, received: entries.length, added: added.length });
  } catch (err) {
    console.error('[Server] Error en /api/clips/banned:', err);
    return res.status(503).json({ error: 'No se pudo guardar la lista de videos prohibidos' });
  }
});

// Lingua Team (chat por idiomas): todo está en teamRoutes.js y teamChat.js.
app.use('/api/team', createTeamRouter({ isAdmin: isAdminRequest }));

// Limpia la caché de búsquedas de una palabra en este servidor (la usa `npm run warm-cache -- --refresh`).
// Desactivado salvo que exista ADMIN_TOKEN; se exige `Authorization: Bearer <ADMIN_TOKEN>`.
function isAdminRequest(req) {
  const token = process.env.ADMIN_TOKEN;
  const provided = req.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  if (!token || !provided) return false;
  const expectedBuffer = Buffer.from(token);
  const providedBuffer = Buffer.from(provided);
  return expectedBuffer.length === providedBuffer.length && timingSafeEqual(expectedBuffer, providedBuffer);
}

app.post('/api/admin/purge-word', async (req, res) => {
  if (!process.env.ADMIN_TOKEN) return res.status(404).json({ error: 'No encontrado' });
  if (!isAdminRequest(req)) return res.status(401).json({ error: 'No autorizado' });

  const { word } = req.body || {};
  const targetLang = resolveAppLanguage(req.body?.targetLang ?? 'en');
  if (typeof word !== 'string' || !word.trim()) {
    return res.status(400).json({ error: 'Falta la palabra' });
  }
  if (!targetLang) {
    return res.status(400).json({ error: 'Idioma no soportado' });
  }

  try {
    // word="*": todas las búsquedas del idioma (lo usa `npm run cache-channels`).
    const deletedSearches = word.trim() === '*'
      ? await purgeSearchCacheForLanguage(targetLang)
      : await purgeSearchCacheForWord(targetLang, word);
    console.log(`[Server] Caché de búsqueda limpiada para "${normalizeSearchWord(word)}" (${targetLang}): ${deletedSearches} entradas.`);
    return res.json({ ok: true, deletedSearches });
  } catch (err) {
    console.error('[Server] Error en /api/admin/purge-word:', err);
    return res.status(500).json({ error: 'No se pudo limpiar la caché' });
  }
});

// Para `npm run top-up-clips`: clips guardados de una palabra, sin lanzar ninguna búsqueda.
app.post('/api/admin/search-clips', async (req, res) => {
  if (!process.env.ADMIN_TOKEN) return res.status(404).json({ error: 'No encontrado' });
  if (!isAdminRequest(req)) return res.status(401).json({ error: 'No autorizado' });

  const { word } = req.body || {};
  const targetLang = resolveAppLanguage(req.body?.targetLang ?? 'en');
  if (typeof word !== 'string' || !word.trim()) return res.status(400).json({ error: 'Falta la palabra' });
  if (!targetLang) return res.status(400).json({ error: 'Idioma no soportado' });

  try {
    return res.json({ clips: await getCachedSearchClips(targetLang, word) });
  } catch (err) {
    console.error('[Server] Error en /api/admin/search-clips:', err);
    return res.status(500).json({ error: 'No se pudo leer la caché' });
  }
});

// Para `npm run top-up-clips`: añade clips a la búsqueda guardada sin borrar los que ya tiene.
const MAX_TOP_UP_CLIPS = 50;
app.post('/api/admin/top-up-word', async (req, res) => {
  if (!process.env.ADMIN_TOKEN) return res.status(404).json({ error: 'No encontrado' });
  if (!isAdminRequest(req)) return res.status(401).json({ error: 'No autorizado' });

  const { word, clips } = req.body || {};
  const targetLang = resolveAppLanguage(req.body?.targetLang ?? 'en');
  if (typeof word !== 'string' || !word.trim()) return res.status(400).json({ error: 'Falta la palabra' });
  if (!targetLang) return res.status(400).json({ error: 'Idioma no soportado' });
  if (!Array.isArray(clips) || clips.length > MAX_TOP_UP_CLIPS
    || clips.some((clip) => !VIDEO_ID_PATTERN.test(clip?.videoId || '') || !Number.isFinite(clip?.startSec))) {
    return res.status(400).json({ error: `Envía una lista de hasta ${MAX_TOP_UP_CLIPS} clips válidos.` });
  }

  try {
    const [banned, blockedChannels] = await Promise.all([getBannedVideoIds(), getBlockedChannels()]);
    const result = await topUpCachedSearch(targetLang, word, clips, {
      isExcluded: (clip) => banned.has(clip.videoId) || isChannelBlocked(clip, blockedChannels)
    });
    console.log(`[Server] Caché de "${normalizeSearchWord(word)}" (${targetLang}) completada: +${result.added.length}, total ${result.clips.length}.`);
    return res.json({ ok: true, added: result.added.length, total: result.clips.length });
  } catch (err) {
    console.error('[Server] Error en /api/admin/top-up-word:', err);
    return res.status(500).json({ error: 'No se pudo actualizar la caché' });
  }
});

// Contenido por defecto de la flashcard (significado y ejemplo en el idioma de la palabra).
app.get('/api/flashcard-content', async (req, res) => {
  const { word } = req.query;
  const lang = resolveAppLanguage(req.query.lang ?? '');
  if (!FLASHCARD_LANGUAGES.includes(lang)) {
    return res.status(400).json({ error: 'Idioma no soportado' });
  }
  if (!isValidFlashcardWord(word) || !isAcceptableWord(word)) {
    return res.status(400).json({ error: 'Palabra inválida' });
  }
  const groqAllowance = rateLimits.groq.consume(getClientKey(req));
  if (!groqAllowance.allowed) return sendRateLimited(res, groqAllowance, rateLimits.groq.name);

  try {
    // Lo ya generado se sirve aunque Groq no esté disponible.
    const content = await getFlashcardContent(word, lang, { canGenerate: isGroqConfigured() });
    return res.json({ word: word.trim(), lang, ...content });
  } catch (err) {
    const status = [422, 429, 503, 504].includes(err?.status) ? err.status : 502;
    console.error('[Server] Error en /api/flashcard-content:', err?.message || err);
    if (err?.retryAfterMs) res.set('Retry-After', String(Math.ceil(err.retryAfterMs / 1000)));
    return res.status(status).json({ error: 'No se pudo generar el contenido de la tarjeta.' });
  }
});

// Contenido generado una vez por palabra (pistas): lo guardado se sirve siempre; solo
// lo nuevo cuenta para el límite de Groq.
function readWordQuery(req, res) {
  const word = typeof req.query.word === 'string' ? req.query.word.trim() : '';
  const lang = resolveAppLanguage(req.query.lang ?? '');
  if (!FLASHCARD_LANGUAGES.includes(lang)) {
    res.status(400).json({ error: 'Idioma no soportado' });
    return null;
  }
  if (!isAcceptableWord(word)) {
    res.status(400).json({ error: 'Palabra inválida' });
    return null;
  }
  return { word, lang };
}

async function serveGenerated(req, res, getContent, label) {
  const query = readWordQuery(req, res);
  if (!query) return;
  try {
    let content;
    try {
      content = await getContent(query.word, query.lang, { canGenerate: false });
    } catch (error) {
      if (error?.status !== 503) throw error;
      const allowance = rateLimits.groq.consume(getClientKey(req));
      if (!allowance.allowed) return sendRateLimited(res, allowance, rateLimits.groq.name);
      content = await getContent(query.word, query.lang, { canGenerate: isGroqConfigured() });
    }
    return res.json({ word: query.word, lang: query.lang, ...content });
  } catch (err) {
    const status = [429, 503, 504].includes(err?.status) ? err.status : 502;
    console.error(`[Server] Error en ${label}:`, err?.message || err);
    if (err?.retryAfterMs) res.set('Retry-After', String(Math.ceil(err.retryAfterMs / 1000)));
    return res.status(status).json({ error: 'No se pudo generar el contenido.' });
  }
}

app.get('/api/word-clues', (req, res) => serveGenerated(req, res, getWordClues, '/api/word-clues'));

// Verbos: tabla de conjugación de un infinitivo (se genera una vez y se comparte).
app.get('/api/verb-conjugation', (req, res) => serveGenerated(req, res, getConjugation, '/api/verb-conjugation'));

// Cuáles de estas palabras son verbos: { verbs: { [palabra]: infinitivo | '' } }.
app.post('/api/verbs/detect', async (req, res) => {
  const lang = resolveAppLanguage(req.body?.lang ?? '');
  if (!FLASHCARD_LANGUAGES.includes(lang)) return res.status(400).json({ error: 'Idioma no soportado' });
  const { words } = req.body || {};
  if (!Array.isArray(words) || words.length > MAX_DETECT_WORDS) {
    return res.status(400).json({ error: `Envía una lista de hasta ${MAX_DETECT_WORDS} palabras.` });
  }
  let denied = null;
  try {
    const verbs = await detectVerbs(words.filter(isAcceptableWord), lang, {
      canGenerate: () => {
        const allowance = rateLimits.groq.consume(getClientKey(req));
        if (!allowance.allowed) denied = allowance;
        return allowance.allowed && isGroqConfigured();
      }
    });
    return res.json({ lang, verbs });
  } catch (err) {
    if (denied) return sendRateLimited(res, denied, rateLimits.groq.name);
    const status = [429, 503, 504].includes(err?.status) ? err.status : 502;
    console.error('[Server] Error en /api/verbs/detect:', err?.message || err);
    return res.status(status).json({ error: 'No se pudieron detectar los verbos.' });
  }
});

// --- Lingua Music --------------------------------------------------------------
// Canciones de YouTube (categoría Música) y su letra sincronizada. Lo ya buscado se sirve de la
// caché; solo lo nuevo cuenta para los límites (cada búsqueda cuesta 100 unidades de cuota).
function readMusicLang(req, res) {
  const lang = resolveAppLanguage(req.query.lang ?? '');
  if (!lang || !MUSIC_LANGUAGES.includes(lang)) {
    res.status(400).json({ error: 'Idioma no soportado' });
    return null;
  }
  return lang;
}

function sendMusicError(res, err, label) {
  const status = [429, 503, 504].includes(err?.status) ? err.status : 502;
  console.error(`[Server] Error en ${label}:`, err?.message || err);
  if (err?.retryAfterMs) res.set('Retry-After', String(Math.ceil(err.retryAfterMs / 1000)));
  return res.status(status).json({ error: status === 429 ? 'YouTube está ocupado. Inténtalo en unos minutos.' : 'No se pudo completar la búsqueda de música.' });
}

app.get('/api/music/search', async (req, res) => {
  const lang = readMusicLang(req, res);
  if (!lang) return undefined;
  const query = typeof req.query.q === 'string' ? req.query.q.replace(/\s+/g, ' ').trim() : '';
  if (query.length < 2 || query.length > MAX_QUERY_LENGTH) {
    return res.status(400).json({ error: `Escribe entre 2 y ${MAX_QUERY_LENGTH} caracteres.` });
  }
  try {
    const cached = await musicService.getCachedSearch(query, lang);
    if (cached) return res.json({ lang, query, songs: cached });
    const allowance = rateLimits.musicSearches.consume(getClientKey(req));
    if (!allowance.allowed) return sendRateLimited(res, allowance, rateLimits.musicSearches.name);
    return res.json({ lang, query, songs: await musicService.searchSongs(query, lang) });
  } catch (err) {
    return sendMusicError(res, err, '/api/music/search');
  }
});

app.get('/api/music/featured', async (req, res) => {
  const lang = readMusicLang(req, res);
  if (!lang) return undefined;
  try {
    return res.json({ lang, songs: await musicService.getFeaturedSongs(lang) });
  } catch (err) {
    return sendMusicError(res, err, '/api/music/featured');
  }
});

// Artistas que cantan en el idioma (catálogo fijo: no gasta cuota).
app.get('/api/music/artists', async (req, res) => {
  const lang = readMusicLang(req, res);
  if (!lang) return undefined;
  try {
    return res.json({ lang, artists: await musicService.getArtists(lang) });
  } catch (err) {
    return sendMusicError(res, err, '/api/music/artists');
  }
});

// «Para ti»: más del artista y del mismo género que las últimas canciones escuchadas.
app.get('/api/music/for-you', async (req, res) => {
  const lang = readMusicLang(req, res);
  if (!lang) return undefined;
  const seeds = [...new Set(typeof req.query.seeds === 'string' ? req.query.seeds.split(',') : [])]
    .filter((id) => VIDEO_ID_PATTERN.test(id))
    .slice(0, MAX_SEEDS);
  if (!seeds.length) return res.status(400).json({ error: 'Faltan canciones escuchadas' });
  try {
    if (!musicService.hasCachedSongsForYou(lang, seeds)) {
      const allowance = rateLimits.musicForYou.consume(getClientKey(req));
      if (!allowance.allowed) return sendRateLimited(res, allowance, rateLimits.musicForYou.name);
    }
    return res.json({ lang, sections: await musicService.getSongsForYou(lang, seeds) });
  } catch (err) {
    return sendMusicError(res, err, '/api/music/for-you');
  }
});

// El reproductor insertado dio error de «no se permite reproducir fuera de YouTube» (101/150):
// la canción deja de salir en las búsquedas de todos.
app.post('/api/music/unplayable', async (req, res) => {
  const videoId = typeof req.body?.videoId === 'string' ? req.body.videoId : '';
  if (!VIDEO_ID_PATTERN.test(videoId)) return res.status(400).json({ error: 'Video inválido' });
  const allowance = rateLimits.musicReports.consume(getClientKey(req));
  if (!allowance.allowed) return sendRateLimited(res, allowance, rateLimits.musicReports.name);
  try {
    await musicService.markUnplayable(videoId);
    return res.json({ ok: true });
  } catch (err) {
    return sendMusicError(res, err, '/api/music/unplayable');
  }
});

app.get('/api/music/lyrics', async (req, res) => {
  const lang = readMusicLang(req, res);
  if (!lang) return undefined;
  const videoId = typeof req.query.videoId === 'string' ? req.query.videoId : '';
  if (!VIDEO_ID_PATTERN.test(videoId)) return res.status(400).json({ error: 'Video inválido' });
  try {
    const cached = await musicService.getCachedLyrics(videoId, lang);
    if (cached) return res.json({ videoId, ...cached });
    const allowance = rateLimits.musicLyrics.consume(getClientKey(req));
    if (!allowance.allowed) return sendRateLimited(res, allowance, rateLimits.musicLyrics.name);
    return res.json({ videoId, ...(await musicService.getSongLyrics(videoId, lang)) });
  } catch (err) {
    return sendMusicError(res, err, '/api/music/lyrics');
  }
});

// Revisión de una frase del alumno con una palabra (juego "Tu frase").
const MAX_REVIEW_SENTENCE_LENGTH = 300;
app.post('/api/review-sentence', async (req, res) => {
  const lang = resolveAppLanguage(req.body?.lang ?? '');
  const uiLang = resolveAppLanguage(req.body?.uiLang ?? 'es') || 'es';
  const word = typeof req.body?.word === 'string' ? req.body.word.trim() : '';
  const sentence = typeof req.body?.sentence === 'string' ? req.body.sentence.replace(/\s+/g, ' ').trim() : '';
  if (!FLASHCARD_LANGUAGES.includes(lang) || !isAcceptableWord(word)) {
    return res.status(400).json({ error: 'Palabra o idioma inválidos' });
  }
  if (!sentence || sentence.length > MAX_REVIEW_SENTENCE_LENGTH) {
    return res.status(400).json({ error: `Escribe una frase de hasta ${MAX_REVIEW_SENTENCE_LENGTH} caracteres.` });
  }
  if (!isGroqConfigured()) return res.status(503).json({ error: 'La revisión con IA no está disponible.' });
  const allowance = rateLimits.groq.consume(getClientKey(req));
  if (!allowance.allowed) return sendRateLimited(res, allowance, rateLimits.groq.name);
  try {
    const review = await reviewLearnerSentence({ word, sentence, lang, uiLang });
    return res.json({
      ...review,
      score: Math.max(0, Math.min(100, Math.round(review.score))),
      alternatives: (review.alternatives || []).filter(Boolean).slice(0, 2)
    });
  } catch (err) {
    const status = [429, 503, 504].includes(err?.status) ? err.status : 502;
    console.error('[Server] Error en /api/review-sentence:', err?.message || err);
    if (err?.retryAfterMs) res.set('Retry-After', String(Math.ceil(err.retryAfterMs / 1000)));
    return res.status(status).json({ error: 'No se pudo revisar la frase.' });
  }
});

// Historias para "Completa la historia": las guardadas que cubren más palabras de la bóveda
// (primero las nuevas) y, para las palabras que aún no salen en ninguna historia, alguna nueva
// generada con Groq (cuenta para el límite de Groq).
const MAX_STORY_VAULT_WORDS = 300;
const MAX_RECENT_STORIES = 200;
app.post('/api/stories', async (req, res) => {
  const lang = resolveAppLanguage(req.body?.lang ?? '');
  if (!STORY_LANGUAGES.includes(lang)) {
    return res.status(400).json({ error: 'Idioma no soportado' });
  }
  const clean = (list) => (Array.isArray(list) ? list : [])
    .filter((word) => typeof word === 'string')
    .map((word) => word.trim())
    .filter(isAcceptableWord)
    .slice(0, MAX_STORY_VAULT_WORDS);
  const words = clean(req.body?.words);
  if (words.length < 2) {
    return res.status(400).json({ error: 'Hacen falta al menos 2 palabras.' });
  }
  const clientKey = getClientKey(req);
  try {
    const { stories, pendingWords } = await getStoriesForVaultDetailed(lang, words, {
      priorityWords: clean(req.body?.priorityWords),
      // Palabras añadidas hace poco: se busca que salgan ya en la partida.
      newWords: clean(req.body?.newWords),
      // Lo que ya salió hace poco en este dispositivo: se prefieren otras palabras e historias.
      recentWords: clean(req.body?.recentWords),
      recentStoryIds: (Array.isArray(req.body?.recentStoryIds) ? req.body.recentStoryIds : [])
        .filter((id) => typeof id === 'string' && id.length <= 64)
        .slice(-MAX_RECENT_STORIES),
      allowGenerate: (units) => isGroqConfigured() && rateLimits.groq.consume(clientKey, units).allowed
    });
    return res.json({ lang, stories, pendingWords });
  } catch (err) {
    console.error('[Server] Error en /api/stories:', err?.message || err);
    return res.status(502).json({ error: 'No se pudieron cargar las historias.' });
  }
});

// Traducción de los subtítulos de un clip: una traducción por línea, en el mismo orden.
app.post('/api/translate-lines', async (req, res) => {
  const from = resolveAppLanguage(req.body?.from ?? '');
  const to = resolveAppLanguage(req.body?.to ?? '');
  if (!TRANSLATION_LANGUAGES.includes(from) || !TRANSLATION_LANGUAGES.includes(to)) {
    return res.status(400).json({ error: 'Idioma no soportado' });
  }
  const lines = normalizeTranslationLines(req.body?.lines);
  if (!lines) {
    return res.status(400).json({ error: 'Lista de subtítulos inválida' });
  }
  // Mismo idioma: no hay nada que traducir.
  if (from === to) return res.json({ translations: lines });

  try {
    // Lo que ya está traducido (disco o Qdrant) no gasta cupo.
    const cached = await getCachedLineTranslations({ lines, from, to });
    if (cached) return res.json({ translations: cached });

    if (!isGroqConfigured()) {
      return res.status(503).json({ error: 'Groq no está configurado (GROQ_API_KEY).' });
    }
    const translateAllowance = rateLimits.translations.consume(getClientKey(req));
    if (!translateAllowance.allowed) return sendRateLimited(res, translateAllowance, rateLimits.translations.name);

    return res.json({ translations: await getLineTranslations({ lines, from, to }) });
  } catch (err) {
    const status = [429, 503, 504].includes(err?.status) ? err.status : 502;
    console.error(`[Server] Error en /api/translate-lines (${from}→${to}, ${lines.length} líneas, ${status}):`, err?.message || err);
    if (err?.retryAfterMs) res.set('Retry-After', String(Math.ceil(err.retryAfterMs / 1000)));
    return res.status(status).json({ error: 'No se pudieron traducir los subtítulos.' });
  }
});

// Audios de pronunciación locales (server/audio/pronunciations/<idioma>/<palabra>.<ext>).
// 404 si no hay audio: el frontend usa entonces la voz del navegador.
app.get('/api/pronunciations/:lang', async (req, res) => {
  const lang = resolveAppLanguage(req.params.lang);
  if (!PRONUNCIATION_LANGUAGES.includes(lang)) {
    return res.status(400).json({ error: 'Idioma no soportado' });
  }
  try {
    return res.json({ lang, words: await listPronunciationWords(lang) });
  } catch (err) {
    console.error('[Server] Error en /api/pronunciations:', err);
    return res.status(500).json({ error: 'No se pudieron listar los audios' });
  }
});

app.get('/api/pronunciations/:lang/:word', async (req, res) => {
  const lang = resolveAppLanguage(req.params.lang);
  if (!PRONUNCIATION_LANGUAGES.includes(lang)) {
    return res.status(400).json({ error: 'Idioma no soportado' });
  }
  try {
    const file = await findPronunciationFile(lang, req.params.word);
    if (!file) return res.status(404).json({ error: 'No hay audio para esta palabra' });
    const extension = file.slice(file.lastIndexOf('.')).toLowerCase();
    return res.sendFile(file, {
      headers: { 'Content-Type': AUDIO_CONTENT_TYPES[extension] },
      // Corto para que un audio reemplazado se vea pronto; el navegador revalida con ETag.
      maxAge: '1h',
      // La ruta sale del índice (nunca del usuario); se permite aunque algún directorio padre empiece por punto.
      dotfiles: 'allow'
    });
  } catch (err) {
    console.error('[Server] Error en /api/pronunciations:', err);
    return res.status(500).json({ error: 'No se pudo leer el audio' });
  }
});

await initializeCacheStore();
logYouTubeNetworkConfig();
app.listen(PORT, () => console.log(`ClipLex API corriendo en puerto ${PORT}`));
