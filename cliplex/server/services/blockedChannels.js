// Canales vetados (server/config/blockedChannels.js): ningún video suyo se muestra.
//
// Los handles (@canal) y los IDs (UC...) se resuelven una vez con la YouTube Data API
// (1 unidad por canal) a su ID y título, y se guardan en la caché local para no repetir la consulta. Así se pueden
// reconocer tanto resultados nuevos de YouTube (traen channelId) como clips guardados
// antes, que solo tienen el título del canal.
import { BLOCKED_CHANNELS } from '../config/blockedChannels.js';
import { getCachedValue, setCachedValue } from '../cache/cacheStore.js';
import { normalizeHandle } from './channelLibrary.js';

const CHANNEL_ID_PATTERN = /^UC[\w-]{22}$/;
const RESOLVED_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000;

let blockedPromise = null;
let loadedAt = 0;
let hadFailures = false;

/** Clave para comparar canales por título, igual que el `creator` de los clips ("@porta_dos_fundos"). */
export function normalizeChannelTitle(title) {
  return typeof title === 'string' && title.trim()
    ? `@${title.trim().replace(/\s+/g, '_').toLowerCase()}`
    : '';
}

/** Separa la configuración en IDs de canal y handles (normalizados, sin duplicados). */
export function parseBlockedChannels(entries = BLOCKED_CHANNELS) {
  const ids = new Set();
  const handles = new Set();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (typeof entry !== 'string' || !entry.trim()) continue;
    const value = entry.trim();
    if (CHANNEL_ID_PATTERN.test(value)) ids.add(value);
    else {
      const handle = normalizeHandle(value);
      if (handle) handles.add(handle);
    }
  }
  return { ids, handles };
}

// Resuelve un handle ('@canal') o un ID ('UC...') a { channelId, title }, con caché local.
async function resolveChannelEntry(entry) {
  const cached = await getCachedValue('channels', entry);
  if (cached?.channelId) return cached;

  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) throw new Error('falta YOUTUBE_API_KEY');
  const lookup = CHANNEL_ID_PATTERN.test(entry) ? { id: entry } : { forHandle: entry };
  const params = new URLSearchParams({ part: 'snippet', ...lookup, key: apiKey });
  const response = await fetch(`https://www.googleapis.com/youtube/v3/channels?${params}`);
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.error) throw new Error(data?.error?.message || `YouTube respondió ${response.status}`);
  const channel = data?.items?.[0];
  if (!channel?.id) throw new Error('canal no encontrado');

  const resolved = { channelId: channel.id, title: channel.snippet?.title || '' };
  await setCachedValue('channels', entry, resolved, { ttlMs: RESOLVED_TTL_MS, maxEntries: 1000 });
  return resolved;
}

async function loadBlockedChannels() {
  const { ids, handles } = parseBlockedChannels();
  const titles = new Set();
  hadFailures = false;
  // También los IDs se resuelven a su título: los clips guardados antes solo tienen el título.
  await Promise.all([...handles, ...ids].map(async (entry) => {
    const isHandle = !CHANNEL_ID_PATTERN.test(entry);
    try {
      const { channelId, title } = await resolveChannelEntry(entry);
      ids.add(channelId);
      if (title) titles.add(normalizeChannelTitle(title));
    } catch (error) {
      hadFailures = true;
      console.warn(`[Canales vetados] No se pudo resolver ${entry}: ${error.message}.${isHandle ? ' Revisa el handle o usa su ID (UC...).' : ''}`);
    }
    // El handle también sirve como título aproximado ("@canal" ≈ creator de los clips).
    if (isHandle) titles.add(entry);
  }));
  return { ids, titles, isEmpty: ids.size === 0 && titles.size === 0 };
}

/** { ids, titles, isEmpty }. Se resuelve una vez; si algo falló, se reintenta cada 10 minutos. */
export function getBlockedChannels() {
  if (!blockedPromise || (hadFailures && Date.now() - loadedAt > RETRY_AFTER_FAILURE_MS)) {
    loadedAt = Date.now();
    blockedPromise = loadBlockedChannels().catch((error) => {
      blockedPromise = null;
      throw error;
    });
  }
  return blockedPromise;
}

/** ¿Pertenece al canal vetado? Acepta snippets de YouTube, payloads guardados o clips. */
export function isChannelBlocked(item, blocked) {
  if (!item || !blocked || blocked.isEmpty) return false;
  if (item.channelId && blocked.ids.has(item.channelId)) return true;
  const title = normalizeChannelTitle(item.channelTitle) || (typeof item.creator === 'string' ? item.creator.toLowerCase() : '');
  return Boolean(title) && blocked.titles.has(title);
}

export function withoutBlockedChannelClips(clips, blocked) {
  return blocked && !blocked.isEmpty ? clips.filter((clip) => !isChannelBlocked(clip, blocked)) : clips;
}
