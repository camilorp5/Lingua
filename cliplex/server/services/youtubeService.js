import { createHash } from 'node:crypto';
import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);
const TRANSCRIPT_TIMEOUT_MS = 60_000;

const SEARCH_RESULT_LIMIT = 50;
const CLIP_RESULT_LIMIT = 10;

function resolveYtDlpPath() {
  const localBinary = [resolve('./bin/yt-dlp'), '/tmp/yt-dlp']
    .find((candidate) => existsSync(candidate));
  return localBinary || process.env.YT_DLP_PATH || 'yt-dlp';
}

async function fetchYouTubeJson(endpoint, params, apiKey) {
  const searchParams = new URLSearchParams({ ...params, key: apiKey });
  const response = await fetch(`${endpoint}?${searchParams}`);
  const data = await response.json().catch(() => null);

  if (!response.ok || data?.error) {
    const error = new Error(data?.error?.message || `YouTube request failed (${response.status}).`);
    error.status = response.status === 403 ? 502 : response.status;
    throw error;
  }
  return data;
}

function isLanguageMatch(language, expectedLanguage) {
  if (typeof language !== 'string' || !language.trim()) return false;
  const expectedBase = expectedLanguage.toLowerCase().split('-')[0];
  return language.toLowerCase().split('-')[0] === expectedBase;
}

function isNativeVideo(snippet, lang) {
  const declaredLanguages = [snippet?.defaultLanguage, snippet?.defaultAudioLanguage]
    .filter((language) => typeof language === 'string' && language.trim());

  return declaredLanguages.length === 0
    || declaredLanguages.some((language) => isLanguageMatch(language, lang));
}

function createWordRegex(word) {
  const escapedWord = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escapedWord}(?![\\p{L}\\p{N}_])`, 'iu');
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

  for (let index = 0; index < lines.length; index += 1) {
    const cue = lines[index].match(
      /^((?:\d{2,}:)?\d{2}:\d{2}[.,]\d{3})\s+-->\s+((?:\d{2,}:)?\d{2}:\d{2}[.,]\d{3})/
    );
    if (!cue) continue;

    const textLines = [];
    while (index + 1 < lines.length && lines[index + 1].trim()) {
      textLines.push(lines[index + 1]);
      index += 1;
    }

    const text = textLines.join(' ')
      .replace(/<[^>]*>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
    const offset = parseVttTimestamp(cue[1]);
    const end = parseVttTimestamp(cue[2]);
    if (text && end >= offset) segments.push({ text, offset, duration: end - offset });
  }

  return segments;
}

async function requestTranscript(videoId, language) {
  const directory = await mkdtemp(join(tmpdir(), 'cliplex-yt-dlp-'));
  const outputTemplate = join(directory, '%(id)s.%(ext)s');

  try {
    await execFile(resolveYtDlpPath(), [
      '--js-runtimes', 'node',
      '--skip-download',
      '--no-playlist',
      '--no-warnings',
      '--write-subs',
      '--write-auto-subs',
      '--sub-langs', `${language},${language}.*`,
      '--sub-format', 'vtt',
      '--output', outputTemplate,
      `https://www.youtube.com/watch?v=${videoId}`
    ], { timeout: TRANSCRIPT_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 });

    const subtitleFile = (await readdir(directory))
      .filter((file) => file.endsWith('.vtt'))
      .sort()[0];
    const transcript = subtitleFile
      ? normalizeTranscriptSegments(parseWebVtt(await readFile(join(directory, subtitleFile), 'utf8')))
      : null;
    if (!transcript) throw new Error(`yt-dlp no encontró subtítulos en ${language} para ${videoId}.`);
    return transcript;
  } catch (error) {
    const detail = error.stderr?.toString().trim() || error.message;
    throw new Error(`yt-dlp no pudo obtener la transcripción de ${videoId}: ${detail}`, { cause: error });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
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
    return { text: segment.text, offset, duration };
  });

  return normalized.every(Boolean) ? normalized : null;
}

function getQdrantConfig() {
  const url = process.env.QDRANT_URL;
  if (!url) {
    const error = new Error('Falta QDRANT_URL en la configuración del servidor.');
    error.status = 503;
    throw error;
  }

  return {
    url: url.replace(/\/+$/, ''),
    apiKey: process.env.QDRANT_API_KEY,
    collection: process.env.QDRANT_COLLECTION || 'youtube-transcripts'
  };
}

async function qdrantRequest(config, path, { method = 'GET', body, allowNotFound = false, allowConflict = false } = {}) {
  const response = await fetch(
    `${config.url}/collections/${encodeURIComponent(config.collection)}${path}`,
    {
      method,
      headers: {
        ...(config.apiKey ? { 'api-key': config.apiKey } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    }
  );
  const data = await response.json().catch(() => null);

  if (allowNotFound && response.status === 404) return null;
  if (allowConflict && response.status === 409) {
    return data;
  }
  if (!response.ok) {
    const error = new Error(
      data?.status?.error || data?.result?.error || `Qdrant request failed (${response.status}).`
    );
    error.status = 503;
    throw error;
  }
  return data;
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

function getTranscriptPointId(videoId) {
  const hash = createHash('sha256').update(videoId).digest('hex').slice(0, 32).split('');
  hash[12] = '5';
  hash[16] = ((parseInt(hash[16], 16) & 0x3) | 0x8).toString(16);
  const id = hash.join('');
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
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
    matches: Array.isArray(payload.matches) ? payload.matches : []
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

function createCachedClip(payload, word, transcript, storedMatch) {
  const regex = createWordRegex(word);
  const matchIndex = transcript.findIndex((line) => regex.test(line.text));
  if (!storedMatch && matchIndex === -1) return null;

  const segment = matchIndex === -1 ? null : transcript[matchIndex];
  const startSec = Number.isFinite(storedMatch?.startSec)
    ? storedMatch.startSec
    : Math.max(0, Math.floor(segment.offset / 1000) - 1);
  const endSec = Number.isFinite(storedMatch?.endSec)
    ? storedMatch.endSec
    : Math.ceil((segment.offset + segment.duration) / 1000) + 2;
  const targetSentence = storedMatch?.targetSentence || [
    transcript[matchIndex - 1]?.text,
    segment?.text,
    transcript[matchIndex + 1]?.text
  ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  const videoId = payload.videoId;
  const channelTitle = payload.channelTitle;

  return {
    id: `${videoId}_${startSec}`,
    videoId,
    creator: channelTitle
      ? `@${channelTitle.replace(/\s+/g, '_').toLowerCase()}`
      : '@youtube',
    title: payload.title || `Video de YouTube ${videoId}`,
    startSec,
    endSec,
    targetSentence
  };
}

async function findCachedClipsForWord(word, lang) {
  const config = getQdrantConfig();
  await ensureQdrantCollection(config);
  const clips = new Map();
  let offset;

  do {
    const data = await qdrantRequest(config, '/points/scroll', {
      method: 'POST',
      body: {
        limit: 100,
        with_payload: true,
        with_vector: false,
        ...(offset === undefined ? {} : { offset })
      }
    });

    for (const point of data?.result?.points || []) {
      const payload = point.payload || {};
      if (typeof payload.videoId !== 'string') continue;
      const transcript = normalizeTranscriptSegments(payload.transcript);
      if (!transcript) continue;

      const matches = Array.isArray(payload.matches) ? payload.matches : [];
      const storedMatch = matches.find((match) => (
        match.word?.toLocaleLowerCase() === word.toLocaleLowerCase()
        && isLanguageMatch(match.language, lang)
      ));
      const hasKnownLanguage = typeof payload.language === 'string'
        || matches.some((match) => typeof match.language === 'string');
      const hasLanguage = isLanguageMatch(payload.language, lang)
        || matches.some((match) => isLanguageMatch(match.language, lang))
        || !hasKnownLanguage;
      if (!storedMatch && !hasLanguage) continue;

      const clip = createCachedClip(payload, word, transcript, storedMatch);
      if (clip) clips.set(`${clip.videoId}:${clip.startSec}`, clip);
      if (clips.size >= CLIP_RESULT_LIMIT) break;
    }

    offset = data?.result?.next_page_offset;
  } while (offset !== undefined && offset !== null && clips.size < CLIP_RESULT_LIMIT);

  return [...clips.values()];
}

async function getCachedFallback(word, lang) {
  try {
    return await findCachedClipsForWord(word, lang);
  } catch (error) {
    console.warn(`[Transcript cache] No se pudo buscar respaldo para "${word}": ${error.message}`);
    return [];
  }
}

async function findLiveClipsForWord(word, lang = 'en') {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    const error = new Error('Falta YOUTUBE_API_KEY en cliplex/.env.');
    error.status = 503;
    throw error;
  }

  const searchData = await fetchYouTubeJson(
    'https://www.googleapis.com/youtube/v3/search',
    {
      part: 'snippet',
      type: 'video',
      videoCaption: 'closedCaption',
      relevanceLanguage: lang,
      maxResults: String(SEARCH_RESULT_LIMIT),
      q: word
    },
    apiKey
  );
  const candidates = Array.isArray(searchData.items) ? searchData.items : [];
  console.log(`[YouTube API] Videos candidatos devueltos: ${candidates.length}`);
  if (candidates.length === 0) {
    const error = new Error(`YouTube no encontró videos para "${word}".`);
    error.status = 404;
    throw error;
  }

  const videoIds = candidates.map((item) => item.id?.videoId).filter(Boolean);
  const videoData = await fetchYouTubeJson(
    'https://www.googleapis.com/youtube/v3/videos',
    {
      part: 'snippet',
      id: videoIds.join(','),
      fields: 'items(id,snippet(defaultLanguage,defaultAudioLanguage))'
    },
    apiKey
  );
  const videoDetails = new Map(
    (videoData.items || []).map((video) => [video.id, video.snippet || {}])
  );
  const regex = createWordRegex(word);
  const matchedClips = [];
  let languageMismatchCount = 0;
  let transcriptAttempts = 0;
  let transcriptFailures = 0;
  let transcriptSuccesses = 0;
  const eligibleCandidates = [];

  for (const item of candidates) {
    const videoId = item.id?.videoId;
    if (!videoId) continue;

    const details = videoDetails.get(videoId) || {};
    const snippet = {
      ...item.snippet,
      defaultLanguage: details.defaultLanguage || item.snippet.defaultLanguage,
      defaultAudioLanguage: details.defaultAudioLanguage || item.snippet.defaultAudioLanguage
    };
    if (!isNativeVideo(snippet, lang)) {
      languageMismatchCount += 1;
      continue;
    }

    eligibleCandidates.push({ videoId, snippet });
  }

  const qdrantConfig = eligibleCandidates.length > 0 ? getQdrantConfig() : null;
  let qdrantAvailable = Boolean(qdrantConfig);
  if (qdrantConfig) {
    try {
      await ensureQdrantCollection(qdrantConfig);
    } catch (error) {
      qdrantAvailable = false;
      console.warn(`[Transcript cache] Qdrant no disponible: ${error.message}`);
    }
  }
  for (const { videoId, snippet } of eligibleCandidates) {
    if (matchedClips.length >= CLIP_RESULT_LIMIT) break;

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

      let transcript = cachedTranscript?.transcript;
      let matches = cachedTranscript?.matches || [];
      if (transcript) {
        console.info(`[Transcript cache] HIT ${videoId}`);
      } else {
        console.info(`[Transcript cache] MISS ${videoId}${qdrantAvailable ? '' : ' (Qdrant no disponible)'}`);
        transcript = await requestTranscript(videoId, lang);
        if (transcript && qdrantAvailable) {
          try {
            await cacheTranscript(qdrantConfig, videoId, transcript, matches, {
              language: lang,
              title: snippet.title,
              channelTitle: snippet.channelTitle
            });
            console.info(`[Transcript cache] SAVED ${videoId}`);
          } catch (error) {
            console.warn(`[Transcript cache] No se pudo guardar ${videoId}: ${error.message}`);
          }
        }
      }
      if (!transcript) throw new Error(`No transcript is available for ${videoId}.`);
      transcriptSuccesses += 1;
      const matchIndex = transcript.findIndex((line) => regex.test(line.text));
      if (matchIndex === -1) continue;

      const segment = transcript[matchIndex];
      const startSec = Math.max(0, Math.floor(segment.offset / 1000) - 1);
      const endSec = Math.ceil((segment.offset + segment.duration) / 1000) + 2;
      const fullSentence = [
        transcript[matchIndex - 1]?.text,
        segment.text,
        transcript[matchIndex + 1]?.text
      ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();

      const clip = {
        id: `${videoId}_${startSec}`,
        videoId,
        creator: `@${(snippet.channelTitle || 'youtube').replace(/\s+/g, '_').toLowerCase()}`,
        title: snippet.title,
        startSec,
        endSec,
        targetSentence: fullSentence
      };
      matchedClips.push(clip);

      if (qdrantAvailable) {
        const match = {
          word: word.toLocaleLowerCase(),
          language: lang,
          startSec,
          endSec,
          targetSentence: fullSentence
        };
        const matchKey = `${match.language}:${match.word}:${match.startSec}`;
        const updatedMatches = [
          ...matches.filter((existing) => (
            `${existing.language}:${existing.word}:${existing.startSec}` !== matchKey
          )),
          match
        ];
        try {
          await cacheTranscript(qdrantConfig, videoId, transcript, updatedMatches, {
            language: lang,
            title: snippet.title,
            channelTitle: snippet.channelTitle
          });
          console.info(`[Transcript cache] Intervalo guardado ${videoId} (${match.word})`);
        } catch (error) {
          console.warn(`[Transcript cache] No se pudo guardar el intervalo de ${videoId}: ${error.message}`);
        }
      }
    } catch (error) {
      transcriptFailures += 1;
      console.warn(`[YouTube API] No se pudieron leer subtítulos de ${videoId}: ${error.message}`);
    }
  }

  console.log(
    `[YouTube API] Idioma distinto: ${languageMismatchCount}; `
    + `subtítulos obtenidos: ${transcriptSuccesses}; `
    + `errores de subtítulos: ${transcriptFailures}/${transcriptAttempts}`
  );
  if (matchedClips.length === 0) {
    if (transcriptAttempts > 0 && transcriptFailures === transcriptAttempts) {
      const error = new Error('YouTube devolvió videos con subtítulos, pero no fue posible obtener sus transcripciones.');
      error.status = 502;
      throw error;
    }

    const error = new Error(`No se encontraron videos en ${lang} con subtítulos que contengan "${word}".`);
    error.status = 404;
    throw error;
  }

  if (transcriptFailures > 0) {
    const cachedClips = await getCachedFallback(word, lang);
    const combined = new Map(matchedClips.map((clip) => [`${clip.videoId}:${clip.startSec}`, clip]));
    cachedClips.forEach((clip) => combined.set(`${clip.videoId}:${clip.startSec}`, clip));
    return [...combined.values()].slice(0, CLIP_RESULT_LIMIT);
  }

  return matchedClips;
}

export async function findClipsForWord(word, lang = 'en') {
  try {
    return await findLiveClipsForWord(word, lang);
  } catch (error) {
    const cachedClips = await getCachedFallback(word, lang);
    if (cachedClips.length) return cachedClips;
    throw error;
  }
}