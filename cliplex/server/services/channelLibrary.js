// Biblioteca de videos de los canales preferidos (server/config/preferredChannels.js).
//
// Se guarda en una colección propia de Qdrant (por defecto <QDRANT_COLLECTION>-channels), separada
// de la caché de transcripciones de la búsqueda normal, que así no cambia.
import { getQdrantConfig, getVideoPointId, qdrantRequest } from './qdrantClient.js';

const YOUTUBE_API = 'https://www.googleapis.com/youtube/v3';
// Cuántas páginas (50 videos c/u) de subidas recientes se revisan por canal para elegir al azar.
const MAX_UPLOAD_PAGES = 6;
// La búsqueda relee la biblioteca de Qdrant cada cierto tiempo (cambia solo al ejecutar el comando).
const LIBRARY_CACHE_TTL_MS = 5 * 60 * 1000;

let collectionReady = null;
const libraryCache = new Map(); // lang -> { points, loadedAt }

function getChannelsConfig() {
  const config = getQdrantConfig();
  return { ...config, collection: process.env.QDRANT_CHANNELS_COLLECTION || `${config.collection}-channels` };
}

async function ensureChannelsCollection(config) {
  if (!collectionReady) {
    collectionReady = (async () => {
      const collection = await qdrantRequest(config, '', { allowNotFound: true });
      if (collection) return;
      await qdrantRequest(config, '', {
        method: 'PUT',
        body: { vectors: { size: 1, distance: 'Dot' } },
        allowConflict: true
      });
    })().catch((error) => {
      collectionReady = null;
      throw error;
    });
  }
  await collectionReady;
}

/** '@PortaDosFundos' o 'portadosfundos' → '@portadosfundos'. */
export function normalizeHandle(handle) {
  const clean = typeof handle === 'string' ? handle.trim().replace(/^https?:\/\/(www\.)?youtube\.com\//i, '') : '';
  if (!clean) return '';
  return `@${clean.replace(/^@/, '').replace(/\/.*$/, '').toLowerCase()}`;
}

/** Duración ISO 8601 de YouTube ('PT1H2M3S') → segundos. */
export function parseIsoDuration(value) {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value || '');
  if (!match) return 0;
  const [, days, hours, minutes, seconds] = match.map((part) => Number(part) || 0);
  return days * 86400 + hours * 3600 + minutes * 60 + seconds;
}

/** Copia barajada (Fisher–Yates). `random` se puede inyectar en pruebas. */
export function shuffle(items, random = Math.random) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

async function youtubeJson(endpoint, params) {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) throw Object.assign(new Error('Falta YOUTUBE_API_KEY.'), { status: 503 });
  const response = await fetch(`${YOUTUBE_API}/${endpoint}?${new URLSearchParams({ ...params, key: apiKey })}`);
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.error) {
    throw new Error(data?.error?.message || `YouTube respondió ${response.status}`);
  }
  return data;
}

/** Datos del canal a partir del handle: { channelId, title, uploadsPlaylistId }. */
export async function resolveChannel(handle) {
  const data = await youtubeJson('channels', { part: 'snippet,contentDetails', forHandle: handle });
  const channel = data.items?.[0];
  const uploadsPlaylistId = channel?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploadsPlaylistId) throw new Error(`No se encontró el canal ${handle}.`);
  return { channelId: channel.id, title: channel.snippet?.title || handle, uploadsPlaylistId };
}

/**
 * Videos subidos por el canal (los más recientes, hasta MAX_UPLOAD_PAGES páginas), con duración
 * e idioma declarado: [{ videoId, title, durationSec, languages: [...] }]. Cuesta ~2 unidades por página.
 */
export async function listChannelVideos(uploadsPlaylistId) {
  const videos = [];
  let pageToken;
  for (let page = 0; page < MAX_UPLOAD_PAGES; page += 1) {
    const list = await youtubeJson('playlistItems', {
      part: 'contentDetails',
      playlistId: uploadsPlaylistId,
      maxResults: '50',
      ...(pageToken ? { pageToken } : {})
    });
    const ids = (list.items || []).map((item) => item.contentDetails?.videoId).filter(Boolean);
    if (ids.length) {
      const details = await youtubeJson('videos', {
        part: 'snippet,contentDetails',
        id: ids.join(','),
        fields: 'items(id,snippet(title,channelTitle,liveBroadcastContent,defaultLanguage,defaultAudioLanguage),contentDetails(duration))'
      });
      for (const item of details.items || []) {
        if (item.snippet?.liveBroadcastContent && item.snippet.liveBroadcastContent !== 'none') continue;
        videos.push({
          videoId: item.id,
          title: item.snippet?.title || '',
          channelTitle: item.snippet?.channelTitle || '',
          durationSec: parseIsoDuration(item.contentDetails?.duration),
          languages: [item.snippet?.defaultLanguage, item.snippet?.defaultAudioLanguage].filter(Boolean)
        });
      }
    }
    pageToken = list.nextPageToken;
    if (!pageToken) break;
  }
  return videos;
}

/** Puntos guardados de un canal (o de todos los del idioma si no se indica canal). */
export async function getLibraryPoints({ lang, handle } = {}) {
  const config = getChannelsConfig();
  await ensureChannelsCollection(config);
  // Filtro local (sin índices de payload, por si el clúster de Qdrant exige índices para filtrar).
  const points = [];
  let offset;
  do {
    const data = await qdrantRequest(config, '/points/scroll', {
      method: 'POST',
      body: { limit: 50, with_payload: true, with_vector: false, ...(offset == null ? {} : { offset }) }
    });
    points.push(...(data?.result?.points || [])
      .map((point) => point.payload)
      .filter((payload) => payload?.videoId
        && (!lang || payload.language === lang)
        && (!handle || payload.channelHandle === handle)));
    offset = data?.result?.next_page_offset;
  } while (offset !== undefined && offset !== null);
  return points;
}

/** Biblioteca de un idioma para la búsqueda (con caché en memoria). */
export async function getChannelLibrary(lang) {
  const cached = libraryCache.get(lang);
  if (cached && Date.now() - cached.loadedAt < LIBRARY_CACHE_TTL_MS) return cached.points;
  const points = await getLibraryPoints({ lang });
  libraryCache.set(lang, { points, loadedAt: Date.now() });
  return points;
}

export async function saveLibraryVideo(video) {
  const config = getChannelsConfig();
  await ensureChannelsCollection(config);
  await qdrantRequest(config, '/points?wait=true', {
    method: 'PUT',
    body: { points: [{ id: getVideoPointId(video.videoId), vector: [1], payload: video }] }
  });
  libraryCache.delete(video.language);
}

export async function deleteLibraryVideos(videoIds) {
  if (!videoIds.length) return;
  const config = getChannelsConfig();
  await ensureChannelsCollection(config);
  await qdrantRequest(config, '/points/delete?wait=true', {
    method: 'POST',
    body: { points: videoIds.map(getVideoPointId) }
  });
  libraryCache.clear();
}
