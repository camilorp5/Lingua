import { API_BASE_URL } from '../config/api.js';
import { cleanTranscriptText } from '../../shared/transcriptText.js';
import { t } from '../i18n/index.js';

const isDev = import.meta.env.DEV;

// Limpia el texto y garantiza `lines` ordenadas con timestamps válidos.
// Si el servidor no envió líneas (respuestas antiguas), usa la frase completa como una sola línea.
function normalizeClip(clip) {
  const targetSentence = cleanTranscriptText(clip?.targetSentence);
  const lines = (Array.isArray(clip?.lines) ? clip.lines : [])
    .map((line) => ({
      text: cleanTranscriptText(line?.text),
      startSec: Number(line?.startSec),
      endSec: Number(line?.endSec)
    }))
    .filter((line) => line.text && Number.isFinite(line.startSec) && Number.isFinite(line.endSec))
    .sort((left, right) => left.startSec - right.startSec);

  if (!lines.length && targetSentence) {
    const startSec = Number.isFinite(clip?.startSec) ? clip.startSec : 0;
    lines.push({
      text: targetSentence,
      startSec,
      endSec: Number.isFinite(clip?.endSec) ? clip.endSec : startSec
    });
  }

  const keywordForms = Array.isArray(clip?.keywordForms)
    ? clip.keywordForms.filter((form) => typeof form === 'string' && form.trim())
    : undefined;

  return { ...clip, targetSentence, lines, keywordForms };
}

// --- Caché de clips por palabra durante la sesión ---
// Memoria (instantánea) + sessionStorage (sobrevive a recargar la pestaña). Las peticiones
// simultáneas de la misma palabra comparten una sola llamada al servidor.
const SESSION_CACHE_PREFIX = 'clipLex_clips:';
const SESSION_CACHE_TTL_MS = 30 * 60 * 1000;
const memoryClipCache = new Map();
const inFlightClipRequests = new Map();

function getClipCacheKey({ word, targetLang, profileId }) {
  return `${profileId || '-'}:${targetLang}:${word.trim().toLocaleLowerCase()}`;
}

function readCachedClips(key) {
  const memory = memoryClipCache.get(key);
  if (memory && Date.now() - memory.savedAt < SESSION_CACHE_TTL_MS) return memory.clips;
  memoryClipCache.delete(key);
  try {
    const saved = JSON.parse(sessionStorage.getItem(SESSION_CACHE_PREFIX + key) || 'null');
    if (saved && Array.isArray(saved.clips) && Date.now() - saved.savedAt < SESSION_CACHE_TTL_MS) {
      memoryClipCache.set(key, saved);
      return saved.clips;
    }
    sessionStorage.removeItem(SESSION_CACHE_PREFIX + key);
  } catch {
    // sessionStorage no disponible o con datos corruptos: se ignora.
  }
  return null;
}

function writeCachedClips(key, clips) {
  const entry = { savedAt: Date.now(), clips };
  memoryClipCache.set(key, entry);
  try {
    sessionStorage.setItem(SESSION_CACHE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // Cuota llena: basta con la caché en memoria.
  }
}

/** Quita un video de todas las palabras cacheadas en la sesión (al eliminarlo en la app). */
export function forgetCachedVideo(videoId) {
  const update = (key, entry) => {
    const clips = entry.clips.filter((clip) => clip.videoId !== videoId);
    if (clips.length !== entry.clips.length) writeCachedClips(key, clips);
  };
  memoryClipCache.forEach((entry, key) => update(key, entry));
  try {
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const storageKey = sessionStorage.key(index);
      if (!storageKey?.startsWith(SESSION_CACHE_PREFIX)) continue;
      const key = storageKey.slice(SESSION_CACHE_PREFIX.length);
      if (memoryClipCache.has(key)) continue;
      const entry = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
      if (Array.isArray(entry?.clips)) update(key, entry);
    }
  } catch {
    // Ignora errores de sessionStorage.
  }
}

// Espera una promesa compartida, pero rechaza con AbortError si este llamador cancela.
function withAbortSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/**
 * Clips de una palabra. Usa la caché de la sesión si la palabra ya se consultó; si no,
 * llama al servidor una sola vez aunque varios componentes la pidan a la vez.
 * `origin`: qué parte de la app la pide (cabecera X-Lingua-Origin, sale en los logs del
 * servidor): 'feed-inicio', 'feed-fondo', 'feed-reintento-429', 'palabra-actual'...
 */
export function fetchWordClips({ word, targetLang, uiLang, profileId, signal, origin }) {
  const key = getClipCacheKey({ word, targetLang, profileId });
  const cached = readCachedClips(key);
  if (cached) {
    if (isDev) console.info(`[Lingua:API] Clips de "${word}" desde la caché de sesión (${cached.length}).`);
    return withAbortSignal(Promise.resolve(cached), signal);
  }

  let request = inFlightClipRequests.get(key);
  if (!request) {
    request = requestWordClips({ word, targetLang, uiLang, profileId, origin })
      .then((clips) => {
        writeCachedClips(key, clips);
        return clips;
      })
      .finally(() => inFlightClipRequests.delete(key));
    inFlightClipRequests.set(key, request);
  }
  return withAbortSignal(request, signal);
}

const BATCH_SIZE = 300;

/**
 * Trae de una vez (una petición por cada 300 palabras) los clips YA GUARDADOS en el servidor y
 * los deja en la caché de sesión: después fetchWordClips los devuelve al instante.
 * Devuelve { missing }: las palabras que el servidor aún no tiene y hay que buscar.
 */
export async function prefetchWordClips({ words, targetLang, profileId }) {
  const pending = [...new Set(words)].filter((word) => !readCachedClips(getClipCacheKey({ word, targetLang, profileId })));
  const missing = [];
  for (let index = 0; index < pending.length; index += BATCH_SIZE) {
    const chunk = pending.slice(index, index + BATCH_SIZE);
    const res = await fetch(`${API_BASE_URL}/api/clips/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ words: chunk, targetLang, profileId })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(data?.error || `Error HTTP ${res.status}`), { status: res.status });
    for (const [word, clips] of Object.entries(data?.clips || {})) {
      if (Array.isArray(clips) && clips.length) {
        writeCachedClips(getClipCacheKey({ word, targetLang, profileId }), clips.map(normalizeClip));
      }
    }
    missing.push(...(Array.isArray(data?.missing) ? data.missing : []));
    if (isDev) console.info(`[Lingua:API] Lote de ${chunk.length} palabras: ${Object.keys(data?.clips || {}).length} guardadas, ${data?.missing?.length || 0} por buscar.`);
  }
  return { missing };
}

/** Clips de una palabra si ya están en la caché de sesión, o null (no hace ninguna petición). */
export function peekWordClips({ word, targetLang, profileId }) {
  return readCachedClips(getClipCacheKey({ word, targetLang, profileId }));
}

/**
 * Pide al servidor que siga buscando videos para las palabras a las que les faltan. No espera a que
 * termine: devuelve cuántos tiene ya cada una, y las que han ganado videos salen de la caché de la
 * sesión para que se vuelvan a pedir la próxima vez que se usen.
 */
export async function requestClipRefill({ words, targetLang, profileId }) {
  const res = await fetch(`${API_BASE_URL}/api/clips/refill`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ words: words.slice(0, BATCH_SIZE), targetLang, profileId })
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `Error HTTP ${res.status}`);
  for (const [word, count] of Object.entries(data?.counts || {})) {
    const key = getClipCacheKey({ word, targetLang, profileId });
    const cached = readCachedClips(key);
    if (!cached || count <= cached.length) continue;
    memoryClipCache.delete(key);
    try {
      sessionStorage.removeItem(SESSION_CACHE_PREFIX + key);
    } catch {
      // sessionStorage no disponible: basta con la memoria.
    }
  }
}

async function requestWordClips({
  word,
  targetLang,
  uiLang,
  profileId,
  signal,
  origin
}) {
  const params = new URLSearchParams({ word, targetLang, uiLang });
  if (profileId) params.set('profileId', profileId);
  const endpoint = `${API_BASE_URL}/api/clips?${params.toString()}`;

  if (isDev) {
    console.info('[Lingua:API] Solicitando clips ->', { word, targetLang, uiLang });
  }

  try {
    const res = await fetch(endpoint, { signal, headers: origin ? { 'X-Lingua-Origin': origin } : undefined });
    const data = await res.json().catch(() => null);

    if (!res.ok) {
      console.error('[Lingua:API] Respuesta no OK:', {
        status: res.status,
        endpoint,
        body: data,
      });
      throw Object.assign(new Error(data?.error || `Error HTTP ${res.status}`), { status: res.status });
    }

    const clips = (Array.isArray(data)
      ? data
      : Array.isArray(data?.clips)
        ? data.clips
        : []).map(normalizeClip);

    if (clips.length === 0) {
      throw new Error(t('YouTube no devolvió videos con subtítulos para «{word}».', { word }));
    }

    if (!Array.isArray(data) && !Array.isArray(data?.clips)) {
      console.warn('[Lingua:API] Formato inesperado en /api/clips:', data);
    } else if (isDev) {
      console.info(`[Lingua:API] Recibidos ${clips.length} clips para "${word}"`);
    }

    return clips;
  } catch (err) {
    if (err.name !== 'AbortError') {
      console.error('[Lingua:API] Falló la búsqueda de clips:', err.message);
    }
    throw err;
  }
}

export const getClips = fetchWordClips;

/** Palabras del idioma que ya tienen videos en la caché del servidor: [{ word, clips }]. */
export async function fetchAvailableWords({ targetLang, signal }) {
  const params = new URLSearchParams({ targetLang });
  const res = await fetch(`${API_BASE_URL}/api/words?${params.toString()}`, { signal });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `Error HTTP ${res.status}`);
  return (Array.isArray(data?.words) ? data.words : [])
    .filter((item) => typeof item?.word === 'string' && item.word.trim())
    .map((item) => ({ word: item.word.trim(), clips: Number(item.clips) || 0 }));
}

export async function blockClip({ profileId, word, targetLang, videoId }) {
  forgetCachedVideo(videoId);
  const res = await fetch(`${API_BASE_URL}/api/clips/block`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ profileId, word, targetLang, videoId }),
  });
  const data = await res.json().catch(() => null);

  if (!res.ok) {
    throw new Error(data?.error || `Error HTTP ${res.status}`);
  }
  return data;
}

// Reporta errores en los subtítulos de un clip. Se envían las líneas tal y como se vieron
// para poder compararlas al revisar (npm run review-subtitles).
export async function reportClipSubtitles({ profileId, word, targetLang, videoId, startSec, lines }) {
  const res = await fetch(`${API_BASE_URL}/api/clips/subtitle-report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      profileId,
      word,
      targetLang,
      videoId,
      startSec,
      lines: (lines || []).map(({ text, startSec: lineStart, endSec }) => ({ text, startSec: lineStart, endSec }))
    }),
  });
  const data = await res.json().catch(() => null);

  if (!res.ok) {
    throw new Error(data?.error || `Error HTTP ${res.status}`);
  }
  return data;
}

// Traducciones ya pedidas en esta sesión (y peticiones en curso), por idiomas y texto.
const lineTranslationRequests = new Map();

/**
 * Traduce los subtítulos de un clip al idioma `to`: una traducción por línea, en el mismo orden.
 * La misma lista de líneas solo se pide al servidor una vez por sesión.
 */
export function fetchLineTranslations({ lines, from, to }) {
  const key = `${from}:${to}:${lines.join('\n')}`;
  let request = lineTranslationRequests.get(key);
  if (!request) {
    request = (async () => {
      const res = await fetch(`${API_BASE_URL}/api/translate-lines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lines, from, to }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        // status y retryAfterMs permiten reintentar más tarde (cuota de Groq, servidor ocupado).
        const retryAfterSeconds = Number.parseFloat(res.headers.get('retry-after') || '');
        throw Object.assign(new Error(data?.error || `Error HTTP ${res.status}`), {
          status: res.status,
          retryAfterMs: Number.isFinite(retryAfterSeconds) ? retryAfterSeconds * 1000 : undefined,
        });
      }
      if (!Array.isArray(data?.translations) || data.translations.length !== lines.length) {
        throw new Error(t('Respuesta de traducción inválida.'));
      }
      // Las traducciones guardadas antes pueden traer anotaciones como "[Music]": se limpian aquí.
      return data.translations.map((line) => (typeof line === 'string' ? cleanTranscriptText(line) : line));
    })();
    lineTranslationRequests.set(key, request);
    // Si falla no se recuerda, para poder reintentar.
    request.catch(() => lineTranslationRequests.delete(key));
  }
  return request;
}

/** IDs de los videos eliminados para todos (lista global del servidor). */
export async function fetchBannedVideoIds({ signal } = {}) {
  const res = await fetch(`${API_BASE_URL}/api/clips/banned`, { signal, cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `Error HTTP ${res.status}`);
  return (Array.isArray(data?.videoIds) ? data.videoIds : []).filter((videoId) => typeof videoId === 'string');
}

/**
 * Envía al servidor los videos eliminados guardados en este navegador para que queden
 * prohibidos en la lista global (no se vuelven a mostrar, cachear ni descargar).
 */
export async function syncBannedVideos(videos) {
  const res = await fetch(`${API_BASE_URL}/api/clips/banned`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ videos }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `Error HTTP ${res.status}`);
  return data;
}

/**
 * Significado y frase de ejemplo por defecto para la flashcard, en el idioma de la palabra.
 * Lanza un error si el backend no pudo generarlos (sin Groq, límite de uso, red...).
 */
export async function fetchFlashcardContent({ word, lang, signal }) {
  const params = new URLSearchParams({ word, lang });
  const res = await fetch(`${API_BASE_URL}/api/flashcard-content?${params.toString()}`, { signal });
  const data = await res.json().catch(() => null);
  if (!res.ok || typeof data?.meaning !== 'string' || typeof data?.example !== 'string') {
    throw Object.assign(new Error(data?.error || `Error HTTP ${res.status}`), { status: res.status });
  }
  return { meaning: data.meaning, example: data.example };
}

/**
 * Historias de "Completa la historia" con palabras de la bóveda: { id, title, text, words }.
 * En `text`, cada palabra de la historia va marcada como [[palabra]].
 */
/**
 * Historias para "Completa la historia". Devuelve { stories, pendingWords }: `pendingWords` son
 * palabras de la bóveda que todavía no tienen historia y el servidor está escribiendo.
 */
export async function fetchStories({ lang, words, priorityWords = [], newWords = [], recentWords = [], recentStoryIds = [], signal }) {
  const res = await fetch(`${API_BASE_URL}/api/stories`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lang, words, priorityWords, newWords, recentWords, recentStoryIds }),
    signal
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(data?.stories)) {
    throw Object.assign(new Error(data?.error || `Error HTTP ${res.status}`), { status: res.status });
  }
  return {
    stories: data.stories.filter((story) => typeof story?.text === 'string' && Array.isArray(story.words)),
    pendingWords: (Array.isArray(data.pendingWords) ? data.pendingWords : []).filter((word) => typeof word === 'string')
  };
}

export async function lookupWord({ word, targetLang, uiLang, sentenceContext = '' }) {
  if (!word) return null;

  const params = new URLSearchParams({
    word,
    targetLang,
    uiLang,
    context: sentenceContext,
  });
  const endpoint = `${API_BASE_URL}/api/lookup?${params.toString()}`;

  if (isDev) {
    console.info('[Lingua:API] Consultando palabra ->', { word, targetLang, uiLang });
  }

  try {
    const res = await fetch(endpoint);
    const data = await res.json().catch(() => null);

    if (!res.ok) {
      if (isDev) {
        console.warn('[Lingua:API] /api/lookup no disponible o con error:', res.status, data);
      }
      return {
        word,
        phonetic: '',
        meaning: t('Definición no disponible por ahora.'),
        example: sentenceContext,
      };
    }

    return data;
  } catch (err) {
    if (isDev) {
      console.warn('[Lingua:API] Falló lookupWord (usando respaldo):', err.message);
    }
    return {
      word,
      phonetic: '',
      meaning: t('Definición no disponible sin conexión.'),
      example: sentenceContext,
    };
  }
}

async function getJson(path, params, signal) {
  const res = await fetch(`${API_BASE_URL}${path}?${new URLSearchParams(params)}`, { signal });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw Object.assign(new Error(data?.error || `Error HTTP ${res.status}`), { status: res.status });
  return data;
}

const generatedCache = new Map(); // "ruta|idioma|palabra" -> Promise (durante la sesión)

function getGenerated(path, word, lang) {
  const key = `${path}|${lang}|${word.toLocaleLowerCase()}`;
  if (!generatedCache.has(key)) {
    const task = getJson(path, { word, lang });
    task.catch(() => generatedCache.delete(key));
    generatedCache.set(key, task);
  }
  return generatedCache.get(key);
}

/** Pistas de "Adivina la palabra" (en el idioma de la palabra), generadas una vez y compartidas. */
export function fetchWordClues({ word, lang }) {
  return getGenerated('/api/word-clues', word, lang);
}

/** Tabla de conjugación de un infinitivo: { infinitive, tenses: [{ id, irregular, forms, examples }] }. */
export function fetchConjugation({ verb, lang }) {
  return getGenerated('/api/verb-conjugation', verb, lang);
}

export const MAX_DETECT_WORDS = 40;

/** Cuáles son verbos: { [palabra]: infinitivo | '' } ('' = no es un verbo; si falta, no se sabe). */
export async function detectVerbs({ words, lang, signal }) {
  const res = await fetch(`${API_BASE_URL}/api/verbs/detect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ words, lang }),
    signal
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.verbs) throw Object.assign(new Error(data?.error || `Error HTTP ${res.status}`), { status: res.status });
  return data.verbs;
}

/**
 * Revisión con IA de una frase del alumno: { usesWord, correct, verdict, score, feedback,
 * corrected, alternatives }.
 */
export async function reviewSentence({ word, sentence, lang, uiLang, signal }) {
  const res = await fetch(`${API_BASE_URL}/api/review-sentence`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ word, sentence, lang, uiLang }),
    signal
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.verdict) throw Object.assign(new Error(data?.error || `Error HTTP ${res.status}`), { status: res.status });
  return data;
}


export async function generateClips({ word, targetLang, uiLang }) {
  const res = await fetch(`${API_BASE_URL}/api/generate-clips`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ word, targetLang, uiLang }),
  });
  const data = await res.json().catch(() => null);

  if (!res.ok) {
    throw new Error(data?.error || `Error HTTP ${res.status}`);
  }
  return data;
}

export async function importVideo({ url, targetLang, uiLang }) {
  const res = await fetch(`${API_BASE_URL}/api/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, targetLang, uiLang }),
  });
  const data = await res.json().catch(() => null);

  if (!res.ok) {
    throw new Error(data?.error || `Error HTTP ${res.status}`);
  }
  return data;
}
// --- Lingua Music -------------------------------------------------------------
// Las respuestas se guardan durante la sesión (las peticiones iguales comparten una llamada).
const musicCache = new Map();

function getMusicJson(path, params, signal) {
  const key = `${path}?${new URLSearchParams(params)}`;
  if (!musicCache.has(key)) {
    const task = getJson(path, params, signal);
    task.catch(() => musicCache.delete(key));
    musicCache.set(key, task);
  }
  return musicCache.get(key);
}

const FEATURED_REASONS = ['trending', 'popular', 'artist'];
const COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/;

const normalizeSong = (song) => ({
  videoId: song.videoId,
  title: cleanTranscriptText(song.title) || song.videoId,
  artist: cleanTranscriptText(song.artist),
  thumbnail: song.thumbnail || `https://i.ytimg.com/vi/${song.videoId}/mqdefault.jpg`,
  // Solo en las recomendadas: por qué se recomienda y, la del artista, su país (código ISO).
  ...(FEATURED_REASONS.includes(song.reason) ? { reason: song.reason } : {}),
  ...(COUNTRY_CODE_PATTERN.test(song.country || '') ? { country: song.country } : {})
});

/** Canciones de YouTube por artista o título: [{ videoId, title, artist, thumbnail }]. */
export async function searchSongs({ query, lang }) {
  const data = await getMusicJson('/api/music/search', { q: query.trim(), lang });
  return (data.songs || []).filter((song) => song?.videoId).map(normalizeSong);
}

/** Las 5 recomendadas para empezar: 2 tendencias, 2 de las más escuchadas y 1 de un artista. */
export async function fetchFeaturedSongs({ lang }) {
  const data = await getMusicJson('/api/music/featured', { lang });
  return (data.songs || []).filter((song) => song?.videoId).map(normalizeSong);
}

const MUSIC_GENRES = ['pop', 'rock', 'urban', 'regional', 'singer', 'electronic', 'rnb'];

/** Artistas que cantan en el idioma: [{ name, country, genres, thumbnail }]. */
export async function fetchMusicArtists({ lang }) {
  const data = await getMusicJson('/api/music/artists', { lang });
  return (data.artists || [])
    .filter((artist) => typeof artist?.name === 'string' && artist.name)
    .map((artist) => ({
      name: artist.name,
      country: COUNTRY_CODE_PATTERN.test(artist.country || '') ? artist.country : null,
      genres: (artist.genres || []).filter((genre) => MUSIC_GENRES.includes(genre)),
      thumbnail: typeof artist.thumbnail === 'string' ? artist.thumbnail : null
    }));
}

/**
 * «Para ti» a partir de las últimas canciones escuchadas (videoIds, la más reciente primero):
 * [{ type: 'artist' | 'genre' | 'discover', artist?, genre?, basedOn?, songs }].
 */
export async function fetchSongsForYou({ lang, seeds }) {
  const ids = seeds.filter(Boolean).slice(0, 3);
  if (!ids.length) return [];
  const data = await getMusicJson('/api/music/for-you', { lang, seeds: ids.join(',') });
  return (data.sections || [])
    .filter((section) => ['artist', 'genre', 'discover'].includes(section?.type))
    .map((section) => ({
      type: section.type,
      artist: cleanTranscriptText(section.artist || ''),
      genre: MUSIC_GENRES.includes(section.genre) ? section.genre : null,
      basedOn: section.basedOn?.videoId
        ? { videoId: section.basedOn.videoId, title: cleanTranscriptText(section.basedOn.title || ''), artist: cleanTranscriptText(section.basedOn.artist || '') }
        : null,
      songs: (section.songs || []).filter((song) => song?.videoId).map(normalizeSong)
    }))
    .filter((section) => section.songs.length);
}

// Canciones que no se pudieron reproducir en esta sesión: desaparecen de las listas al momento.
const unplayableSongs = new Set();

export function isSongUnplayable(videoId) {
  return unplayableSongs.has(videoId);
}

/** Avisa de que una canción no se puede reproducir dentro de la app (deja de ofrecerse a todos). */
export function reportUnplayableSong(videoId) {
  unplayableSongs.add(videoId);
  // Las búsquedas guardadas en la sesión se vuelven a pedir ya sin ella.
  musicCache.clear();
  return fetch(`${API_BASE_URL}/api/music/unplayable`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ videoId })
  }).catch(() => {});
}

/**
 * Letra de una canción: { lines, synced, source }. Sincronizada: líneas { text, startSec,
 * endSec }; sin sincronizar (synced: false): líneas { text }. `source`: 'youtube', 'lrclib',
 * 'lyrics.ovh' o null (sin letra).
 */
export async function fetchSongLyrics({ videoId, lang }) {
  const data = await getMusicJson('/api/music/lyrics', { videoId, lang });
  const synced = data.synced !== false;
  const lines = synced
    ? normalizeClip({ lines: data.lines || [] }).lines
    : (data.lines || []).map((line) => ({ text: cleanTranscriptText(line?.text) })).filter((line) => line.text);
  return { lines, synced: synced && lines.length > 0, source: lines.length ? data.source || null : null };
}
