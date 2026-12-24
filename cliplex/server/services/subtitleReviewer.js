// Revisión automática de los subtítulos reportados. Se hace en segundo plano al llegar un reporte y,
// con los que quedaron pendientes, mientras alguien usa la app.
//
// Se vuelven a descargar los subtítulos del video y la IA mira si el fragmento se entiende:
//   - no se entiende                       → se quita el video (y se busca otro para la palabra);
//   - los nuevos son distintos y correctos → se corrigen en todas las palabras que usan el video;
//   - siguen igual y lo reportan otra vez, u otra persona → se quita: a simple vista parecen bien,
//     pero pueden estar mal transcritos o desfasados;
//   - siguen igual y es el primer reporte  → se descarta.
// Si no se pudieron descargar, el reporte sigue pendiente. `npm run review-subtitles` permite
// revisarlos a mano.

export const MAX_REVIEWS_PER_RUN = 5;
const RETRY_MS = 24 * 60 * 60 * 1000;
// Cada cuánto, como mucho, se leen los reportes pendientes mientras se usa la app.
const CHECK_INTERVAL_MS = 10 * 60 * 1000;

const comparable = (lines) => (lines || []).map((line) => line.text).join(' ')
  .toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Resolución de un reporte ('banned' | 'regenerated' | 'dismissed'), o null si aún no se sabe. */
export function decideReport(report, { downloaded, changed, verdict }) {
  if (verdict === 'broken') return 'banned';
  if (changed) return 'regenerated';
  if ((report.reporters?.length || 0) >= 2 || report.reviews > 0) return 'banned';
  return downloaded && verdict === 'ok' ? 'dismissed' : null;
}

/**
 * Dependencias: `listReports()`, `getStoredClip(report)` (el clip que muestra la app),
 * `download(videoId, lang)` → { transcript, language }, `getLines(transcript, start, end)`,
 * `judge({ lines, lang })` → 'ok' | 'broken' | null, `applyTranscript`, `ban`, `resolve`, `postpone`.
 */
export function createSubtitleReviewer(deps) {
  const { now = Date.now } = deps;
  let running = null;
  let lastCheck = -Infinity;

  async function review(report) {
    const { videoId } = report;
    const lang = report.contexts?.[0]?.lang;
    // Se juzga lo que guarda el servidor, no el texto que envió quien reportó.
    const clip = lang ? await deps.getStoredClip(report) : null;
    const start = clip?.startSec ?? report.startSec ?? 0;
    const end = clip?.endSec ?? start + 10;
    let fresh = null;
    if (lang) {
      try {
        fresh = await deps.download(videoId, lang);
      } catch (error) {
        console.warn(`[Reportes] ${videoId}: no se pudieron descargar los subtítulos (${error.message}).`);
      }
    }
    const lines = fresh ? deps.getLines(fresh.transcript, start, end) : clip?.lines || [];
    const changed = Boolean(fresh && lines.length) && comparable(lines) !== comparable(clip?.lines || report.lines);
    const verdict = lines.length ? await deps.judge({ lines, lang }) : null;
    const resolution = decideReport(report, { downloaded: Boolean(fresh), changed, verdict });

    if (resolution === 'banned') await deps.ban(report);
    if (resolution === 'regenerated') await deps.applyTranscript({ videoId, lang, ...fresh });
    if (resolution) await deps.resolve(videoId, resolution);
    else await deps.postpone(videoId);
    console.log(`[Reportes] ${videoId}: ${resolution || 'sigue pendiente'}.`);
  }

  async function run() {
    const due = (await deps.listReports())
      .filter((report) => !report.lastReviewAt || now() - Date.parse(report.lastReviewAt) >= RETRY_MS)
      .slice(0, MAX_REVIEWS_PER_RUN);
    for (const report of due) {
      try {
        await review(report);
      } catch (error) {
        console.warn(`[Reportes] ${report.videoId}: no se pudo revisar (${error.message}).`);
      }
    }
  }

  /** Revisa los pendientes sin que nadie espere. `force`: acaba de llegar un reporte. */
  function check({ force = false } = {}) {
    if (running || (!force && now() - lastCheck < CHECK_INTERVAL_MS)) return running;
    lastCheck = now();
    running = run()
      .catch((error) => console.warn(`[Reportes] No se pudieron leer: ${error.message}`))
      .finally(() => { running = null; });
    return running;
  }

  return { check };
}
