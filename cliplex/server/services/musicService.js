// Lingua Music: búsqueda de canciones en YouTube (categoría Música), solo las que se pueden
// reproducir dentro de la app, y su letra: subtítulos de YouTube → LRCLIB → lyrics.ovh.
//
// Cuota: cada búsqueda de YouTube cuesta 100 unidades, así que todo se guarda: en memoria y en
// Qdrant (si está configurado), compartido por todos los usuarios. Una canción ya buscada o una
// letra ya descargada no vuelve a gastar nada.
import { cleanTranscriptText } from '../../shared/transcriptText.js';
import { getSearchRegionCode } from './languagePolicy.js';
import { createPayloadStore } from './payloadStore.js';
import { fetchVideoTranscript, fetchYouTubeJson } from './youtubeService.js';
import { LyricsSourceUnavailable, fetchLrclibLyrics, fetchLyricsOvh, parseIsoDuration } from './lyricsSources.js';

const SEARCH_ENDPOINT = 'https://www.googleapis.com/youtube/v3/search';
const VIDEOS_ENDPOINT = 'https://www.googleapis.com/youtube/v3/videos';
// Categoría «Música» de YouTube.
const MUSIC_CATEGORY_ID = '10';
const MAX_RESULTS = 15;
// Se piden más resultados de los que se muestran: algunos se descartan por no poder reproducirse.
const SEARCH_CANDIDATES = 25;
export const MAX_QUERY_LENGTH = 100;
const MEMORY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_MEMORY_ENTRIES = 500;
// Una línea de letra no se queda en pantalla más de esto aunque el subtítulo dure más.
const MAX_LINE_SECONDS = 12;

// Canción recomendada por idioma (por ahora una búsqueda fija por idioma; el primer resultado se
// guarda y ya no se vuelve a buscar). Elegidas por ser claras de pronunciación y muy conocidas.
export const FEATURED_QUERIES = {
  pt: 'Tribalistas Já Sei Namorar',
  en: 'Ed Sheeran Perfect',
  es: 'Juanes A Dios le pido',
  it: 'Laura Pausini La solitudine',
  de: 'Nena 99 Luftballons',
  fr: 'Stromae Papaoutai',
  ko: 'IU Palette'
};

/** Caché en memoria con caducidad y tamaño máximo (una por servicio). */
function createMemoryCache() {
  const entries = new Map();
  return {
    read(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (Date.now() - entry.savedAt > MEMORY_TTL_MS) {
        entries.delete(key);
        return undefined;
      }
      return entry.value;
    },
    write(key, value) {
      if (entries.size >= MAX_MEMORY_ENTRIES) entries.delete(entries.keys().next().value);
      entries.set(key, { value, savedAt: Date.now() });
    }
  };
}

/** Clave de búsqueda: minúsculas, sin tildes ni espacios repetidos. */
export function normalizeMusicQuery(query) {
  return String(query || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// Ruido típico de los títulos de YouTube: (Official Video), [Clipe Oficial], | Ao Vivo…
const TITLE_NOISE = /\s*[([](?:[^)\]]*\b(?:official|oficial|officiel|ufficiale|offiziell|video|vídeo|clipe|clip|audio|áudio|lyrics?|letra|paroles|testo|visualizer|mv|m\/v|hd|4k|remaster(?:ed|izado)?)\b[^)\]]*)[)\]]/giu;
const CHANNEL_NOISE = /\s*(?:-\s*topic|vevo|official|oficial)\s*$/iu;

/**
 * Título y artista a partir del título del video y del canal: "Artista - Canción (Clipe
 * Oficial)" → { title: 'Canción', artist: 'Artista' }. Si el título no trae artista, se usa el
 * canal (sin " - Topic" ni "VEVO").
 */
export function parseSongTitle(videoTitle, channelTitle = '') {
  const clean = cleanTranscriptText(videoTitle).replace(TITLE_NOISE, '').replace(/\s*\|.*$/u, '').trim();
  const channel = cleanTranscriptText(channelTitle).replace(CHANNEL_NOISE, '').trim();
  const dash = clean.match(/^(.+?)\s+[-–—]\s+(.+)$/u);
  if (dash) return { artist: dash[1].trim(), title: dash[2].trim() };
  return { artist: channel, title: clean || cleanTranscriptText(videoTitle) };
}

/** Resultado de la API de búsqueda → canción para la app. */
export function toSong(item) {
  const videoId = item?.id?.videoId;
  const snippet = item?.snippet || {};
  if (!videoId || !/^[\w-]{11}$/.test(videoId)) return null;
  const { title, artist } = parseSongTitle(snippet.title || '', snippet.channelTitle || '');
  const thumbnails = snippet.thumbnails || {};
  return {
    videoId,
    title,
    artist,
    channelTitle: cleanTranscriptText(snippet.channelTitle || ''),
    thumbnail: thumbnails.medium?.url || thumbnails.high?.url || thumbnails.default?.url || `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`
  };
}

/**
 * Segmentos de la transcripción ({ text, offset, duration } en ms) → líneas de letra
 * ({ text, startSec, endSec }), sin líneas vacías ni repetidas seguidas.
 */
export function toLyricLines(transcript) {
  const lines = [];
  for (const segment of Array.isArray(transcript) ? transcript : []) {
    const text = cleanTranscriptText(segment?.text);
    const offset = Number(segment?.offset);
    const duration = Number(segment?.duration);
    if (!text || !Number.isFinite(offset) || !Number.isFinite(duration)) continue;
    const startSec = Math.round(offset / 10) / 100;
    const endSec = Math.round((offset + Math.min(duration, MAX_LINE_SECONDS * 1000)) / 10) / 100;
    const previous = lines[lines.length - 1];
    if (previous && previous.text === text && startSec - previous.endSec < 1) {
      previous.endSec = Math.max(previous.endSec, endSec);
      continue;
    }
    lines.push({ text, startSec, endSec });
  }
  lines.sort((left, right) => left.startSec - right.startSec);
  // Los subtítulos automáticos se solapan (cada línea sigue en pantalla cuando ya empezó la
  // siguiente): cada línea acaba, como tarde, cuando empieza la siguiente.
  lines.forEach((line, index) => {
    const next = lines[index + 1];
    if (next && next.startSec > line.startSec) line.endSec = Math.min(line.endSec, next.startSec);
  });
  return lines;
}

async function safeRead(store, key) {
  try {
    return await store.read(key);
  } catch {
    return null;
  }
}

async function safeWrite(store, key, value) {
  try {
    await store.write(key, value);
  } catch (error) {
    console.warn(`[Music] No se pudo guardar ${key}: ${error.message}`);
  }
}

/**
 * ¿Se puede reproducir el video dentro de la app? Público, con la inserción permitida, sin
 * restricción de edad (no se reproduce insertado) y disponible en la región del idioma.
 * `video`: recurso de videos.list (status, contentDetails).
 */
export function isPlayableVideo(video, regionCode) {
  const status = video?.status || {};
  const details = video?.contentDetails || {};
  if (status.embeddable !== true || status.privacyStatus !== 'public') return false;
  if (status.uploadStatus && status.uploadStatus !== 'processed') return false;
  if (details.contentRating?.ytRating === 'ytAgeRestricted') return false;
  const restriction = details.regionRestriction;
  if (regionCode && restriction) {
    if (Array.isArray(restriction.blocked) && restriction.blocked.includes(regionCode)) return false;
    if (Array.isArray(restriction.allowed) && !restriction.allowed.includes(regionCode)) return false;
  }
  return true;
}

// Versión de las claves de caché: las letras guardadas antes de añadir LRCLIB y lyrics.ovh
// (muchas «sin letra») se vuelven a buscar con todas las fuentes.
const CACHE_VERSION = 'v2';
const UNPLAYABLE_KEY = 'ids';
const MAX_UNPLAYABLE = 5000;

export function createMusicService({
  searchStore = createPayloadStore('music-search'),
  lyricsStore = createPayloadStore('music-lyrics'),
  unplayableStore = createPayloadStore('music-unplayable'),
  fetchJson = fetchYouTubeJson,
  fetchTranscript = fetchVideoTranscript,
  lyricSources = [
    { name: 'lrclib', fetch: fetchLrclibLyrics },
    { name: 'lyrics.ovh', fetch: fetchLyricsOvh }
  ]
} = {}) {
  let unplayable = null;
  const memory = createMemoryCache();
  const readMemory = memory.read;
  const writeMemory = memory.write;

  // Videos que fallaron al reproducirse en la app (los reporta el cliente): nunca se ofrecen.
  async function getUnplayable() {
    if (!unplayable) {
      const stored = await safeRead(unplayableStore, UNPLAYABLE_KEY);
      unplayable = new Set(Array.isArray(stored) ? stored : []);
    }
    return unplayable;
  }

  async function markUnplayable(videoId) {
    const ids = await getUnplayable();
    if (ids.has(videoId)) return;
    ids.add(videoId);
    await safeWrite(unplayableStore, UNPLAYABLE_KEY, [...ids].slice(-MAX_UNPLAYABLE));
  }

  const withoutUnplayable = async (songs) => {
    const ids = await getUnplayable();
    return songs.filter((song) => !ids.has(song.videoId));
  };

  function requireApiKey() {
    const apiKey = process.env.YOUTUBE_API_KEY;
    if (!apiKey) throw Object.assign(new Error('Falta YOUTUBE_API_KEY en cliplex/.env.'), { status: 503 });
    return apiKey;
  }

  /** Detalles de los videos (1 unidad de cuota por cada 50): estado, duración y título. */
  async function fetchVideos(ids, apiKey) {
    const videos = new Map();
    for (let index = 0; index < ids.length; index += 50) {
      const data = await fetchJson(VIDEOS_ENDPOINT, {
        part: 'snippet,status,contentDetails',
        id: ids.slice(index, index + 50).join(','),
        fields: 'items(id,snippet(title,channelTitle),status(embeddable,privacyStatus,uploadStatus),contentDetails(duration,regionRestriction,contentRating/ytRating))'
      }, apiKey);
      (data?.items || []).forEach((video) => videos.set(video.id, video));
    }
    return videos;
  }

  /** ¿La búsqueda ya está guardada? (para no contarla en el límite de búsquedas nuevas). */
  async function getCachedSearch(query, lang) {
    const key = `${CACHE_VERSION}:${lang}:${normalizeMusicQuery(query)}`;
    let songs = readMemory(`search:${key}`);
    if (!songs) {
      const stored = await safeRead(searchStore, key);
      if (!Array.isArray(stored)) return null;
      songs = stored;
      writeMemory(`search:${key}`, songs);
    }
    return withoutUnplayable(songs);
  }

  /**
   * Canciones de YouTube para una búsqueda por artista o título, en el idioma que se aprende.
   * Solo las que se pueden reproducir dentro de la app (ver isPlayableVideo).
   */
  async function searchSongs(query, lang) {
    const normalized = normalizeMusicQuery(query);
    if (!normalized) return [];
    const cached = await getCachedSearch(query, lang);
    if (cached) return cached;

    const apiKey = requireApiKey();
    const regionCode = getSearchRegionCode(lang);
    const data = await fetchJson(SEARCH_ENDPOINT, {
      part: 'snippet',
      type: 'video',
      videoCategoryId: MUSIC_CATEGORY_ID,
      videoEmbeddable: 'true',
      videoSyndicated: 'true',
      relevanceLanguage: lang,
      ...(regionCode ? { regionCode } : {}),
      maxResults: String(SEARCH_CANDIDATES),
      q: String(query).trim().slice(0, MAX_QUERY_LENGTH)
    }, apiKey);
    const seen = new Set();
    const candidates = (Array.isArray(data?.items) ? data.items : [])
      .map(toSong)
      .filter((song) => song && !seen.has(song.videoId) && seen.add(song.videoId));
    // La búsqueda filtra por «insertable», pero no siempre acierta: se comprueba cada video.
    const videos = candidates.length ? await fetchVideos(candidates.map((song) => song.videoId), apiKey) : new Map();
    const songs = candidates
      .filter((song) => isPlayableVideo(videos.get(song.videoId), regionCode))
      .map((song) => {
        const durationSec = parseIsoDuration(videos.get(song.videoId)?.contentDetails?.duration);
        return durationSec ? { ...song, durationSec } : song;
      })
      .slice(0, MAX_RESULTS);
    console.info(`[Music] "${query}" (${lang}): ${songs.length} reproducibles de ${candidates.length} resultados.`);
    const key = `${CACHE_VERSION}:${lang}:${normalized}`;
    writeMemory(`search:${key}`, songs);
    await safeWrite(searchStore, key, songs);
    return withoutUnplayable(songs);
  }

  /** Canciones recomendadas del idioma (la búsqueda fija de FEATURED_QUERIES). */
  async function getFeaturedSongs(lang) {
    const query = FEATURED_QUERIES[lang];
    if (!query) return [];
    return (await searchSongs(query, lang)).slice(0, 1);
  }

  /** ¿La letra ya está guardada? */
  async function getCachedLyrics(videoId, lang) {
    const key = `${CACHE_VERSION}:${lang}:${videoId}`;
    const cached = readMemory(`lyrics:${key}`);
    if (cached) return cached;
    const stored = await safeRead(lyricsStore, key);
    if (stored && Array.isArray(stored.lines)) {
      writeMemory(`lyrics:${key}`, stored);
      return stored;
    }
    return null;
  }

  /** Título, artista y duración del video (para buscar la letra fuera de YouTube). */
  async function getSongInfo(videoId) {
    const video = (await fetchVideos([videoId], requireApiKey())).get(videoId);
    if (!video) return null;
    const { title, artist } = parseSongTitle(video.snippet?.title || '', video.snippet?.channelTitle || '');
    return { title, artist, durationSec: parseIsoDuration(video.contentDetails?.duration) };
  }

  /**
   * Letra de una canción: { lines, synced, source, language }. Orden de las fuentes:
   *   1. subtítulos de YouTube en el idioma (sincronizados) · 2. LRCLIB (sincronizada o no)
   *   · 3. lyrics.ovh (sin sincronizar).
   * `synced: false`: líneas sin tiempos (se muestran como letra fija). Sin ninguna fuente,
   * { lines: [] }. El resultado (también «sin letra») se guarda; los fallos de red no.
   */
  async function getSongLyrics(videoId, lang) {
    const cached = await getCachedLyrics(videoId, lang);
    if (cached) return cached;
    let transient = null;
    let result = null;

    // 1) Subtítulos de YouTube.
    try {
      const { transcript, language } = await fetchTranscript(videoId, lang);
      const lines = toLyricLines(transcript);
      if (lines.length) result = { lines, synced: true, source: 'youtube', language: language || lang };
    } catch (error) {
      if (error?.status === 429) transient = error;
      console.info(`[Music] ${videoId}: sin subtítulos de YouTube en ${lang} (${error.message}).`);
    }

    // 2 y 3) LRCLIB y lyrics.ovh, con el título y el artista del video.
    if (!result && lyricSources.length) {
      let info = null;
      try {
        info = await getSongInfo(videoId);
      } catch (error) {
        transient = transient || error;
        console.warn(`[Music] ${videoId}: no se pudo leer el título del video (${error.message}).`);
      }
      // Primero la mejor letra sincronizada de cualquier fuente; si no hay, la primera sin tiempos.
      let plain = null;
      for (const source of info ? lyricSources : []) {
        try {
          const found = await source.fetch(info);
          if (found?.synced) {
            result = { ...found, source: source.name, language: lang };
            break;
          }
          if (found && !plain) plain = { ...found, source: source.name, language: lang };
        } catch (error) {
          if (error instanceof LyricsSourceUnavailable) transient = transient || error;
          console.info(`[Music] ${videoId}: ${source.name} no respondió (${error.message}).`);
        }
      }
      result = result || plain;
      if (result) console.info(`[Music] ${videoId}: letra de ${result.source} (${result.synced ? 'sincronizada' : 'sin sincronizar'}, ${result.lines.length} líneas) para "${info.artist} - ${info.title}".`);
    }

    if (!result) {
      // Sin letra por un fallo pasajero: no se guarda, para reintentar más tarde.
      if (transient) throw Object.assign(transient, { status: transient.status || 503 });
      result = { lines: [], synced: false, source: null, language: lang };
    }
    const key = `${CACHE_VERSION}:${lang}:${videoId}`;
    writeMemory(`lyrics:${key}`, result);
    await safeWrite(lyricsStore, key, result);
    return result;
  }

  return { searchSongs, getCachedSearch, getFeaturedSongs, getSongLyrics, getCachedLyrics, markUnplayable };
}

export const musicService = createMusicService();
