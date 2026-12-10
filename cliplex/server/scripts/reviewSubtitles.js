// Revisa los subtítulos que los usuarios reportaron desde el menú ⋮ del feed.
// Se ejecuta desde tu red local, con las variables de producción de Qdrant en .env, igual que
// refresh-videos (regenerar descarga subtítulos de YouTube).
//
// Uso:
//   npm run review-subtitles                                # lista los reportes pendientes
//   npm run review-subtitles -- --all                       # también los ya revisados
//   npm run review-subtitles -- --regenerate ID1,ID2        # vuelve a descargar sus subtítulos
//   npm run review-subtitles -- --regenerate all            # todos los pendientes
//   npm run review-subtitles -- --ban ID1                   # subtítulos sin arreglo: prohíbe el video
//   npm run review-subtitles -- --dismiss ID1               # reporte sin fundamento: se descarta
//   (cualquiera de los anteriores con --dry-run solo muestra qué haría)
//
// Regenerar = borrar la transcripción del video de la caché de Qdrant, limpiar la caché de
// búsquedas de sus palabras (local y CLIPLEX_ADMIN_URLS) y volver a buscar esas palabras. Se
// muestran los subtítulos reportados junto a los nuevos para comprobar si cambiaron.
import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { findClipsForWord } from '../services/youtubeService.js';
import { banVideos, deleteCachedTranscripts, isValidVideoId } from '../services/bannedVideos.js';
import { listSubtitleReports, resolveSubtitleReports } from '../services/subtitleReports.js';
import { purgeSearchCacheForWord } from '../cache/searchCache.js';
import { purgeRemoteServers } from './lib/remoteCache.js';

const USAGE = 'Uso: npm run review-subtitles -- [--all] [--regenerate <id,id…|all>] [--ban <id,id…>] [--dismiss <id,id…>] [--dry-run]';

export function parseArgs(argv) {
  const options = { all: false, regenerate: [], ban: [], dismiss: [], dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const nextIds = () => {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`Falta el valor de ${arg}`);
      index += 1;
      return value.split(',').map((id) => id.trim()).filter(Boolean);
    };
    if (arg === '--all') options.all = true;
    else if (arg === '--regenerate') options.regenerate.push(...nextIds());
    else if (arg === '--ban') options.ban.push(...nextIds());
    else if (arg === '--dismiss') options.dismiss.push(...nextIds());
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--help' || arg === '-h') throw new Error('');
    else throw new Error(`Opción desconocida: ${arg}`);
  }
  return options;
}

function formatTime(seconds = 0) {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function youtubeLink({ videoId, startSec }) {
  return `https://www.youtube.com/watch?v=${videoId}&t=${Math.floor(startSec || 0)}s`;
}

function printLines(lines, indent = '      ') {
  if (!lines?.length) {
    console.log(`${indent}(sin líneas)`);
    return;
  }
  lines.forEach((line) => console.log(`${indent}[${formatTime(line.startSec)}] ${line.text}`));
}

function printReport(report) {
  const words = (report.contexts || []).map(({ word, lang }) => `${word} (${lang})`).join(', ') || '—';
  const state = report.status === 'resolved' ? ` · revisado: ${report.resolution}` : '';
  console.log(`\n▸ ${report.videoId} · ${report.reportCount} reporte(s) de ${report.reporters?.length || 0} perfil(es)${state}`);
  console.log(`    ${youtubeLink(report)}`);
  console.log(`    Palabras: ${words} · último reporte: ${report.lastReportedAt?.slice(0, 16).replace('T', ' ')}`);
  console.log('    Subtítulos que se vieron:');
  printLines(report.lines);
}

// Vuelve a buscar las palabras de los reportes sin caché. Devuelve los clips nuevos por palabra.
async function researchWords(contexts) {
  const results = new Map();
  for (const { word, lang } of contexts) {
    const key = `${lang}:${word}`;
    if (results.has(key)) continue;
    try {
      await purgeSearchCacheForWord(lang, word);
      await purgeRemoteServers(word, lang);
      const clips = await findClipsForWord(word, lang);
      results.set(key, clips);
      console.log(`  ✓ "${word}" (${lang}): ${clips.length} clips.`);
    } catch (error) {
      results.set(key, null);
      console.error(`  ✗ "${word}" (${lang}): ${error.message}`);
    }
  }
  return results;
}

function selectReports(ids, pending) {
  if (ids.length === 1 && ids[0] === 'all') return pending;
  const invalid = ids.filter((id) => !isValidVideoId(id));
  if (invalid.length) throw new Error(`IDs de video no válidos: ${invalid.join(', ')}`);
  const byId = new Map(pending.map((report) => [report.videoId, report]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length) console.warn(`! Sin reporte pendiente (se ignoran): ${missing.join(', ')}`);
  return ids.filter((id) => byId.has(id)).map((id) => byId.get(id));
}

async function regenerate(reports, dryRun) {
  console.log(`\nRegenerar subtítulos de ${reports.length} video(s)${dryRun ? ' (simulación)' : ''}:`);
  reports.forEach((report) => console.log(`  · ${report.videoId}`));
  if (dryRun || !reports.length) return 0;

  await deleteCachedTranscripts(reports.map((report) => report.videoId));
  console.log('  · Transcripciones borradas de la caché de Qdrant.');
  const results = await researchWords(reports.flatMap((report) => report.contexts || []));

  for (const report of reports) {
    console.log(`\n▸ ${report.videoId} · ${youtubeLink(report)}`);
    console.log('    Antes (reportado):');
    printLines(report.lines);
    const newClip = (report.contexts || [])
      .flatMap(({ word, lang }) => results.get(`${lang}:${word}`) || [])
      .find((clip) => clip.videoId === report.videoId);
    console.log('    Ahora:');
    if (newClip) printLines(newClip.lines);
    else console.log('      (el video ya no sale en los resultados de sus palabras)');
  }

  await resolveSubtitleReports(reports.map((report) => report.videoId), 'regenerated');
  console.log('\nSi los subtítulos siguen mal, prohíbe el video con --ban <id>.');
  return [...results.values()].some((clips) => clips === null) ? 1 : 0;
}

async function ban(reports, dryRun) {
  console.log(`\nProhibir ${reports.length} video(s)${dryRun ? ' (simulación)' : ''}: ${reports.map((r) => r.videoId).join(', ')}`);
  if (dryRun || !reports.length) return 0;
  await banVideos(reports.map((report) => ({
    videoId: report.videoId,
    word: report.contexts?.[0]?.word,
    lang: report.contexts?.[0]?.lang,
    source: 'subtitles'
  })));
  await resolveSubtitleReports(reports.map((report) => report.videoId), 'banned');
  // Rellenar el hueco que dejan en sus palabras, como refresh-videos.
  const results = await researchWords(reports.flatMap((report) => report.contexts || []));
  return [...results.values()].some((clips) => clips === null) ? 1 : 0;
}

async function dismiss(reports, dryRun) {
  console.log(`\nDescartar ${reports.length} reporte(s)${dryRun ? ' (simulación)' : ''}: ${reports.map((r) => r.videoId).join(', ')}`);
  if (dryRun || !reports.length) return 0;
  await resolveSubtitleReports(reports.map((report) => report.videoId), 'dismissed');
  return 0;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message ? `${error.message}\n` : ''}${USAGE}`);
    return 1;
  }

  const hasAction = options.regenerate.length || options.ban.length || options.dismiss.length;
  if (!hasAction) {
    const reports = await listSubtitleReports({ status: options.all ? null : 'pending' });
    if (!reports.length) {
      console.log(options.all ? 'No hay reportes de subtítulos.' : 'No hay reportes de subtítulos pendientes.');
      return 0;
    }
    console.log(`${reports.length} reporte(s)${options.all ? '' : ' pendientes'}:`);
    reports.forEach(printReport);
    console.log(`\nSiguiente paso: --regenerate <id>, --ban <id> o --dismiss <id> (ver --help).`);
    return 0;
  }

  const pending = await listSubtitleReports({ status: 'pending' });
  let code = 0;
  try {
    if (options.regenerate.length) code = (await regenerate(selectReports(options.regenerate, pending), options.dryRun)) || code;
    if (options.ban.length) code = (await ban(selectReports(options.ban, pending), options.dryRun)) || code;
    if (options.dismiss.length) code = (await dismiss(selectReports(options.dismiss, pending), options.dryRun)) || code;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
  return code;
}

// Solo se ejecuta como comando (las pruebas importan parseArgs).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (error) => {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  });
}
