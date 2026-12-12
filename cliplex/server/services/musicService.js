// Lingua Music: búsqueda de canciones en YouTube (categoría Música) y su letra sincronizada
// (los subtítulos del video en el idioma que se aprende, con el mismo sistema que los clips).
//
// Cuota: cada búsqueda de YouTube cuesta 100 unidades, así que todo se guarda: en memoria y en
// Qdrant (si está configurado), compartido por todos los usuarios. Una canción ya buscada o una
// letra ya descargada no vuelve a gastar nada.
import { cleanTranscriptText } from '../../shared/transcriptText.js';
import { getSearchRegionCode } from './languagePolicy.js';
import { createPayloadStore } from './payloadStore.js';
import { fetchVideoTranscript, fetchYouTubeJson } from './youtubeService.js';

const SEARCH_ENDPOINT = 'https://www.googleapis.com/youtube/v3/search';
// Categoría «Música» de YouTube.
const MUSIC_CATEGORY_ID = '10';
const MAX_RESULTS = 15;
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

const memory = new Map();

function readMemory(key) {
  const entry = memory.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.savedAt > MEMORY_TTL_MS) {
    memory.delete(key);
    return undefined;
  }
  return entry.value;
}

function writeMemory(key, value) {
  if (memory.size >= MAX_MEMORY_ENTRIES) memory.delete(memory.keys().next().value);
  memory.set(key, { value, savedAt: Date.now() });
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

export function createMusicService({
  searchStore = createPayloadStore('music-search'),
  lyricsStore = createPayloadStore('music-lyrics'),
  fetchJson = fetchYouTubeJson,
  fetchTranscript = fetchVideoTranscript
} = {}) {
  /** ¿La búsqueda ya está guardada? (para no contarla en el límite de búsquedas nuevas). */
  async function getCachedSearch(query, lang) {
    const key = `${lang}:${normalizeMusicQuery(query)}`;
    const cached = readMemory(`search:${key}`);
    if (cached) return cached;
    const stored = await safeRead(searchStore, key);
    if (Array.isArray(stored)) {
      writeMemory(`search:${key}`, stored);
      return stored;
    }
    return null;
  }

  /** Canciones de YouTube para una búsqueda por artista o título, en el idioma que se aprende. */
  async function searchSongs(query, lang) {
    const normalized = normalizeMusicQuery(query);
    if (!normalized) return [];
    const cached = await getCachedSearch(query, lang);
    if (cached) return cached;

    const apiKey = process.env.YOUTUBE_API_KEY;
    if (!apiKey) throw Object.assign(new Error('Falta YOUTUBE_API_KEY en cliplex/.env.'), { status: 503 });
    const regionCode = getSearchRegionCode(lang);
    const data = await fetchJson(SEARCH_ENDPOINT, {
      part: 'snippet',
      type: 'video',
      videoCategoryId: MUSIC_CATEGORY_ID,
      videoEmbeddable: 'true',
      relevanceLanguage: lang,
      ...(regionCode ? { regionCode } : {}),
      maxResults: String(MAX_RESULTS),
      q: String(query).trim().slice(0, MAX_QUERY_LENGTH)
    }, apiKey);
    const seen = new Set();
    const songs = (Array.isArray(data?.items) ? data.items : [])
      .map(toSong)
      .filter((song) => song && !seen.has(song.videoId) && seen.add(song.videoId));
    const key = `${lang}:${normalized}`;
    writeMemory(`search:${key}`, songs);
    await safeWrite(searchStore, key, songs);
    return songs;
  }

  /** Canciones recomendadas del idioma (la búsqueda fija de FEATURED_QUERIES). */
  async function getFeaturedSongs(lang) {
    const query = FEATURED_QUERIES[lang];
    if (!query) return [];
    return (await searchSongs(query, lang)).slice(0, 1);
  }

  /** ¿La letra ya está guardada? */
  async function getCachedLyrics(videoId, lang) {
    const key = `${lang}:${videoId}`;
    const cached = readMemory(`lyrics:${key}`);
    if (cached) return cached;
    const stored = await safeRead(lyricsStore, key);
    if (stored && Array.isArray(stored.lines)) {
      writeMemory(`lyrics:${key}`, stored);
      return stored;
    }
    return null;
  }

  /**
   * Letra sincronizada: { lines, language } o { lines: [] } si el video no tiene subtítulos en el
   * idioma (la canción se puede escuchar igual). El «sin letra» también se guarda.
   */
  async function getSongLyrics(videoId, lang) {
    const cached = await getCachedLyrics(videoId, lang);
    if (cached) return cached;
    let result;
    try {
      const { transcript, language } = await fetchTranscript(videoId, lang);
      result = { lines: toLyricLines(transcript), language: language || lang };
    } catch (error) {
      // 429: YouTube está limitando; no se guarda para poder reintentar luego.
      if (error?.status === 429) throw error;
      console.info(`[Music] ${videoId}: sin letra en ${lang} (${error.message}).`);
      result = { lines: [], language: lang };
    }
    const key = `${lang}:${videoId}`;
    writeMemory(`lyrics:${key}`, result);
    await safeWrite(lyricsStore, key, result);
    return result;
  }

  return { searchSongs, getCachedSearch, getFeaturedSongs, getSongLyrics, getCachedLyrics };
}

export const musicService = createMusicService();
