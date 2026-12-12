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
import { MUSIC_ARTISTS, findCatalogArtist, genresFromTopics, isSameArtist, normalizeArtistName } from './musicCatalog.js';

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

// Recomendadas para empezar, por idioma (5 canciones):
//   · 2 tendencias actuales: la lista «Más populares» de Música de YouTube en `trendRegion`
//     (se renueva cada día; 1 unidad de cuota por idioma y día).
//   · 2 de las más escuchadas del idioma (`popular`).
//   · 1 de un artista de un país donde se habla (`artist`, con el país para mostrarlo).
// Las búsquedas fijas se hacen una vez y quedan guardadas para siempre.
export const FEATURED_SONGS = {
  pt: {
    trendRegion: 'BR',
    popular: ['Michel Teló Ai Se Eu Te Pego', 'Gusttavo Lima Balada Tchê Tcherere'],
    artist: { query: 'Marisa Monte Ainda Bem', country: 'BR' }
  },
  es: {
    trendRegion: 'MX',
    popular: ['Luis Fonsi Despacito ft. Daddy Yankee', 'Enrique Iglesias Bailando ft. Descemer Bueno Gente de Zona'],
    artist: { query: 'Natalia Lafourcade Hasta la Raíz', country: 'MX' }
  },
  en: {
    trendRegion: 'US',
    popular: ['Ed Sheeran Shape of You', 'The Weeknd Blinding Lights'],
    artist: { query: 'Adele Someone Like You', country: 'GB' }
  },
  it: {
    trendRegion: 'IT',
    popular: ['Domenico Modugno Nel blu dipinto di blu Volare', 'Eros Ramazzotti Più bella cosa'],
    artist: { query: 'Laura Pausini La solitudine', country: 'IT' }
  },
  de: {
    trendRegion: 'DE',
    popular: ['Nena 99 Luftballons', 'Helene Fischer Atemlos durch die Nacht'],
    artist: { query: 'Mark Forster Chöre', country: 'DE' }
  },
  fr: {
    trendRegion: 'FR',
    popular: ['Stromae Papaoutai', 'Indila Dernière danse'],
    artist: { query: "Céline Dion Pour que tu m'aimes encore", country: 'CA' }
  },
  ko: {
    trendRegion: 'KR',
    popular: ['PSY Gangnam Style', 'BTS 봄날 Spring Day'],
    artist: { query: 'IU Blueming', country: 'KR' }
  }
};
// Idiomas con Lingua Music (los de la app).
export const MUSIC_LANGUAGES = Object.keys(FEATURED_SONGS);
const TRENDING_COUNT = 2;
// «Para ti»: canciones escuchadas que se tienen en cuenta, artistas por sección de género y
// canciones de cada uno.
export const MAX_SEEDS = 3;
const MAX_ARTIST_SECTIONS = 2;
const GENRE_ARTISTS = 4;
const SONGS_PER_GENRE_ARTIST = 2;
const SECTION_SIZE = 8;
const ARTISTS_TTL_MS = 10 * 60 * 1000;
const MAX_SONG_SECONDS = 10 * 60;

const today = () => new Date().toISOString().slice(0, 10);

// Orden estable pero distinto cada día (para que «Para ti» vaya rotando de artistas).
function dailyRank(text, day) {
  let hash = 2166136261;
  for (const char of `${day}:${text}`) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return hash >>> 0;
}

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

// ¿Videoclip o solo la portada? Se decide con lo que ya trae la búsqueda (sin gastar cuota):
//   · Portada: canales automáticos «Artista - Topic», descripción «Provided to YouTube by…»,
//     o títulos de audio, letra o visualizer.
//   · Videoclip: «Official Video», «Clipe Oficial», «Video Oficial», «Clip officiel», «M/V»…
//   · Si no se sabe, 'unknown' (puede ser un en vivo, un video casero…).
const STATIC_CHANNEL = /\s-\s*topic\s*$/iu;
const STATIC_DESCRIPTION = /^\s*(?:provided to youtube by|auto-generated by youtube)/iu;
const CLIP_TITLE = /(?:official\s+(?:music\s+)?video|music\s+video|video\s*-?\s*clip|videoclipe?|clipe(?:\s+oficial)?|v[ií]deo\s+oficial|clip\s+officiel|video\s+ufficiale|offizielles\s+(?:musik)?video|\bm\/?v\b|뮤직비디오)/iu;
const STATIC_TITLE = /(?:official\s+audio|\(\s*audio|\[\s*audio|[([]\s*[áa]udio|\baudio\s+oficial|[áa]udio\s+oficial|lyrics?\b|\bletra\b|paroles|\btesto\b|visuali[sz]er|cover\s+art|static\s+video|\bsped\s+up\b|\bslowed\b)/iu;

export function getVideoKind({ title = '', channelTitle = '', description = '' } = {}) {
  if (STATIC_CHANNEL.test(channelTitle) || STATIC_DESCRIPTION.test(description)) return 'static';
  const clip = CLIP_TITLE.test(title);
  const still = STATIC_TITLE.test(title);
  // «Video Oficial + Lyrics»: suele ser un video de letra subido por un fan. Ni una ni otra.
  if (clip && still) return 'unknown';
  if (clip) return 'clip';
  return still ? 'static' : 'unknown';
}

// Clave de «la misma canción» en varias versiones: título sin paréntesis ni lo que va tras " - ".
function songTitleKey(title) {
  return normalizeMusicQuery(String(title || '').replace(/[([][^)\]]*[)\]]/g, ' ').split(/\s+[-–—|]\s+/u)[0]);
}

/**
 * Prioriza los videoclips: si una canción sale en varias versiones (mismo título y artista) y
 * alguna es videoclip, esa pasa al sitio de la primera y se quitan las de solo portada. Una
 * canción sin videoclip se queda como está (nunca se descarta por no tenerlo). El resto del
 * orden de YouTube (relevancia) se respeta.
 */
export function preferMusicVideos(songs) {
  const groups = [];
  for (const song of songs) {
    const key = songTitleKey(song.title);
    const group = key && groups.find((item) => item.key === key
      && (!song.artist || !item.artist || isSameArtist(song.artist, item.artist)));
    if (group) group.songs.push(song);
    else groups.push({ key, artist: song.artist, songs: [song] });
  }
  const rank = { clip: 0, unknown: 1, static: 2 };
  const kindOf = (song) => song.kind || getVideoKind(song);
  return groups.flatMap(({ songs: versions }) => {
    if (!versions.some((song) => kindOf(song) === 'clip')) return versions;
    return versions
      .filter((song) => kindOf(song) !== 'static')
      .sort((left, right) => rank[kindOf(left)] - rank[kindOf(right)]);
  });
}

/** Resultado de la API de búsqueda → canción para la app. */
export function toSong(item) {
  const videoId = item?.id?.videoId;
  const snippet = item?.snippet || {};
  if (!videoId || !/^[\w-]{11}$/.test(videoId)) return null;
  const { title, artist } = parseSongTitle(snippet.title || '', snippet.channelTitle || '');
  const thumbnails = snippet.thumbnails || {};
  const kind = getVideoKind({
    title: cleanTranscriptText(snippet.title || ''),
    channelTitle: cleanTranscriptText(snippet.channelTitle || ''),
    description: cleanTranscriptText(snippet.description || '')
  });
  return {
    videoId,
    title,
    artist,
    channelTitle: cleanTranscriptText(snippet.channelTitle || ''),
    thumbnail: thumbnails.medium?.url || thumbnails.high?.url || thumbnails.default?.url || `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    ...(kind === 'unknown' ? {} : { kind })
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
      // Las guardadas antes de priorizar videoclips se ordenan igual (con lo que se sabe de ellas).
      songs = preferMusicVideos(stored);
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
    const songs = preferMusicVideos(candidates
      .filter((song) => isPlayableVideo(videos.get(song.videoId), regionCode))
      .map((song) => {
        const durationSec = parseIsoDuration(videos.get(song.videoId)?.contentDetails?.duration);
        return durationSec ? { ...song, durationSec } : song;
      }))
      .slice(0, MAX_RESULTS);
    console.info(`[Music] "${query}" (${lang}): ${songs.length} reproducibles de ${candidates.length} resultados.`);
    const key = `${CACHE_VERSION}:${lang}:${normalized}`;
    writeMemory(`search:${key}`, songs);
    await safeWrite(searchStore, key, songs);
    return withoutUnplayable(songs);
  }

  /**
   * Tendencias de música del país del idioma (lista «Más populares» de YouTube). Primero las
   * que declaran estar en el idioma; si faltan, las que no declaran idioma (nunca las que
   * declaran otro). Se guardan por día.
   */
  async function getTrendingSongs(lang, count = TRENDING_COUNT) {
    const region = FEATURED_SONGS[lang]?.trendRegion;
    if (!region) return [];
    const day = new Date().toISOString().slice(0, 10);
    const key = `${CACHE_VERSION}:trending:${lang}:${day}`;
    let songs = readMemory(key);
    if (!songs) {
      const stored = await safeRead(searchStore, key);
      songs = Array.isArray(stored) ? stored : null;
    }
    if (!songs) {
      const data = await fetchJson(VIDEOS_ENDPOINT, {
        part: 'snippet,status,contentDetails',
        chart: 'mostPopular',
        videoCategoryId: MUSIC_CATEGORY_ID,
        regionCode: region,
        maxResults: '50',
        fields: 'items(id,snippet(title,channelTitle,defaultLanguage,defaultAudioLanguage,thumbnails/medium/url),status(embeddable,privacyStatus,uploadStatus),contentDetails(duration,regionRestriction,contentRating/ytRating))'
      }, requireApiKey());
      const languageOf = (video) => String(video.snippet?.defaultAudioLanguage || video.snippet?.defaultLanguage || '').toLowerCase().split('-')[0];
      const playable = (Array.isArray(data?.items) ? data.items : [])
        .filter((video) => isPlayableVideo(video, region))
        .filter((video) => !languageOf(video) || languageOf(video) === lang);
      // Las que declaran el idioma van primero; el orden de la lista (popularidad) se respeta.
      playable.sort((left, right) => Number(languageOf(right) === lang) - Number(languageOf(left) === lang));
      songs = playable.map((video) => {
        const song = toSong({ id: { videoId: video.id }, snippet: video.snippet });
        const durationSec = parseIsoDuration(video.contentDetails?.duration);
        return song && durationSec ? { ...song, durationSec } : song;
      }).filter(Boolean).slice(0, 10);
      await safeWrite(searchStore, key, songs);
    }
    writeMemory(key, songs);
    return (await withoutUnplayable(songs)).slice(0, count);
  }

  const featuredInFlight = new Map();

  /**
   * Las 5 recomendadas del idioma, cada una con `reason` ('trending' | 'popular' | 'artist') y,
   * la del artista, `country`. Si una fuente falla (cuota, red), se devuelven las demás.
   */
  function getFeaturedSongs(lang) {
    const config = FEATURED_SONGS[lang];
    if (!config) return Promise.resolve([]);
    const cacheKey = `featured:${lang}:${new Date().toISOString().slice(0, 10)}`;
    const cached = readMemory(cacheKey);
    if (cached) return withoutUnplayable(cached);
    if (featuredInFlight.has(lang)) return featuredInFlight.get(lang);

    const task = (async () => {
      const firstOf = async (query) => (await searchSongs(query, lang))[0] || null;
      const settle = (promise) => promise.catch((error) => {
        console.warn(`[Music] Recomendadas (${lang}): ${error.message}`);
        return null;
      });
      const [trending, popular, artist] = await Promise.all([
        // Se piden de más: si una tendencia ya es otra de las recomendadas, entra la siguiente.
        settle(getTrendingSongs(lang, TRENDING_COUNT + config.popular.length + 1)),
        settle(Promise.all(config.popular.map(firstOf))),
        settle(firstOf(config.artist.query))
      ]);
      const seen = new Set();
      const fixed = [
        ...(popular || []).map((song) => song && { ...song, reason: 'popular' }),
        ...(artist ? [{ ...artist, reason: 'artist', country: config.artist.country }] : [])
      ].filter((song) => song && !seen.has(song.videoId) && seen.add(song.videoId));
      const trends = (trending || [])
        .filter((song) => !seen.has(song.videoId) && seen.add(song.videoId))
        .slice(0, TRENDING_COUNT)
        .map((song) => ({ ...song, reason: 'trending' }));
      const featured = [...fixed, ...trends];
      // Orden para mostrar: tendencias, más escuchadas y el artista.
      const order = { trending: 0, popular: 1, artist: 2 };
      featured.sort((left, right) => order[left.reason] - order[right.reason]);
      // Solo se guarda (un día) si salieron todas; si no, se reintenta en la próxima visita.
      if (featured.length >= TRENDING_COUNT + config.popular.length + 1) writeMemory(cacheKey, featured);
      return featured;
    })().finally(() => featuredInFlight.delete(lang));
    featuredInFlight.set(lang, task);
    return task;
  }

  /**
   * Artista, título y géneros de un video (1 unidad de cuota; se guarda para siempre). Los
   * géneros salen de las categorías de YouTube y, si el artista está en el catálogo, de él.
   */
  async function getSongMeta(videoId, lang) {
    const key = `${CACHE_VERSION}:meta:${videoId}`;
    let meta = readMemory(key);
    if (!meta) {
      const stored = await safeRead(searchStore, key);
      meta = stored && typeof stored === 'object' && stored.videoId ? stored : null;
    }
    if (!meta) {
      const data = await fetchJson(VIDEOS_ENDPOINT, {
        part: 'snippet,topicDetails',
        id: videoId,
        fields: 'items(id,snippet(title,channelTitle),topicDetails/topicCategories)'
      }, requireApiKey());
      const video = data?.items?.[0];
      if (!video) return null;
      const { title, artist } = parseSongTitle(video.snippet?.title || '', video.snippet?.channelTitle || '');
      meta = { videoId, title, artist, channelTitle: cleanTranscriptText(video.snippet?.channelTitle || ''), topicGenres: genresFromTopics(video.topicDetails?.topicCategories) };
      await safeWrite(searchStore, key, meta);
    }
    writeMemory(key, meta);
    const catalog = findCatalogArtist(lang, meta.artist) || findCatalogArtist(lang, meta.channelTitle);
    return {
      ...meta,
      artist: catalog?.name || meta.artist,
      catalog,
      genres: [...new Set([...(catalog?.genres || []), ...(meta.topicGenres || [])])]
    };
  }

  /**
   * Canciones de un artista (búsqueda por su nombre; solo las suyas si hay suficientes). Sin
   * recopilatorios ni conciertos completos: nada de más de 10 minutos.
   */
  async function getArtistSongs(name, lang) {
    const songs = (await searchSongs(name, lang)).filter((song) => !(song.durationSec > MAX_SONG_SECONDS));
    const own = songs.filter((song) => isSameArtist(song.artist, name) || isSameArtist(song.channelTitle, name));
    return own.length >= 2 ? own : songs;
  }

  let artistsCache = new Map();

  /**
   * Artistas del idioma: [{ name, country, genres, thumbnail }]. La imagen es la de su primera
   * canción si ya se buscó (no gasta cuota).
   */
  async function getArtists(lang) {
    const cached = artistsCache.get(lang);
    if (cached && Date.now() - cached.at < ARTISTS_TTL_MS) return cached.artists;
    const artists = await Promise.all((MUSIC_ARTISTS[lang] || []).map(async (item) => {
      const songs = await getCachedSearch(item.name, lang).catch(() => null);
      const first = songs?.find((song) => isSameArtist(song.artist, item.name)) || songs?.[0];
      return { ...item, thumbnail: first?.thumbnail || null };
    }));
    artistsCache = new Map(artistsCache).set(lang, { at: Date.now(), artists });
    return artists;
  }

  const forYouKey = (lang, seeds) => `foryou:${lang}:${seeds.join(',')}:${today()}`;

  /** ¿«Para ti» ya está calculado hoy para estas canciones? (no cuenta en el límite). */
  function hasCachedSongsForYou(lang, seeds) {
    return Boolean(readMemory(forYouKey(lang, seeds.slice(0, MAX_SEEDS))));
  }

  /**
   * «Para ti» a partir de las últimas canciones escuchadas (`seeds`, videoIds, la más reciente
   * primero). Secciones:
   *   · { type: 'artist', artist, basedOn, songs }: más del artista de una canción escuchada.
   *   · { type: 'genre', genre, basedOn, songs }: artistas del catálogo del mismo género.
   *   · { type: 'discover', songs }: si no se conoce el género, artistas del idioma.
   * `basedOn`: { videoId, title, artist } de la canción escuchada. Sin canciones repetidas ni
   * las ya escuchadas que se pasaron. Si algo falla (cuota, red), esa sección no sale.
   */
  async function getSongsForYou(lang, seedIds) {
    const seeds = [...new Set(seedIds)].filter((id) => /^[\w-]{11}$/.test(id)).slice(0, MAX_SEEDS);
    if (!seeds.length || !MUSIC_ARTISTS[lang]) return [];
    const cacheKey = forYouKey(lang, seeds);
    const cached = readMemory(cacheKey);
    if (cached) return cached;

    const quietly = (promise, fallback) => promise.catch((error) => {
      console.warn(`[Music] Para ti (${lang}): ${error.message}`);
      return fallback;
    });
    const metas = (await Promise.all(seeds.map((id) => quietly(getSongMeta(id, lang), null)))).filter(Boolean);
    const seen = new Set(seeds);
    const take = (songs, limit = SECTION_SIZE) => songs
      .filter((song) => !seen.has(song.videoId))
      .slice(0, limit)
      .map((song) => {
        seen.add(song.videoId);
        return song;
      });
    const basedOn = (meta) => ({ videoId: meta.videoId, title: meta.title, artist: meta.artist });
    const sections = [];

    // 1) Más de los artistas escuchados (uno por artista).
    const heardArtists = new Set();
    for (const meta of metas) {
      const name = normalizeArtistName(meta.artist);
      if (!name || heardArtists.has(name)) continue;
      heardArtists.add(name);
      if (sections.length >= MAX_ARTIST_SECTIONS) continue;
      const songs = take(await quietly(getArtistSongs(meta.artist, lang), []));
      if (songs.length >= 2) sections.push({ type: 'artist', artist: meta.artist, basedOn: basedOn(meta), songs });
    }

    // 2) Mismo género: el más repetido en lo escuchado (a igualdad, el de lo más reciente).
    const score = new Map();
    metas.forEach((meta, index) => meta.genres.forEach((genre) => score.set(genre, (score.get(genre) || 0) + (MAX_SEEDS - index))));
    const genre = [...score.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] || null;
    const source = genre ? metas.find((meta) => meta.genres.includes(genre)) : metas[0];
    const day = today();
    const candidates = MUSIC_ARTISTS[lang]
      .filter((item) => (genre ? item.genres.includes(genre) : true))
      .filter((item) => !heardArtists.has(normalizeArtistName(item.name)))
      .sort((left, right) => dailyRank(left.name, day) - dailyRank(right.name, day))
      .slice(0, GENRE_ARTISTS);
    const perArtist = await Promise.all(candidates.map((item) => quietly(getArtistSongs(item.name, lang), [])));
    // Intercaladas: una de cada artista, luego la segunda de cada uno.
    const mixed = [];
    for (let round = 0; round < SONGS_PER_GENRE_ARTIST; round += 1) {
      perArtist.forEach((songs) => {
        const next = songs.filter((song) => !seen.has(song.videoId) && !mixed.includes(song))[0];
        if (next) mixed.push(next);
      });
    }
    const similar = take(mixed);
    if (similar.length >= 2) {
      sections.push(genre
        ? { type: 'genre', genre, basedOn: basedOn(source), songs: similar }
        : { type: 'discover', basedOn: source ? basedOn(source) : null, songs: similar });
    }

    const result = await Promise.all(sections.map(async (section) => ({ ...section, songs: await withoutUnplayable(section.songs) })));
    // Se guarda en memoria hasta mañana solo si salió algo (si falló todo, se reintenta).
    if (result.length) writeMemory(cacheKey, result);
    return result;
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

  return {
    searchSongs,
    getCachedSearch,
    getFeaturedSongs,
    getTrendingSongs,
    getArtists,
    getSongsForYou,
    hasCachedSongsForYou,
    getSongLyrics,
    getCachedLyrics,
    markUnplayable
  };
}

export const musicService = createMusicService();
