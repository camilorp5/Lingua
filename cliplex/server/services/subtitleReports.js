// Reportes de subtítulos con errores, enviados desde el menú ⋮ de cada video del feed.
//
// Se guardan en Qdrant, en una colección propia (como la lista de prohibidos), para que no se
// pierdan con los deploys de Render. Un punto por video: si varios perfiles reportan el mismo
// video se acumulan en él. `npm run review-subtitles` los lista y permite regenerar los
// subtítulos, prohibir el video o descartar el reporte.
import { getQdrantConfig, getVideoPointId, qdrantRequest } from './qdrantClient.js';
import { isValidVideoId } from './bannedVideos.js';

export const REPORT_STATUSES = ['pending', 'resolved'];
export const REPORT_RESOLUTIONS = ['regenerated', 'banned', 'dismissed'];
const MAX_REPORTERS = 100;
const MAX_CONTEXTS = 20;
const MAX_LINES = 30;
const MAX_LINE_LENGTH = 300;

let collectionReady = null;

function getReportsConfig() {
  const config = getQdrantConfig();
  return {
    ...config,
    collection: process.env.QDRANT_SUBTITLE_REPORTS_COLLECTION || `${config.collection}-subtitle-reports`
  };
}

async function ensureReportsCollection(config) {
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

/** Deja solo las líneas válidas (texto + tiempos) y con tamaño acotado. */
export function sanitizeReportedLines(lines) {
  if (!Array.isArray(lines)) return [];
  return lines.slice(0, MAX_LINES)
    .filter((line) => typeof line?.text === 'string' && line.text.trim())
    .map((line) => ({
      text: line.text.trim().slice(0, MAX_LINE_LENGTH),
      ...(Number.isFinite(line.startSec) ? { startSec: Math.max(0, line.startSec) } : {}),
      ...(Number.isFinite(line.endSec) ? { endSec: Math.max(0, line.endSec) } : {})
    }));
}

/**
 * Une un reporte nuevo con el que ya había para ese video (función pura, para las pruebas).
 * Un reporte nuevo sobre un video ya revisado lo vuelve a dejar pendiente: si siguen
 * reportándolo, la revisión no lo arregló.
 */
export function mergeSubtitleReport(existing, { videoId, profileId, word, lang, startSec, lines }, now = new Date()) {
  const reportedAt = now.toISOString();
  const reporters = [...new Set([...(existing?.reporters || []), profileId])].slice(-MAX_REPORTERS);

  const contexts = [...(existing?.contexts || [])];
  if (word && lang && !contexts.some((context) => context.word === word && context.lang === lang)) {
    contexts.push({ word, lang });
  }

  const sanitizedLines = sanitizeReportedLines(lines);
  // Veces que ya se revisó y lo han vuelto a reportar.
  const reviews = (existing?.reviews || 0) + (existing?.status === 'resolved' ? 1 : 0);
  return {
    videoId,
    status: 'pending',
    reporters,
    reportCount: (existing?.reportCount || 0) + 1,
    contexts: contexts.slice(-MAX_CONTEXTS),
    startSec: Number.isFinite(startSec) ? Math.max(0, startSec) : existing?.startSec ?? 0,
    // Los subtítulos tal y como los vio quien reportó (los más recientes).
    lines: sanitizedLines.length ? sanitizedLines : existing?.lines || [],
    firstReportedAt: existing?.firstReportedAt || reportedAt,
    lastReportedAt: reportedAt,
    ...(reviews ? { reviews } : {})
  };
}

async function getReport(config, videoId) {
  const data = await qdrantRequest(config, `/points/${getVideoPointId(videoId)}`, { allowNotFound: true });
  return data?.result?.payload || null;
}

/** Guarda (o suma) un reporte de subtítulos. Devuelve el reporte resultante. */
export async function reportSubtitles(report) {
  if (!isValidVideoId(report?.videoId)) throw new Error('Video inválido');
  const config = getReportsConfig();
  await ensureReportsCollection(config);
  const merged = mergeSubtitleReport(await getReport(config, report.videoId), report);
  await qdrantRequest(config, '/points?wait=true', {
    method: 'PUT',
    body: { points: [{ id: getVideoPointId(report.videoId), vector: [1], payload: merged }] }
  });
  return merged;
}

/** Reportes guardados; por defecto solo los pendientes, del más reportado al menos. */
export async function listSubtitleReports({ status = 'pending' } = {}) {
  const config = getReportsConfig();
  await ensureReportsCollection(config);
  const reports = [];
  let offset;
  do {
    const data = await qdrantRequest(config, '/points/scroll', {
      method: 'POST',
      body: {
        limit: 250,
        with_payload: true,
        with_vector: false,
        ...(offset == null ? {} : { offset })
      }
    });
    for (const point of data?.result?.points || []) {
      // Se filtra aquí y no en Qdrant: filtrar por un campo sin índice puede estar prohibido
      // (strict mode de Qdrant Cloud) y la colección es pequeña.
      if (!isValidVideoId(point.payload?.videoId)) continue;
      if (!status || point.payload.status === status) reports.push(point.payload);
    }
    offset = data?.result?.next_page_offset;
  } while (offset !== undefined && offset !== null);

  return reports.sort((left, right) => (
    right.reportCount - left.reportCount || String(right.lastReportedAt).localeCompare(String(left.lastReportedAt))
  ));
}

/** La revisión automática no pudo decidir: anota cuándo se intentó para no repetirla enseguida. */
export async function postponeSubtitleReport(videoId) {
  const config = getReportsConfig();
  await ensureReportsCollection(config);
  await qdrantRequest(config, '/points/payload?wait=true', {
    method: 'POST',
    body: { payload: { lastReviewAt: new Date().toISOString() }, points: [getVideoPointId(videoId)] }
  });
}

/** Marca reportes como revisados con su resolución (regenerated | banned | dismissed). */
export async function resolveSubtitleReports(videoIds, resolution) {
  if (!REPORT_RESOLUTIONS.includes(resolution)) throw new Error(`Resolución desconocida: ${resolution}`);
  const ids = videoIds.filter(isValidVideoId);
  if (!ids.length) return;
  const config = getReportsConfig();
  await ensureReportsCollection(config);
  await qdrantRequest(config, '/points/payload?wait=true', {
    method: 'POST',
    body: {
      payload: { status: 'resolved', resolution, resolvedAt: new Date().toISOString() },
      points: ids.map(getVideoPointId)
    }
  });
}
