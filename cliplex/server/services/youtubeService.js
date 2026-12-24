import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fetchTranscript as fetchTranscriptFromLibrary } from 'youtube-transcript';
import { cleanTranscriptText } from '../../shared/transcriptText.js';
import { containsHangul } from '../../shared/hangul.js';
import { getYtDlpSubtitleArgs } from './youtubeNetwork.js';
import { installOriginLogPrefix, withDefaultOrigin } from './executionOrigin.js';

// Los scripts (warm-cache, top-up-clips...) también etiquetan sus logs con su origen.
installOriginLogPrefix();
import { markYouTubeQuotaExhausted, reserveYouTubeQuota } from '../security/youtubeQuota.js';
import {
  getSearchRegionCode,
  getSubtitleLanguageRank,
  getSubtitleVariants,
  getYtDlpSubtitlePatterns,
  isExcludedLanguageVariant,
  isLanguageMatch,
  isVideoLanguageAccepted,
  needsChannelCountry
} from './languagePolicy.js';
import { getWordVariants } from './wordVariants.js';
import { getSearchPhrases, PHRASES_PER_ROUND } from './searchPhrases.js';
import { getQdrantConfig, getVideoPointId as getTranscriptPointId, qdrantRequest } from './qdrantClient.js';
import { getBannedVideoIds, withoutBannedClips } from './bannedVideos.js';
import { getChannelLibrary, saveLibraryVideo } from './channelLibrary.js';
import { getBlockedChannels, isChannelBlocked, withoutBlockedChannelClips } from './blockedChannels.js';
import { CLIPS_PER_WORD, clipsOverlap } from './clipTopUp.js';

const execFile = promisify(execFileCallback);
const TRANSCRIPT_TIMEOUT_MS = 60_000;
const LIBRARY_TRANSCRIPT_TIMEOUT_MS = 10_000;
const TRANSCRIPT_REQUEST_INTERVAL_MS = 1_200;
const DEVELOPMENT_RATE_LIMIT_BASE_MS = 30_000;
const DEVELOPMENT_RATE_LIMIT_MAX_MS = 60_000;
const PRODUCTION_RATE_LIMIT_COOLDOWN_MS = 15 * 60 * 1000;

const SEARCH_RESULT_LIMIT = 50;
const CLIP_RESULT_LIMIT = CLIPS_PER_WORD;
// Clips como máximo por cada video de los canales preferidos (son videos largos).
const MAX_CLIPS_PER_CHANNEL_VIDEO = 2;
// Clips como máximo por video de la búsqueda normal (Qdrant/YouTube). Primero se usa un clip
// por video distinto; los segundos momentos solo rellenan si faltan videos.
const MAX_CLIPS_PER_SEARCH_VIDEO = 2;
// Separación mínima entre dos clips del mismo video, para que sean momentos distintos.
const MIN_SECONDS_BETWEEN_CLIPS = 20;
let transcriptRequestQueue = Promise.resolve();
let lastTranscriptRequestTime = 0;
let transcriptCircuitOpenUntil = 0;
let transcriptCircuitFailures = 0;
const inFlightTranscripts = new Map();

function resolveYtDlpPath() {
  const localBinary = [resolve('./bin/yt-dlp'), '/tmp/yt-dlp']
    .find((candidate) => existsSync(candidate));
  return localBinary || 'yt-dlp';
}

export async function fetchYouTubeJson(endpoint, params, apiKey) {
  // Tope diario global (ver security/youtubeQuota.js): lanza 429 antes de gastar la cuota.
  reserveYouTubeQuota(endpoint);
  const searchParams = new URLSearchParams({ ...params, key: apiKey });
  const response = await fetch(`${endpoint}?${searchParams}`);
  const data = await response.json().catch(() => null);

  if (!response.ok || data?.error) {
    const reasons = (data?.error?.errors || []).map(({ reason }) => reason);
    if (reasons.some((reason) => reason === 'quotaExceeded' || reason === 'dailyLimitExceeded')) markYouTubeQuotaExhausted();
    const error = new Error(data?.error?.message || `YouTube request failed (${response.status}).`);
    error.status = response.status === 403 ? 502 : response.status;
    throw error;
  }
  return data;
}

function isNativeVideo(snippet, lang) {
  // Se acepta si declara "pt" o "pt-BR" aunque también figure "pt-PT". Si solo está etiquetado
  // "pt-PT" y sin idioma de audio, decide el país del canal (ver languagePolicy.js).
  return isVideoLanguageAccepted({
    defaultLanguage: snippet?.defaultLanguage,
    defaultAudioLanguage: snippet?.defaultAudioLanguage,
    channelCountry: snippet?.channelCountry
  }, lang);
}

// Sin tildes. Se vuelve a componer (NFC) para que las sílabas coreanas queden enteras.
function normalizeSearchText(value) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').normalize('NFC');
}

function normalizeWord(value) {
  return normalizeSearchText(value).toLocaleLowerCase();
}

function areWordVariantsEquivalent(left, right) {
  const normalizedLeft = normalizeWord(left);
  const normalizedRight = normalizeWord(right);
  return normalizedLeft === normalizedRight
    || (normalizedLeft.endsWith('s') && normalizedLeft.slice(0, -1) === normalizedRight)
    || (normalizedRight.endsWith('s') && normalizedRight.slice(0, -1) === normalizedLeft);
}

// Coincidencia de palabra completa sin recortar raíces: la forma tal cual o con una -s final.
// (Antes se quitaba la -s final, lo que hacía coincidir "is" con "i" o "mas" con "ma".)
// Coreano (hangul): la forma al inicio de una palabra, con cualquier partícula o terminación
// pegada detrás ("사랑" coincide con "사랑을"), porque casi nunca aparece sola.
export function createFormsRegex(forms) {
  const alternatives = [...new Set(forms.map((form) => normalizeWord(form.trim())).filter(Boolean))]
    .sort((left, right) => right.length - left.length)
    .map((form) => {
      const escaped = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
      return containsHangul(form) ? escaped : `${escaped}s?(?![\\p{L}\\p{N}_])`;
    });
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives.join('|')})`, 'iu');
}

/**
 * Buscador de la palabra y sus variantes flexivas (máx. 3, ver wordVariants.js).
 * `exact` solo la palabra; `any` la palabra o cualquiera de sus variantes.
 */
function createWordMatcher(word, variants = []) {
  return {
    word,
    variants,
    forms: [word, ...variants],
    exact: createFormsRegex([word]),
    any: createFormsRegex([word, ...variants])
  };
}

function transcriptContainsWord(text, regex) {
  return regex.test(normalizeSearchText(text));
}

// Primero busca la palabra exacta; si no aparece, la primera línea con una variante.
function findWordMatch(transcript, matcher) {
  const exactIndex = transcript.findIndex((line) => transcriptContainsWord(line.text, matcher.exact));
  if (exactIndex !== -1) return { index: exactIndex, matchType: 'exact' };
  if (!matcher.variants.length) return { index: -1, matchType: null };
  const variantIndex = transcript.findIndex((line) => transcriptContainsWord(line.text, matcher.any));
  return { index: variantIndex, matchType: variantIndex === -1 ? null : 'variant' };
}

function annotateClip(clip, matcher, matchType) {
  return { ...clip, matchType, keywordForms: matcher.forms };
}

// Clips con la palabra exacta primero; dentro de cada grupo se mantiene el orden recibido.
function prioritizeExactMatches(clips) {
  return [
    ...clips.filter((clip) => clip.matchType !== 'variant'),
    ...clips.filter((clip) => clip.matchType === 'variant')
  ];
}

function shuffleClips(clips) {
  const shuffled = [...clips];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[randomIndex]] = [shuffled[randomIndex], shuffled[index]];
  }
  return shuffled;
}

function parseVttTimestamp(value) {
  return value.replace(',', '.').split(':').reduce(
    (seconds, part) => (seconds * 60) + Number(part),
    0
  ) * 1000;
}

function parseWebVtt(contents) {
  const lines = contents.replace(/^\uFEFF/, '').split(/\r?\n/);
  const segments = [];
  // Los subtítulos automáticos de YouTube repiten en cada cue la línea anterior.
  let previousCueLines = [];

  for (let index = 0; index < lines.length; index += 1) {
    const cue = lines[index].match(
      /^((?:\d{2,}:)?\d{2}:\d{2}[.,]\d{3})\s+-->\s+((?:\d{2,}:)?\d{2}:\d{2}[.,]\d{3})/
    );
    if (!cue) continue;

    const textLines = [];
    // Solo una línea vacía cierra la cue: YouTube empieza las automáticas con una línea de un espacio.
    while (index + 1 < lines.length && lines[index + 1] !== '') {
      textLines.push(lines[index + 1]);
      index += 1;
    }

    const offset = parseVttTimestamp(cue[1]);
    const end = parseVttTimestamp(cue[2]);
    const cueLines = textLines.map(cleanTranscriptText).filter(Boolean);
    if (!cueLines.length || end < offset) continue;

    const newLines = cueLines.filter((line) => !previousCueLines.includes(line));
    previousCueLines = cueLines;
    if (!newLines.length) {
      // Cue repetida: solo alarga la última línea mostrada.
      const last = segments[segments.length - 1];
      if (last) last.duration = Math.max(last.duration, end - last.offset);
      continue;
    }
    segments.push({ text: newLines.join(' '), offset, duration: end - offset });
  }

  return segments;
}

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}

function getCircuitOpenError() {
  const remainingMs = transcriptCircuitOpenUntil - Date.now();
  if (remainingMs <= 0) {
    transcriptCircuitOpenUntil = 0;
    return null;
  }

  const error = new Error(`YouTube está limitando temporalmente la obtención de subtítulos (HTTP 429). Vuelve a intentarlo en ${Math.ceil(remainingMs / 1000)} segundos.`);
  error.status = 429;
  error.retryAfterMs = remainingMs;
  return error;
}

function getRateLimitCooldownMs() {
  if (process.env.NODE_ENV === 'production') return PRODUCTION_RATE_LIMIT_COOLDOWN_MS;
  const multiplier = 2 ** Math.max(0, transcriptCircuitFailures - 1);
  return Math.min(DEVELOPMENT_RATE_LIMIT_BASE_MS * multiplier, DEVELOPMENT_RATE_LIMIT_MAX_MS);
}

function isRateLimitError(error) {
  const details = [error?.message, error?.stderr, error?.stdout]
    .filter(Boolean)
    .join(' ');
  return /\b429\b|too many requests|rate.?limit/i.test(details);
}

function scheduleTranscriptRequest(request) {
  const operation = transcriptRequestQueue.then(async () => {
    const circuitError = getCircuitOpenError();
    if (circuitError) throw circuitError;

    const waitMs = TRANSCRIPT_REQUEST_INTERVAL_MS - (Date.now() - lastTranscriptRequestTime);
    if (waitMs > 0) await delay(waitMs);

    const delayedCircuitError = getCircuitOpenError();
    if (delayedCircuitError) throw delayedCircuitError;
    lastTranscriptRequestTime = Date.now();
    return request();
  });
  transcriptRequestQueue = operation.catch(() => {});
  return operation;
}

async function downloadTranscript(videoId, language) {
  const directory = await mkdtemp(join(tmpdir(), 'cliplex-yt-dlp-'));
  const outputTemplate = join(directory, '%(id)s.%(ext)s');
  const subtitleLanguages = getYtDlpSubtitlePatterns(language);

  try {
    // Respaldo: por el proxy residencial (PROXY_URL) y solo subtítulos, sin video ni audio.
    await execFile(resolveYtDlpPath(), getYtDlpSubtitleArgs({
      videoId,
      subtitleLanguages,
      outputTemplate
    }), { timeout: TRANSCRIPT_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 });

    // Archivos `${videoId}.${idioma}.vtt`: se elige el de mayor preferencia (pt-BR antes que pt).
    const subtitleFile = (await readdir(directory))
      .filter((file) => file.startsWith(`${videoId}.`) && file.endsWith('.vtt'))
      .map((file) => {
        const fileLanguage = file.slice(videoId.length + 1, -'.vtt'.length);
        return { file, fileLanguage, rank: getSubtitleLanguageRank(fileLanguage, language) };
      })
      .filter(({ rank }) => rank !== null)
      .sort((left, right) => left.rank - right.rank || left.file.localeCompare(right.file))[0];
    const transcript = subtitleFile
      ? normalizeTranscriptSegments(parseWebVtt(await readFile(join(directory, subtitleFile.file), 'utf8')))
      : null;
    if (!transcript) throw new Error(`yt-dlp no encontró subtítulos en ${language} para ${videoId}.`);
    transcriptCircuitFailures = 0;
    console.info(`[yt-dlp] ${videoId}: transcripción recuperada en ${subtitleFile.fileLanguage} (${transcript.length} segmentos).`);
    return { transcript, language: subtitleFile.fileLanguage.replace(/-orig$/, '') };
  } catch (error) {
    const detail = error.stderr?.toString().trim() || error.message;
    const rateLimited = isRateLimitError(error);
    if (rateLimited) {
      transcriptCircuitFailures += 1;
      const cooldownMs = getRateLimitCooldownMs();
      transcriptCircuitOpenUntil = Date.now() + cooldownMs;
      console.warn(`[yt-dlp] Circuit breaker abierto durante ${cooldownMs / 1000}s tras recibir un 429.`);
    }
    const wrappedError = new Error(
      `yt-dlp no pudo obtener la transcripción de ${videoId}: ${detail}`,
      { cause: error }
    );
    if (rateLimited) {
      wrappedError.status = 429;
      wrappedError.retryAfterMs = transcriptCircuitOpenUntil - Date.now();
    }
    throw wrappedError;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function requestTranscript(videoId, language) {
  const key = `${language}:${videoId}`;
  const existingRequest = inFlightTranscripts.get(key);
  if (existingRequest) return existingRequest;

  const request = (async () => {
    const circuitError = getCircuitOpenError();
    if (circuitError) throw circuitError;

    try {
      // Coincidencia exacta de pista: 'pt-BR' y luego 'pt'; nunca 'pt-PT'.
      for (const variant of getSubtitleVariants(language)) {
        try {
          // Intento directo (sin proxy) para no gastar tráfico del proxy residencial.
          const transcript = normalizeLibraryTranscript(
            await fetchTranscriptFromLibrary(videoId, {
              lang: variant,
              fetch: (input, options) => fetch(input, {
                ...options,
                signal: AbortSignal.timeout(LIBRARY_TRANSCRIPT_TIMEOUT_MS)
              })
            })
          );
          if (transcript) {
            transcriptCircuitFailures = 0;
            console.info(`[youtube-transcript] ${videoId}: subtítulos disponibles en ${variant} (${transcript.length} segmentos).`);
            return { transcript, language: variant };
          }
          console.info(`[youtube-transcript] ${videoId}: sin segmentos en ${variant}; pruebo la siguiente variante.`);
        } catch (error) {
          console.info(`[youtube-transcript] ${videoId}: ${variant} no disponible (${error.message}).`);
        }
      }
      console.warn(`[youtube-transcript] ${videoId}: ninguna variante de ${language} devolvió subtítulos; paso a yt-dlp.`);
    } catch (error) {
      console.warn(`[youtube-transcript] ${videoId}: fallo inesperado; paso a yt-dlp: ${error.message}`);
    }

    return scheduleTranscriptRequest(() => downloadTranscript(videoId, language));
  })();
  const trackedRequest = request.finally(() => {
    if (inFlightTranscripts.get(key) === trackedRequest) inFlightTranscripts.delete(key);
  });
  inFlightTranscripts.set(key, trackedRequest);
  return trackedRequest;
}

function normalizeTranscriptSegments(value) {
  const segments = Array.isArray(value)
    ? value
    : Array.isArray(value?.content)
      ? value.content
      : value?.segments;
  if (!Array.isArray(segments) || segments.length === 0) return null;

  const normalized = segments.map((segment) => {
    const offset = Number.isFinite(segment?.offset)
      ? segment.offset
      : Number.isFinite(segment?.start)
        ? segment.start * 1000
        : Number.isFinite(segment?.startMs)
          ? segment.startMs
          : NaN;
    const duration = Number.isFinite(segment?.duration)
      ? (Number.isFinite(segment?.offset) ? segment.duration : segment.duration * 1000)
      : Number.isFinite(segment?.durationMs)
        ? segment.durationMs
        : NaN;

    if (typeof segment?.text !== 'string' || !Number.isFinite(offset) || !Number.isFinite(duration)) {
      return null;
    }
    return { text: cleanTranscriptText(segment.text), offset, duration };
  });

  if (!normalized.every(Boolean)) return null;
  const cleaned = normalized
    .filter((segment) => segment.text)
    .sort((left, right) => left.offset - right.offset);
  return cleaned.length ? cleaned : null;
}

function roundSeconds(milliseconds) {
  return Math.round(milliseconds / 10) / 100;
}

// Segmentos de la transcripción que se ven dentro del intervalo del clip, con sus tiempos.
function getClipLines(transcript, startSec, endSec) {
  return transcript
    .filter((segment) => (
      segment.offset / 1000 < endSec && (segment.offset + segment.duration) / 1000 > startSec
    ))
    .map((segment) => ({
      text: segment.text,
      startSec: roundSeconds(segment.offset),
      endSec: roundSeconds(segment.offset + segment.duration)
    }));
}

// Intervalo del clip: frase anterior, la que contiene la palabra y la siguiente.
function getMatchWindow(transcript, matchIndex) {
  const context = transcript.slice(Math.max(0, matchIndex - 1), matchIndex + 2);
  const first = context[0];
  const last = context[context.length - 1];
  return {
    startSec: Math.max(0, Math.floor(first.offset / 1000)),
    endSec: Math.ceil((last.offset + last.duration) / 1000) + 1,
    targetSentence: context.map((segment) => segment.text).join(' ')
  };
}

function buildClip({ videoId, title, channelTitle, channelId }, transcript, window) {
  return {
    id: `${videoId}_${window.startSec}`,
    videoId,
    // Para reconocer canales vetados también en búsquedas ya guardadas.
    ...(channelId ? { channelId } : {}),
    ...(channelTitle ? { channelTitle } : {}),
    creator: `@${(channelTitle || 'youtube').replace(/\s+/g, '_').toLowerCase()}`,
    title: title || `Video de YouTube ${videoId}`,
    startSec: window.startSec,
    endSec: window.endSec,
    targetSentence: cleanTranscriptText(window.targetSentence),
    lines: getClipLines(transcript, window.startSec, window.endSec)
  };
}

function normalizeLibraryTranscript(value) {
  if (!Array.isArray(value) || value.length === 0) return null;
  const durations = value
    .map((segment) => segment?.duration)
    .filter((duration) => Number.isFinite(duration) && duration > 0)
    .sort((left, right) => left - right);
  if (durations.length === 0) return null;

  // youtube-transcript returns seconds for classic XML and milliseconds for srv3.
  const medianDuration = durations[Math.floor(durations.length / 2)];
  const multiplier = medianDuration < 100 ? 1000 : 1;
  return normalizeTranscriptSegments(value.map((segment) => ({
    text: segment.text,
    offset: segment.offset * multiplier,
    duration: segment.duration * multiplier
  })));
}

let qdrantCollectionReady;

async function ensureQdrantCollection(config) {
  if (!qdrantCollectionReady) {
    qdrantCollectionReady = (async () => {
      const collection = await qdrantRequest(config, '', { allowNotFound: true });
      if (collection) return;

      await qdrantRequest(config, '', {
        method: 'PUT',
        body: { vectors: { size: 1, distance: 'Dot' } },
        allowConflict: true
      });
    })().catch((error) => {
      qdrantCollectionReady = null;
      throw error;
    });
  }
  await qdrantCollectionReady;
}

async function getCachedTranscript(config, videoId) {
  const data = await qdrantRequest(config, '/points', {
    method: 'POST',
    body: {
      ids: [getTranscriptPointId(videoId)],
      with_payload: true,
      with_vector: false
    }
  });
  const payload = data?.result?.[0]?.payload;
  if (payload?.videoId !== videoId) return null;
  const transcript = normalizeTranscriptSegments(payload.transcript);
  if (!transcript) return null;
  return {
    transcript,
    matches: Array.isArray(payload.matches) ? payload.matches : [],
    transcriptLanguage: typeof payload.transcriptLanguage === 'string' ? payload.transcriptLanguage : undefined
  };
}

async function cacheTranscript(config, videoId, transcript, matches, metadata = {}) {
  await qdrantRequest(config, '/points?wait=true', {
    method: 'PUT',
    body: {
      points: [{
        id: getTranscriptPointId(videoId),
        vector: [1],
        payload: { videoId, transcript, matches, ...metadata }
      }]
    }
  });
}

function createCachedClip(payload, transcript, storedMatch, matcher) {
  const { index: matchIndex, matchType } = findWordMatch(transcript, matcher);
  const computedWindow = matchIndex === -1 ? null : getMatchWindow(transcript, matchIndex);
  const hasStoredWindow = Number.isFinite(storedMatch?.startSec) && Number.isFinite(storedMatch?.endSec);
  const window = hasStoredWindow
    ? {
        startSec: storedMatch.startSec,
        endSec: storedMatch.endSec,
        targetSentence: storedMatch.targetSentence || computedWindow?.targetSentence || ''
      }
    : computedWindow;
  if (!window) return null;

  return annotateClip(
    buildClip(payload, transcript, window),
    matcher,
    storedMatch?.matchType || matchType || 'exact'
  );
}

// Decide si un punto de Qdrant produce un clip para la palabra e idioma.
// `message` se usa para los logs de diagnóstico.
function evaluateCachedPoint(point, word, lang, matcher) {
  const payload = point.payload || {};
  if (typeof payload.videoId !== 'string') {
    return { status: 'invalid', message: `punto ${point.id}: descartado para "${word}"; falta videoId.` };
  }
  const transcript = normalizeTranscriptSegments(payload.transcript);
  if (!transcript) {
    return { status: 'invalid', message: `${payload.videoId}: descartada; no hay segmentos válidos para "${word}".` };
  }

  const matches = Array.isArray(payload.matches) ? payload.matches : [];
  const hasWordMatch = matches.some((match) => (
    areWordVariantsEquivalent(match.word || '', word)
    && typeof match.language === 'string'
    && match.language.split(/[-_]/)[0].toLowerCase() === lang.split(/[-_]/)[0].toLowerCase()
  ));
  const containsWord = transcript.some((line) => transcriptContainsWord(line.text, matcher.any));

  // Compatibilidad: los puntos antiguos guardan solo `language: 'pt'` y se aceptan.
  // Los nuevos guardan además la pista real (`transcriptLanguage`) y se rechaza pt-PT.
  if (
    isExcludedLanguageVariant(payload.transcriptLanguage, lang)
    || isExcludedLanguageVariant(payload.language, lang)
  ) {
    return {
      status: 'excluded',
      payload,
      relatedToWord: hasWordMatch || containsWord,
      message: `${payload.videoId}: descartada para "${word}"; variante excluida (${payload.transcriptLanguage || payload.language}).`
    };
  }

  const storedMatch = matches.find((match) => (
    areWordVariantsEquivalent(match.word || '', word)
    && isLanguageMatch(match.language, lang)
  ));
  const hasKnownLanguage = typeof payload.language === 'string'
    || matches.some((match) => typeof match.language === 'string');
  const hasLanguage = isLanguageMatch(payload.language, lang)
    || matches.some((match) => isLanguageMatch(match.language, lang))
    || !hasKnownLanguage;
  if (!storedMatch && !hasLanguage) {
    return {
      status: 'incompatible',
      payload,
      relatedToWord: hasWordMatch,
      message: `${payload.videoId}: descartada para "${word}"; idioma guardado incompatible con ${lang}.`
    };
  }

  const clip = createCachedClip(payload, transcript, storedMatch, matcher);
  return clip
    ? { status: 'clip', clip, transcript, payload, relatedToWord: true, message: `${payload.videoId}: clip recuperado para "${word}" desde Qdrant.` }
    : { status: 'no-match', payload, relatedToWord: hasWordMatch, message: `${payload.videoId}: transcripción guardada sin coincidencia para "${word}".` };
}

async function scrollQdrantPoints(config, onPage, { withPayload = true } = {}) {
  let offset;
  do {
    const data = await qdrantRequest(config, '/points/scroll', {
      method: 'POST',
      body: {
        limit: 100,
        with_payload: withPayload,
        with_vector: false,
        ...(offset === undefined ? {} : { offset })
      }
    });
    const shouldStop = onPage(data?.result?.points || []);
    offset = data?.result?.next_page_offset;
    if (shouldStop) break;
  } while (offset !== undefined && offset !== null);
}

// Otros momentos de la palabra en el mismo video (además de `primary`): sin solaparse, a más de
// MIN_SECONDS_BETWEEN_CLIPS y con una frase distinta. Hasta `count`.
function getAdditionalClipsFromTranscript(source, transcript, matcher, primary, count) {
  if (count <= 0) return [];
  const { indexes, matchType } = findAllWordMatches(transcript, matcher);
  const taken = [primary];
  const extra = [];
  for (const index of indexes) {
    const window = getMatchWindow(transcript, index);
    const tooClose = taken.some((clip) => (
      window.startSec < clip.endSec + MIN_SECONDS_BETWEEN_CLIPS
      && clip.startSec < window.endSec + MIN_SECONDS_BETWEEN_CLIPS
    ));
    const sameSentence = taken.some((clip) => normalizeWord(clip.targetSentence || '').includes(normalizeWord(transcript[index].text)));
    if (tooClose || sameSentence) continue;
    const clip = annotateClip(buildClip(source, transcript, window), matcher, matchType);
    taken.push(clip);
    extra.push(clip);
    if (extra.length >= count) break;
  }
  return extra;
}

/**
 * Clips de la palabra en las transcripciones guardadas en Qdrant (de cualquier búsqueda).
 * Devuelve { clips, extraClips }: `clips`, un clip por video distinto (como mucho `limit`);
 * `extraClips`, si `maxPerVideo` > 1, otros momentos de los videos recorridos, para rellenar
 * después sin volver a recorrer Qdrant.
 */
async function findCachedClipsForWord(word, lang, matcher = createWordMatcher(word), bannedIds = new Set(), { limit = CLIP_RESULT_LIMIT, maxPerVideo = 1 } = {}) {
  const config = getQdrantConfig();
  await ensureQdrantCollection(config);
  const clips = new Map();
  const extraClips = [];
  // Una línea por transcripción recorrida (cientos por búsqueda): solo con LOG_CACHE_POINTS=1.
  const logPoints = process.env.LOG_CACHE_POINTS === '1';
  const counts = { clip: 0, 'no-match': 0, other: 0 };

  await scrollQdrantPoints(config, (points) => {
    for (const point of points) {
      if (bannedIds.has(point.payload?.videoId) || bannedIds.blocksChannel?.(point.payload)) continue;
      const result = evaluateCachedPoint(point, word, lang, matcher);
      counts[result.status in counts ? result.status : 'other'] += 1;
      if (logPoints) console.info(`[Transcript cache] ${result.message}`);
      if (!result.clip) continue;
      clips.set(`${result.clip.videoId}:${result.clip.startSec}`, result.clip);
      if (maxPerVideo > 1) {
        extraClips.push(...getAdditionalClipsFromTranscript(result.payload, result.transcript, matcher, result.clip, maxPerVideo - 1));
      }
      // Con `limit` videos distintos ya no hacen falta segundos momentos.
      if (clips.size >= limit) return true;
    }
    return false;
  });

  console.info(
    `[Diagnóstico caché] palabra="${word}" idioma=${lang} videos=${clips.size} momentosExtra=${extraClips.length} límite=${limit} `
    + `(transcripciones revisadas: ${counts.clip} con clip, ${counts['no-match']} sin coincidencia, ${counts.other} descartadas).`
  );
  return {
    clips: prioritizeExactMatches(shuffleClips([...clips.values()])).slice(0, limit),
    extraClips: prioritizeExactMatches(shuffleClips(extraClips))
  };
}

/**
 * Borra de Qdrant los videos relacionados con una palabra e idioma: los que producen clips
 * para ella, los que tienen un intervalo guardado para ella y las transcripciones excluidas
 * (p. ej. pt-PT) que la contienen. Se borra el punto completo (transcripción + intervalos),
 * porque con solo quitar el intervalo la misma transcripción volvería a generar el clip.
 */
export async function purgeCachedWord(word, lang, { dryRun = false } = {}) {
  const config = getQdrantConfig();
  await ensureQdrantCollection(config);
  // Mismas formas que la búsqueda: se borran los videos que darían clips por una variante.
  const { variants } = await getWordVariants(word, lang);
  const matcher = createWordMatcher(word, variants);
  const selected = [];

  await scrollQdrantPoints(config, (points) => {
    for (const point of points) {
      const result = evaluateCachedPoint(point, word, lang, matcher);
      if (!result.relatedToWord) continue;
      const otherWords = (result.payload.matches || [])
        .filter((match) => !areWordVariantsEquivalent(match.word || '', word))
        .map((match) => `${match.word}(${match.language})`);
      selected.push({
        id: point.id,
        videoId: result.payload.videoId,
        title: result.payload.title || '',
        transcriptLanguage: result.payload.transcriptLanguage || result.payload.language || 'desconocido',
        reason: result.status,
        otherWords
      });
    }
    return false;
  });

  if (!dryRun) {
    for (let index = 0; index < selected.length; index += 100) {
      await qdrantRequest(config, '/points/delete?wait=true', {
        method: 'POST',
        body: { points: selected.slice(index, index + 100).map(({ id }) => id) }
      });
    }
  }
  return selected;
}

/**
 * Palabras que tienen clips guardados en Qdrant: [{ word, lang }] (sin duplicados).
 * Las usa `npm run refresh-videos` cuando no se le pasan palabras.
 */
export async function listCachedWords() {
  const config = getQdrantConfig();
  await ensureQdrantCollection(config);
  const words = new Map();
  await scrollQdrantPoints(config, (points) => {
    for (const point of points) {
      for (const match of Array.isArray(point.payload?.matches) ? point.payload.matches : []) {
        if (typeof match?.word !== 'string' || typeof match?.language !== 'string' || !match.word.trim()) continue;
        const lang = match.language.split(/[-_]/)[0].toLowerCase();
        const word = match.word.trim().toLocaleLowerCase();
        words.set(`${lang}:${word}`, { word, lang });
      }
    }
    return false;
  });
  return [...words.values()].sort((a, b) => a.lang.localeCompare(b.lang) || a.word.localeCompare(b.word));
}

/**
 * Palabras de un idioma con videos guardados en Qdrant: [{ word, clips }], donde `clips` es
 * cuántos videos tienen un fragmento guardado para la palabra. No descarga las transcripciones.
 * Qdrant sobrevive a los redeploys; la caché de búsquedas del servidor no.
 */
export async function listCachedWordCounts(lang, { isExcluded = () => false } = {}) {
  const config = getQdrantConfig();
  await ensureQdrantCollection(config);
  const counts = new Map();
  await scrollQdrantPoints(config, (points) => {
    for (const point of points) {
      const payload = point.payload || {};
      if (typeof payload.videoId !== 'string' || isExcluded(payload)) continue;
      if (isExcludedLanguageVariant(payload.transcriptLanguage, lang) || isExcludedLanguageVariant(payload.language, lang)) continue;
      const words = new Set();
      for (const match of Array.isArray(payload.matches) ? payload.matches : []) {
        if (typeof match?.word !== 'string' || !match.word.trim() || !isLanguageMatch(match.language, lang)) continue;
        words.add(match.word.trim().toLocaleLowerCase());
      }
      words.forEach((word) => counts.set(word, (counts.get(word) || 0) + 1));
    }
    return false;
  }, { withPayload: { exclude: ['transcript'] } });
  return [...counts].map(([word, clips]) => ({ word, clips }));
}

async function getCachedFallback(word, lang, matcher, bannedIds, options) {
  try {
    return await findCachedClipsForWord(word, lang, matcher, bannedIds, options);
  } catch (error) {
    console.warn(`[Transcript cache] No se pudo buscar respaldo para "${word}": ${error.message}`);
    return { clips: [], extraClips: [] };
  }
}

async function fetchVideoDetails(videoIds, apiKey) {
  const details = new Map();
  for (let index = 0; index < videoIds.length; index += 50) {
    const batch = videoIds.slice(index, index + 50);
    const data = await fetchYouTubeJson(
      'https://www.googleapis.com/youtube/v3/videos',
      {
        part: 'snippet',
        id: batch.join(','),
        fields: 'items(id,snippet(channelId,defaultLanguage,defaultAudioLanguage))'
      },
      apiKey
    );
    (data.items || []).forEach((video) => details.set(video.id, video.snippet || {}));
  }
  return details;
}

// País de cada canal (channels.list: 1 unidad de cuota por cada 50 canales).
async function fetchChannelCountries(channelIds, apiKey) {
  const countries = new Map();
  const ids = [...new Set(channelIds.filter(Boolean))];
  for (let index = 0; index < ids.length; index += 50) {
    const data = await fetchYouTubeJson(
      'https://www.googleapis.com/youtube/v3/channels',
      { part: 'snippet', id: ids.slice(index, index + 50).join(','), fields: 'items(id,snippet(country))' },
      apiKey
    );
    (data.items || []).forEach((channel) => countries.set(channel.id, channel.snippet?.country || ''));
  }
  return countries;
}

// Detalles de idioma de los candidatos y, solo para los que lo necesitan (etiquetados con una
// variante excluida y sin audio declarado), el país de su canal. Después filtra.
async function selectEligibleCandidates(candidates, apiKey, lang, word, source, bannedIds) {
  const videoDetails = await fetchVideoDetails(candidates.map((item) => item.id?.videoId).filter(Boolean), apiKey);
  const channelIds = candidates
    .filter((item) => needsChannelCountry({ ...item.snippet, ...videoDetails.get(item.id?.videoId) }, lang))
    .map((item) => videoDetails.get(item.id?.videoId)?.channelId || item.snippet?.channelId);
  let channelCountries = new Map();
  if (channelIds.length) {
    try {
      channelCountries = await fetchChannelCountries(channelIds, apiKey);
    } catch (error) {
      // Sin países no se puede verificar: esos candidatos se descartan (criterio anterior).
      console.warn(`[YouTube API] "${word}": no se pudo consultar el país de ${channelIds.length} canales (${error.message}).`);
      channelCountries = null;
    }
  }
  return filterEligibleCandidates(candidates, videoDetails, lang, word, source, bannedIds, channelCountries);
}

function filterEligibleCandidates(candidates, videoDetails, lang, word, source, bannedIds = new Set(), channelCountries = new Map()) {
  let languageMismatchCount = 0;
  let missingVideoIdCount = 0;
  let bannedCount = 0;
  const eligible = [];

  candidates.forEach((item) => {
    const videoId = item.id?.videoId;
    if (!videoId) {
      missingVideoIdCount += 1;
      console.info(`[YouTube API] ${source}: se descarta un resultado sin videoId para "${word}".`);
      return;
    }
    // Videos eliminados por el usuario: prohibidos para siempre (ni transcripción ni caché).
    // Canales vetados (server/config/blockedChannels.js).
    if (bannedIds.has(videoId) || bannedIds.blocksChannel?.(item.snippet)) {
      bannedCount += 1;
      return;
    }

    const details = videoDetails.get(videoId) || {};
    const snippet = {
      ...item.snippet,
      defaultLanguage: details.defaultLanguage || item.snippet.defaultLanguage,
      defaultAudioLanguage: details.defaultAudioLanguage || item.snippet.defaultAudioLanguage
    };
    const channelId = details.channelId || item.snippet?.channelId;
    // null = no se pudo consultar el país (se rechaza si hacía falta); '' = canal sin país.
    snippet.channelCountry = channelCountries === null ? null : channelCountries.get(channelId) ?? '';
    const declaredLanguages = [snippet.defaultLanguage, snippet.defaultAudioLanguage]
      .filter(Boolean)
      .join(', ') || 'desconocido';
    const countryNote = needsChannelCountry(snippet, lang)
      ? ` (canal: ${snippet.channelCountry === null ? 'país no consultado' : snippet.channelCountry || 'sin país'})`
      : '';
    console.info(`[YouTube API] ${videoId} (${snippet.title || 'sin título'}): idioma declarado ${declaredLanguages}${countryNote}; esperado ${lang}.`);

    if (!isNativeVideo(snippet, lang)) {
      languageMismatchCount += 1;
      console.info(`[YouTube API] ${videoId}: descartado por no coincidir con ${lang}.`);
      return;
    }

    console.info(`[YouTube API] ${videoId}: candidato aceptado para extraer subtítulos.`);
    eligible.push({ videoId, snippet });
  });

  console.info(
    `[Diagnóstico candidatos] palabra="${word}" idioma=${lang} fuente="${source}" `
    + `total=${candidates.length} aptos=${eligible.length} `
    + `idiomaRechazado=${languageMismatchCount} sinVideoId=${missingVideoIdCount} prohibidos=${bannedCount}.`
  );

  return { eligible, languageMismatchCount };
}

/**
 * Busca en YouTube. `round`: 0 = búsquedas básicas + primeras frases en contexto; después alterna:
 * impares = solo frases (un grupo distinto cada vez); pares = solo las básicas. Devuelve { clips, extraClips, incomplete }:
 * `incomplete` si algún fallo (429, cuota, subtítulos) dejó la búsqueda a medias; los errores que
 * lanza llevan la misma marca.
 */
async function findLiveClipsForWord(word, lang = 'en', matcher = createWordMatcher(word), bannedIds = new Set(), { limit = CLIP_RESULT_LIMIT, round = 0 } = {}) {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    const error = new Error('Falta YOUTUBE_API_KEY en cliplex/.env.');
    error.status = 503;
    throw error;
  }

  // YouTube está limitando los subtítulos: buscar ahora gastaría cuota sin poder leer los videos
  // (los que ya están en Qdrant se han revisado antes).
  const circuitOpenError = getCircuitOpenError();
  if (circuitOpenError) throw circuitOpenError;

  const relevanceLanguage = lang.trim().replace(/_/g, '-').split('-')[0];
  // Portugués: resultados de Brasil (regionCode=BR).
  const regionCode = getSearchRegionCode(relevanceLanguage);
  const regionParams = regionCode ? { regionCode } : {};
  console.info(`[Diagnóstico búsqueda] inicio palabra="${word}" idiomaObjetivo=${relevanceLanguage} región=${regionCode || '-'}.`);
  const runBase = round % 2 === 0;
  const searchData = !runBase ? { items: [] } : await fetchYouTubeJson(
    'https://www.googleapis.com/youtube/v3/search',
    {
      part: 'snippet',
      type: 'video',
      videoCaption: 'closedCaption',
      relevanceLanguage,
      ...regionParams,
      maxResults: String(SEARCH_RESULT_LIMIT),
      q: word
    },
    apiKey
  );
  let candidates = Array.isArray(searchData.items) ? searchData.items : [];
  const seenCandidateIds = new Set(candidates.map((item) => item.id?.videoId).filter(Boolean));
  const initialCandidateCount = candidates.length;
  console.info(`[YouTube API] "${word}" (${relevanceLanguage}): búsqueda con captions devolvió ${candidates.length} candidatos.`);
  console.info(`[Diagnóstico búsqueda] palabra="${word}" idioma=${relevanceLanguage} poolInicial=${initialCandidateCount} IDsÚnicos=${seenCandidateIds.size}.`);

  const initialFilter = await selectEligibleCandidates(
    candidates,
    apiKey,
    relevanceLanguage,
    word,
    'búsqueda con captions',
    bannedIds
  );
  const eligibleCandidates = [...initialFilter.eligible];
  let languageMismatchCount = initialFilter.languageMismatchCount;
  let expandedCandidateCount = 0;
  let expandedUniqueCandidateCount = 0;

  // Búsqueda sin filtro de captions (incluye subtítulos automáticos). Se guarda su siguiente
  // página por si, tras procesar todo, siguen faltando clips.
  let expandedNextPageToken = null;
  const expandedSearchParams = {
    part: 'snippet',
    type: 'video',
    relevanceLanguage,
    ...regionParams,
    maxResults: String(SEARCH_RESULT_LIMIT),
    q: word
  };
  if (runBase && eligibleCandidates.length < limit) {
    console.info(`[YouTube API] "${word}": solo ${eligibleCandidates.length} candidatos aptos; amplío pool sin filtro de captions para incluir videos con subtítulos automáticos.`);
    const expandedSearch = await fetchYouTubeJson(
      'https://www.googleapis.com/youtube/v3/search',
      expandedSearchParams,
      apiKey
    );
    expandedNextPageToken = expandedSearch.nextPageToken || null;
    const expandedResults = Array.isArray(expandedSearch.items) ? expandedSearch.items : [];
    expandedCandidateCount = expandedResults.length;
    const expandedCandidates = expandedResults
      .filter((item) => item.id?.videoId && !seenCandidateIds.has(item.id.videoId));
    expandedUniqueCandidateCount = expandedCandidates.length;
    const duplicateOrInvalidCount = expandedCandidateCount - expandedUniqueCandidateCount;
    expandedCandidates.forEach((item) => seenCandidateIds.add(item.id.videoId));
    console.info(`[YouTube API] "${word}": búsqueda ampliada devolvió ${expandedCandidateCount}; añadió ${expandedCandidates.length} IDs únicos (${duplicateOrInvalidCount} duplicados/sin ID).`);

    if (expandedCandidates.length) {
      candidates = [...candidates, ...expandedCandidates];
      const expandedFilter = await selectEligibleCandidates(
        expandedCandidates,
        apiKey,
        relevanceLanguage,
        word,
        'búsqueda ampliada',
        bannedIds
      );
      eligibleCandidates.push(...expandedFilter.eligible);
      languageMismatchCount += expandedFilter.languageMismatchCount;
    }
  }

  console.info(`[YouTube API] "${word}": pool final de ${candidates.length}; ${eligibleCandidates.length} videos aptos tras filtrar idioma.`);
  const matchedClips = [];
  // Otros momentos de los videos aprobados (de la transcripción ya descargada).
  const extraClips = [];
  let transcriptAttempts = 0;
  let transcriptFailures = 0;
  let transcriptSuccesses = 0;
  let wordMismatchCount = 0;
  let skippedAtLimitCount = 0;
  let rateLimited = false;
  let variantCandidateCount = 0;
  let searchFailed = false;
  const qdrantConfig = getQdrantConfig();
  let qdrantAvailable = Boolean(qdrantConfig);
  if (qdrantConfig) {
    try {
      await ensureQdrantCollection(qdrantConfig);
    } catch (error) {
      qdrantAvailable = false;
      console.warn(`[Transcript cache] Qdrant no disponible: ${error.message}`);
    }
  }
  async function processCandidates(candidateList) {
    for (let candidateIndex = 0; candidateIndex < candidateList.length; candidateIndex += 1) {
      const { videoId, snippet } = candidateList[candidateIndex];
      if (matchedClips.length >= limit) {
        skippedAtLimitCount += candidateList.length - candidateIndex;
        for (const remaining of candidateList.slice(candidateIndex)) {
          console.info(`[Diagnóstico video] ${remaining.videoId}: omitido; ya se alcanzó el límite de ${limit} clips para "${word}".`);
        }
        break;
      }

      console.info(`[Clip] ${videoId} (${snippet.title || 'sin título'}): inicio de evaluación para "${word}" en ${relevanceLanguage}.`);
      try {
        transcriptAttempts += 1;
        let cachedTranscript = null;
        if (qdrantAvailable) {
          try {
            cachedTranscript = await getCachedTranscript(qdrantConfig, videoId);
          } catch (error) {
            console.warn(`[Transcript cache] No se pudo consultar ${videoId}: ${error.message}`);
            qdrantAvailable = false;
          }
        }

        if (isExcludedLanguageVariant(cachedTranscript?.transcriptLanguage, lang)) cachedTranscript = null;
        let transcript = cachedTranscript?.transcript;
        let matches = cachedTranscript?.matches || [];
        let transcriptLanguage = cachedTranscript?.transcriptLanguage;
        if (transcript) {
          console.info(`[Transcript cache] ${videoId}: HIT, ${transcript.length} segmentos disponibles.`);
        } else {
          console.info(`[Transcript cache] ${videoId}: MISS${qdrantAvailable ? '' : ' (Qdrant no disponible)'}; pruebo youtube-transcript y luego yt-dlp.`);
          ({ transcript, language: transcriptLanguage } = await requestTranscript(videoId, lang));
          if (transcript && qdrantAvailable) {
            try {
              await cacheTranscript(qdrantConfig, videoId, transcript, matches, {
                language: lang,
                transcriptLanguage,
                title: snippet.title,
                channelTitle: snippet.channelTitle,
                channelId: snippet.channelId
              });
              console.info(`[Transcript cache] SAVED ${videoId}`);
            } catch (error) {
              console.warn(`[Transcript cache] No se pudo guardar ${videoId}: ${error.message}`);
            }
          }
        }
        if (!transcript) throw new Error(`No transcript is available for ${videoId}.`);
        transcriptSuccesses += 1;
        const { index: matchIndex, matchType } = findWordMatch(transcript, matcher);
        if (matchIndex === -1) {
          wordMismatchCount += 1;
          console.info(`[Clip] ${videoId}: descartado; la transcripción existe pero no contiene ${matcher.forms.map((form) => `"${form}"`).join(' / ')} como palabra completa.`);
          console.info(`[Diagnóstico video] ${videoId}: RECHAZADO; motivo=palabra_no_encontrada; idioma=${relevanceLanguage}.`);
          continue;
        }

        const clip = annotateClip(
          buildClip(
            { videoId, title: snippet.title, channelTitle: snippet.channelTitle, channelId: snippet.channelId },
            transcript,
            getMatchWindow(transcript, matchIndex)
          ),
          matcher,
          matchType
        );
        const { startSec, endSec, targetSentence: fullSentence } = clip;
        matchedClips.push(clip);
        extraClips.push(...getAdditionalClipsFromTranscript(
          { videoId, title: snippet.title, channelTitle: snippet.channelTitle, channelId: snippet.channelId },
          transcript,
          matcher,
          clip,
          MAX_CLIPS_PER_SEARCH_VIDEO - 1
        ));
        console.info(`[Clip] ${videoId}: clip recuperado para "${word}" (${matchType}) en ${startSec}s-${endSec}s.`);
        console.info(`[Diagnóstico video] ${videoId}: APROBADO; motivo=coincidencia_en_transcripción; idioma=${relevanceLanguage}; intervalo=${startSec}-${endSec}s.`);

        if (qdrantAvailable) {
          const match = {
            word: word.toLocaleLowerCase(),
            language: lang,
            startSec,
            endSec,
            targetSentence: fullSentence,
            matchType
          };
          const matchKey = `${match.language}:${match.word}`;
          const updatedMatches = [
            ...matches.filter((existing) => (
              `${existing.language}:${existing.word}` !== matchKey
            )),
            match
          ];
          try {
            await cacheTranscript(qdrantConfig, videoId, transcript, updatedMatches, {
              language: lang,
              ...(transcriptLanguage ? { transcriptLanguage } : {}),
              title: snippet.title,
              channelTitle: snippet.channelTitle,
              channelId: snippet.channelId
            });
            console.info(`[Transcript cache] Intervalo guardado ${videoId} (${match.word})`);
          } catch (error) {
            console.warn(`[Transcript cache] No se pudo guardar el intervalo de ${videoId}: ${error.message}`);
          }
        }
      } catch (error) {
        transcriptFailures += 1;
        console.warn(`[Clip] ${videoId}: descartado para "${word}"; falló la recuperación de subtítulos: ${error.message}`);
        console.info(`[Diagnóstico video] ${videoId}: RECHAZADO; motivo=error_de_subtítulos; idioma=${relevanceLanguage}; error=${error.message}.`);
        if (error.status === 429) {
          rateLimited = true;
          break;
        }
      }
    }
  }

  await processCandidates(eligibleCandidates);

  // Búsqueda extra (100 unidades de cuota): procesa solo los videos que aún no habían salido y
  // devuelve cuántos eran. Si falla, la búsqueda sigue con lo demás.
  async function searchMore(params, source) {
    console.info(`[YouTube API] "${word}": ${matchedClips.length}/${limit} clips; ${source}${params.q === word ? '' : ` "${params.q}"`}.`);
    try {
      const data = await fetchYouTubeJson('https://www.googleapis.com/youtube/v3/search', params, apiKey);
      const fresh = (Array.isArray(data.items) ? data.items : [])
        .filter((item) => item.id?.videoId && !seenCandidateIds.has(item.id.videoId));
      fresh.forEach((item) => seenCandidateIds.add(item.id.videoId));
      if (fresh.length) {
        candidates = [...candidates, ...fresh];
        const filter = await selectEligibleCandidates(fresh, apiKey, relevanceLanguage, word, source, bannedIds);
        languageMismatchCount += filter.languageMismatchCount;
        eligibleCandidates.push(...filter.eligible);
        await processCandidates(filter.eligible);
      }
      return fresh.length;
    } catch (error) {
      searchFailed = true;
      console.warn(`[YouTube API] "${word}": falló ${source} (${error.message}).`);
      return 0;
    }
  }
  const needsMore = () => !rateLimited && !searchFailed && matchedClips.length < limit;

  // Variantes: una sola búsqueda con el operador OR de YouTube (forma1|forma2|forma3).
  if (runBase && matcher.variants.length && needsMore()) {
    variantCandidateCount = await searchMore({ ...expandedSearchParams, q: matcher.variants.join('|') }, 'búsqueda de variantes');
  }

  // La palabra en contexto: expresiones y situaciones en las que se dice (ver searchPhrases.js).
  let phraseCandidateCount = 0;
  if ((round === 0 || !runBase) && needsMore()) {
    const group = Math.ceil(round / 2) % 2;
    const { phrases, failed } = await getSearchPhrases(word, relevanceLanguage);
    if (failed) searchFailed = true;
    for (const phrase of phrases.slice(group * PHRASES_PER_ROUND, (group + 1) * PHRASES_PER_ROUND)) {
      if (!needsMore()) break;
      phraseCandidateCount += await searchMore({ ...expandedSearchParams, q: phrase }, 'búsqueda en contexto');
    }
  }

  // Segunda página de la búsqueda amplia: solo si aún faltan clips.
  let secondPageCandidateCount = 0;
  if (expandedNextPageToken && needsMore()) {
    secondPageCandidateCount = await searchMore({ ...expandedSearchParams, pageToken: expandedNextPageToken }, 'segunda página');
  }

  // A medias: YouTube limitó los subtítulos, falló una búsqueda o no se pudo leer la mitad de los videos.
  const incomplete = matchedClips.length < limit
    && (rateLimited || searchFailed || (transcriptAttempts >= 3 && transcriptFailures * 2 >= transcriptAttempts));

  console.info(
    `[Diagnóstico búsqueda] fin palabra="${word}" idioma=${relevanceLanguage} `
    + `poolInicial=${initialCandidateCount} poolAmpliado=${expandedCandidateCount} segundaPágina=${secondPageCandidateCount} `
    + `nuevosIDsÚnicos=${expandedUniqueCandidateCount} candidatosVariantes=${variantCandidateCount} candidatosFrases=${phraseCandidateCount} `
    + `IDsÚnicos=${seenCandidateIds.size} `
    + `candidatosAptos=${eligibleCandidates.length} `
    + `idiomaRechazado=${languageMismatchCount} transcripciones=${transcriptSuccesses} `
    + `sinCoincidencia=${wordMismatchCount} errores=${transcriptFailures} `
    + `aprobados=${matchedClips.length} omitidosPorLímite=${skippedAtLimitCount}.`
  );

  console.log(
    `[YouTube API] Idioma distinto: ${languageMismatchCount}; `
    + `subtítulos obtenidos: ${transcriptSuccesses}; `
    + `errores de subtítulos: ${transcriptFailures}/${transcriptAttempts}`
  );
  if (matchedClips.length === 0) {
    const circuitError = getCircuitOpenError();
    if (circuitError) throw circuitError;

    if (transcriptAttempts > 0 && transcriptFailures === transcriptAttempts) {
      const error = new Error('YouTube devolvió videos con subtítulos, pero no fue posible obtener sus transcripciones.');
      error.status = 502;
      throw error;
    }

    const error = new Error(`No se encontraron videos en ${lang} con subtítulos que contengan "${word}".`);
    error.status = 404;
    error.incomplete = incomplete;
    throw error;
  }

  // (Antes, si fallaban subtítulos, aquí se volvía a recorrer Qdrant; ahora Qdrant se consulta
  // antes, en findAdditionalClipsForWord.)
  return { clips: prioritizeExactMatches(matchedClips), extraClips: prioritizeExactMatches(extraClips), incomplete };
}

/** Transcripción de un video (youtube-transcript y luego yt-dlp), para `npm run cache-channels`. */
export function fetchVideoTranscript(videoId, lang) {
  return requestTranscript(videoId, lang);
}

/** Líneas de una transcripción entre dos segundos (las que muestra un clip). */
export function getTranscriptLines(transcript, startSec, endSec) {
  return getClipLines(transcript, startSec, endSec);
}

/**
 * El mismo clip con otra transcripción del video: la aparición de la palabra más cercana al momento
 * que ya tenía. null si la palabra ya no sale.
 */
export async function rebuildClip(clip, word, lang, transcript) {
  const { variants } = await getWordVariants(word, lang);
  const matcher = createWordMatcher(word, variants);
  const { indexes, matchType } = findAllWordMatches(transcript, matcher);
  if (!indexes.length) return null;
  const distance = (index) => Math.abs(transcript[index].offset / 1000 - (clip.startSec || 0));
  const nearest = indexes.reduce((best, index) => (distance(index) < distance(best) ? index : best));
  return { ...clip, ...annotateClip(buildClip(clip, transcript, getMatchWindow(transcript, nearest)), matcher, matchType) };
}

/** Sustituye la transcripción guardada de un video (búsquedas y canales preferidos). */
export async function replaceStoredTranscript(videoId, lang, transcript, transcriptLanguage) {
  const config = getQdrantConfig();
  await ensureQdrantCollection(config);
  const data = await qdrantRequest(config, '/points', {
    method: 'POST',
    body: { ids: [getTranscriptPointId(videoId)], with_payload: true, with_vector: false }
  });
  const payload = data?.result?.[0]?.payload;
  if (payload?.videoId === videoId) {
    const { matches: oldMatches, ...metadata } = payload;
    const matches = [];
    for (const match of Array.isArray(oldMatches) ? oldMatches : []) {
      const clip = await rebuildClip({ videoId, startSec: match.startSec }, match.word, lang, transcript);
      if (clip) matches.push({ ...match, startSec: clip.startSec, endSec: clip.endSec, targetSentence: clip.targetSentence, matchType: clip.matchType });
    }
    // `metadata` incluye la transcripción antigua: se pisa con la nueva.
    await cacheTranscript(config, videoId, transcript, matches, { ...metadata, transcript, transcriptLanguage });
  }
  const channelVideo = (await getChannelLibrary(lang)).find((video) => video.videoId === videoId);
  if (channelVideo) await saveLibraryVideo({ ...channelVideo, transcript, transcriptLanguage });
}

/** Mismo criterio de idioma que la búsqueda normal (rechaza p. ej. pt-PT). */
export function isVideoLanguageAllowed(languages, lang) {
  const [defaultLanguage, defaultAudioLanguage] = languages;
  return isNativeVideo({ defaultLanguage, defaultAudioLanguage }, lang);
}

// Índices de las líneas con la palabra: exactas, o si no hay ninguna, con alguna variante.
function findAllWordMatches(transcript, matcher) {
  const exact = [];
  transcript.forEach((line, index) => {
    if (transcriptContainsWord(line.text, matcher.exact)) exact.push(index);
  });
  if (exact.length || !matcher.variants.length) return { indexes: exact, matchType: 'exact' };
  const variant = [];
  transcript.forEach((line, index) => {
    if (transcriptContainsWord(line.text, matcher.any)) variant.push(index);
  });
  return { indexes: variant, matchType: 'variant' };
}

/**
 * Clips de la palabra en los videos guardados de los canales preferidos
 * (server/config/preferredChannels.js). Hasta MAX_CLIPS_PER_CHANNEL_VIDEO por video,
 * en momentos distintos y sin solaparse.
 */
async function findChannelClipsForWord(word, lang, matcher, bannedIds) {
  const library = await getChannelLibrary(lang);
  const clips = [];
  // Los "cortes" de un canal repiten fragmentos de sus episodios: no se repite la misma frase.
  const seenSentences = new Set();
  for (const video of shuffleClips(library)) {
    if (bannedIds.has(video.videoId) || bannedIds.blocksChannel?.(video)
      || isExcludedLanguageVariant(video.transcriptLanguage, lang)) continue;
    const transcript = normalizeTranscriptSegments(video.transcript);
    if (!transcript) continue;
    const { indexes, matchType } = findAllWordMatches(transcript, matcher);
    const windows = [];
    for (const index of shuffleClips(indexes)) {
      const window = getMatchWindow(transcript, index);
      if (windows.some((other) => window.startSec < other.endSec && other.startSec < window.endSec)) continue;
      // Clave: la línea con la palabra y su contexto inmediato, sin puntuación ni espacios.
      const sentenceKey = normalizeWord(transcript.slice(Math.max(0, index - 1), index + 2).map((line) => line.text).join(' '))
        .replace(/[^\p{L}\p{N}]+/gu, '');
      const lineKey = normalizeWord(transcript[index].text).replace(/[^\p{L}\p{N}]+/gu, '');
      if ([...seenSentences].some((seen) => seen.includes(lineKey))) continue;
      seenSentences.add(sentenceKey);
      windows.push(window);
      if (windows.length >= MAX_CLIPS_PER_CHANNEL_VIDEO) break;
    }
    windows.forEach((window) => clips.push(annotateClip(buildClip(video, transcript, window), matcher, matchType)));
  }
  console.info(`[Canales preferidos] palabra="${word}" idioma=${lang} videos=${library.length} clips=${clips.length}.`);
  return prioritizeExactMatches(clips).slice(0, CLIP_RESULT_LIMIT);
}

// `allowLiveSearch`: función que decide, justo antes de ir a YouTube, si se permite (límite de
// búsquedas por IP). Sin ella siempre se permite.
export async function findClipsForWord(word, lang = 'en', options = {}) {
  return (await searchClipsForWord(word, lang, options)).clips;
}

/** Como findClipsForWord, pero devuelve { clips, incomplete } (ver findAdditionalClipsForWord). */
export function searchClipsForWord(word, lang = 'en', options = {}) {
  return withDefaultOrigin(() => findClipsForWordInContext(word, lang, options));
}

async function findClipsForWordInContext(word, lang, { allowLiveSearch = true } = {}) {
  const found = await findClipsExcludingBanned(word, lang, allowLiveSearch);
  const clips = withoutBannedClips(found.clips, await getBannedVideoIds());
  return { clips: withoutBlockedChannelClips(clips, await getBlockedChannels()), incomplete: found.incomplete };
}

// Si no se puede leer la lista de prohibidos, la búsqueda falla: nunca se arriesga a traerlos.
// Combina todas las fuentes hasta CLIP_RESULT_LIMIT (antes, si la palabra salía en un canal
// preferido, solo se devolvían esos clips aunque fueran 1 o 2).
async function findClipsExcludingBanned(word, lang, allowLiveSearch = true) {
  const { added, sources, liveError, incomplete } = await findAdditionalClipsForWord(word, lang, [], {
    limit: CLIP_RESULT_LIMIT,
    youtube: allowLiveSearch
  });
  console.info(
    `[Diagnóstico búsqueda] fin palabra="${word}" idioma=${lang} clipsDevueltos=${added.length} `
    + `(canales ${sources.channels}, qdrant ${sources.qdrant}, youtube ${sources.youtube}, momentosExtra ${sources.extra}).`
  );
  if (!added.length) {
    if (liveError) throw liveError;
    const error = new Error(`No se encontraron videos en ${lang} con subtítulos que contengan "${word}".`);
    error.status = 404;
    throw error;
  }
  return { clips: prioritizeExactMatches(added), incomplete };
}

/**
 * Busca los clips que le faltan a una palabra para llegar a `limit`, sin repetir ni solapar
 * `existingClips`. Lo usan la búsqueda normal (con existingClips vacío) y
 * `npm run top-up-clips`. Orden:
 *   1) canales preferidos cacheados (como mucho MAX_CLIPS_PER_CHANNEL_VIDEO por video),
 *   2) transcripciones guardadas en Qdrant, un clip por video,
 *   3) búsqueda en YouTube (cuota de la Data API), un clip por video,
 *   4) si aún faltan, otros momentos de los videos de Qdrant (incluidos los que acaba de
 *      guardar el paso 3), hasta MAX_CLIPS_PER_SEARCH_VIDEO por video.
 * Nunca devuelve videos prohibidos ni de canales vetados.
 *
 * `round`: qué consultas de YouTube se prueban (ver findLiveClipsForWord).
 *
 * Devuelve { kept, added, sources, errors, liveError, incomplete }: `incomplete` si faltan clips y
 * algo falló por el camino (merece otro intento pronto); `kept` son los clips existentes
 * válidos, `added` los nuevos en orden de prioridad y `liveError` el error de YouTube, si lo hubo.
 */
export function findAdditionalClipsForWord(word, lang, existingClips = [], options = {}) {
  return withDefaultOrigin(() => findAdditionalClipsInContext(word, lang, existingClips, options));
}

async function findAdditionalClipsInContext(word, lang, existingClips, { limit = CLIP_RESULT_LIMIT, youtube = true, round = 0 } = {}) {
  const [bannedVideoIds, blockedChannels] = await Promise.all([getBannedVideoIds(), getBlockedChannels()]);
  const isExcluded = (clip) => bannedVideoIds.has(clip.videoId) || isChannelBlocked(clip, blockedChannels);
  const kept = existingClips.filter((clip) => clip?.videoId && !isExcluded(clip));
  const taken = [...kept];
  const added = [];
  const sources = { channels: 0, qdrant: 0, youtube: 0, extra: 0 };
  const errors = [];
  let liveError = null;
  let incomplete = false;
  const done = () => ({ kept, added, sources, errors, liveError, incomplete: incomplete && taken.length < limit });
  if (taken.length >= limit) return done();

  const accept = (clips, source, { maxPerVideo = Infinity } = {}) => {
    for (const clip of clips) {
      if (taken.length >= limit) return;
      if (isExcluded(clip) || taken.some((other) => clipsOverlap(other, clip))) continue;
      if (taken.filter((other) => other.videoId === clip.videoId).length >= maxPerVideo) continue;
      taken.push(clip);
      added.push(clip);
      sources[source] += 1;
    }
  };

  const { variants, source: variantsSource } = await getWordVariants(word, lang);
  if (variantsSource === 'rate-limited' || variantsSource === 'error') incomplete = true;
  const matcher = createWordMatcher(word, variants);
  const bannedIds = {
    has: (videoId) => bannedVideoIds.has(videoId),
    blocksChannel: (item) => isChannelBlocked(item, blockedChannels)
  };

  // 1. Canales preferidos cacheados.
  try {
    accept(await findChannelClipsForWord(word, lang, matcher, bannedIds), 'channels', { maxPerVideo: MAX_CLIPS_PER_CHANNEL_VIDEO });
  } catch (error) {
    errors.push(`canales preferidos: ${error.message}`);
  }
  if (taken.length >= limit) return done();

  // 2 y 3. Búsqueda normal: un clip por video, así que se saltan los videos que ya tiene.
  const takenVideoIds = () => new Set(taken.map((clip) => clip.videoId));
  const withoutTaken = (ids) => ({ ...bannedIds, has: (videoId) => bannedIds.has(videoId) || ids.has(videoId) });

  const extraClips = [];
  const cached = await getCachedFallback(word, lang, matcher, withoutTaken(takenVideoIds()), {
    limit: limit - taken.length,
    maxPerVideo: MAX_CLIPS_PER_SEARCH_VIDEO
  });
  accept(cached.clips, 'qdrant');
  extraClips.push(...cached.extraClips);

  // `youtube` puede ser una función: se consulta solo si de verdad hace falta ir a YouTube.
  if (taken.length < limit && (typeof youtube === 'function' ? youtube() : youtube)) {
    try {
      const live = await findLiveClipsForWord(word, lang, matcher, withoutTaken(takenVideoIds()), { limit: limit - taken.length, round });
      if (live.incomplete) incomplete = true;
      accept(live.clips, 'youtube');
      extraClips.push(...live.extraClips);
    } catch (error) {
      liveError = error;
      if (error.status !== 404 || error.incomplete) incomplete = true;
      errors.push(`YouTube: ${error.message}`);
    }
  }

  // 4. Segundos momentos de los videos de Qdrant y de YouTube (calculados en los pasos 2 y 3).
  if (taken.length < limit) {
    accept(prioritizeExactMatches(extraClips), 'extra', { maxPerVideo: MAX_CLIPS_PER_SEARCH_VIDEO });
  }
  return done();
}
