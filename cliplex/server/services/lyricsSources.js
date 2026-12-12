// Fuentes externas de letras para Lingua Music, después de los subtítulos de YouTube:
//   1. LRCLIB (lrclib.net): letras sincronizadas (formato LRC) y, si no, la letra sin tiempos.
//   2. lyrics.ovh: letra sin tiempos.
// Las dos son gratuitas y sin clave. Las funciones de análisis son puras (server/tests/music.test.js).
import { cleanTranscriptText } from '../../shared/transcriptText.js';

const LRCLIB_URL = 'https://lrclib.net/api';
const LYRICS_OVH_URL = 'https://api.lyrics.ovh/v1';
const REQUEST_TIMEOUT_MS = 8000;
// Cliente genérico (LRCLIB pide identificarse con un User-Agent).
const USER_AGENT = 'Lingua-Music/1.0';
// Diferencia máxima de duración (s) entre el video y la pista de LRCLIB para fiarse de los tiempos.
export const MAX_DURATION_DIFF_SEC = 10;
// Duración de la última línea de una letra LRC (no tiene siguiente que marque su final).
const LAST_LINE_SECONDS = 6;

/** Error de red o del servicio (no «no hay letra»): no se guarda en caché para reintentar. */
export class LyricsSourceUnavailable extends Error {}

/** Duración ISO 8601 de YouTube (PT3M25S) → segundos, o null. */
export function parseIsoDuration(value) {
  const match = String(value || '').match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match || value === 'P' || value === 'PT') return null;
  const [, days = 0, hours = 0, minutes = 0, seconds = 0] = match.map((part) => Number(part || 0));
  return days * 86400 + hours * 3600 + minutes * 60 + seconds;
}

/**
 * Letra LRC → líneas { text, startSec, endSec }. Admite varias marcas por línea
 * ("[00:12.00][01:30.00] estribillo"), la etiqueta [offset:±ms] y líneas vacías (pausas, que
 * cierran la línea anterior). Ignora las etiquetas de metadatos ([ar:], [ti:]…).
 */
export function parseLrc(text) {
  const source = String(text || '');
  const offsetMatch = source.match(/^\[offset:\s*([+-]?\d+)\s*\]/im);
  // En LRC un offset positivo adelanta la letra.
  const offsetSec = offsetMatch ? -Number(offsetMatch[1]) / 1000 : 0;
  const stamps = [];
  for (const rawLine of source.split(/\r?\n/)) {
    const times = [...rawLine.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (!times.length) continue;
    const lyric = cleanTranscriptText(rawLine.replace(/\[[^\]]*\]/g, ''));
    for (const [, minutes, seconds] of times) {
      const startSec = Math.max(0, Number(minutes) * 60 + Number(seconds.replace(':', '.')) + offsetSec);
      if (Number.isFinite(startSec)) stamps.push({ text: lyric, startSec: Math.round(startSec * 100) / 100 });
    }
  }
  stamps.sort((left, right) => left.startSec - right.startSec);
  const lines = [];
  stamps.forEach((stamp, index) => {
    if (!stamp.text) return;
    const next = stamps[index + 1];
    lines.push({
      text: stamp.text,
      startSec: stamp.startSec,
      endSec: next ? next.startSec : Math.round((stamp.startSec + LAST_LINE_SECONDS) * 100) / 100
    });
  });
  return lines;
}

/** Letra sin tiempos → líneas { text } (sin vacías ni anotaciones). */
export function parsePlainLyrics(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => cleanTranscriptText(line))
    .filter(Boolean)
    .map((line) => ({ text: line }));
}

function normalize(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** ¿Se parecen dos nombres? (uno contiene al otro, sin tildes ni signos). */
function similar(left, right) {
  const a = normalize(left);
  const b = normalize(right);
  return Boolean(a && b) && (a.includes(b) || b.includes(a));
}

/**
 * Mejor resultado de LRCLIB para una canción: el título debe parecerse; se prefieren los que
 * tienen letra sincronizada y duración cercana a la del video (si la diferencia supera
 * MAX_DURATION_DIFF_SEC, los tiempos no valen: se usa solo como letra sin sincronizar).
 * Devuelve { lines, synced } o null.
 */
export function pickLrclibLyrics(results, { title, durationSec } = {}) {
  const candidates = (Array.isArray(results) ? results : [])
    .filter((item) => item && !item.instrumental && (item.syncedLyrics || item.plainLyrics))
    .filter((item) => !title || similar(item.trackName || item.name, title));
  const diff = (item) => (Number.isFinite(durationSec) && Number.isFinite(item.duration)
    ? Math.abs(item.duration - durationSec)
    : 0);
  const synced = candidates
    .filter((item) => item.syncedLyrics && diff(item) <= MAX_DURATION_DIFF_SEC)
    .sort((left, right) => diff(left) - diff(right));
  for (const item of synced) {
    const lines = parseLrc(item.syncedLyrics);
    if (lines.length) return { lines, synced: true };
  }
  const plain = [...candidates].sort((left, right) => diff(left) - diff(right));
  for (const item of plain) {
    const lines = parsePlainLyrics(item.plainLyrics || String(item.syncedLyrics || '').replace(/\[[^\]]*\]/g, ''));
    if (lines.length) return { lines, synced: false };
  }
  return null;
}

async function getJson(url, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch (error) {
    throw new LyricsSourceUnavailable(error.message);
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new LyricsSourceUnavailable(`HTTP ${response.status}`);
  return response.json().catch(() => null);
}

/**
 * Letra de LRCLIB. Prueba «artista + título», el orden inverso (hay videos «Canción - Artista»)
 * y, por último, una búsqueda libre. Devuelve { lines, synced } o null.
 */
export async function fetchLrclibLyrics({ title, artist, durationSec }, { fetchImpl = fetch } = {}) {
  const attempts = [];
  if (title && artist) {
    attempts.push({ params: { track_name: title, artist_name: artist }, title });
    attempts.push({ params: { track_name: artist, artist_name: title }, title: artist });
  }
  attempts.push({ params: { q: [artist, title].filter(Boolean).join(' ') }, title });
  for (const attempt of attempts) {
    const results = await getJson(`${LRCLIB_URL}/search?${new URLSearchParams(attempt.params)}`, fetchImpl);
    const picked = pickLrclibLyrics(results, { title: attempt.title, durationSec });
    if (picked) return picked;
  }
  return null;
}

/** Letra sin tiempos de lyrics.ovh (prueba también el orden inverso). { lines, synced } o null. */
export async function fetchLyricsOvh({ title, artist }, { fetchImpl = fetch } = {}) {
  if (!title || !artist) return null;
  for (const [first, second] of [[artist, title], [title, artist]]) {
    const data = await getJson(`${LYRICS_OVH_URL}/${encodeURIComponent(first)}/${encodeURIComponent(second)}`, fetchImpl);
    // lyrics.ovh antepone a veces «Paroles de la chanson X par Y»: no es letra.
    const lines = parsePlainLyrics(data?.lyrics).filter((line) => !/^paroles de la chanson\b/i.test(line.text));
    if (lines.length) return { lines, synced: false };
  }
  return null;
}
