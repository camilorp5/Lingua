import { copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Red para descargar transcripciones de youtube.com.
// - youtube-transcript (primer intento) va SIEMPRE directo: es ligero y no gasta proxy.
// - yt-dlp (respaldo) usa el proxy residencial rotativo de PROXY_URL con --proxy, y solo
//   descarga subtítulos (--skip-download: nunca video ni audio).
// La YouTube Data API (googleapis.com) y Qdrant no pasan por aquí.
// YOUTUBE_PROXY_URL se acepta como nombre antiguo de la misma variable.

export function getProxyUrl(env = process.env) {
  return env.PROXY_URL?.trim() || env.YOUTUBE_PROXY_URL?.trim() || '';
}

const proxyUrl = getProxyUrl();

const DEFAULT_COOKIES_FILE = fileURLToPath(new URL('../cookies.txt', import.meta.url));
const WRITABLE_COOKIES_FILE = join(tmpdir(), 'cliplex-yt-cookies.txt');
let cookiesFile;

function describeProxy(url) {
  try {
    const { protocol, hostname, port } = new URL(url);
    return `${protocol}//${hostname}${port ? `:${port}` : ''}`;
  } catch {
    return 'URL inválida';
  }
}

// yt-dlp reescribe el archivo de cookies al terminar, y los Secret Files de Render
// (/etc/secrets) son de solo lectura: se copia una vez a una ruta temporal escribible.
function resolveCookiesFile() {
  if (cookiesFile !== undefined) return cookiesFile;

  const source = resolve(process.env.YT_DLP_COOKIES_FILE || DEFAULT_COOKIES_FILE);
  if (!existsSync(source)) {
    cookiesFile = null;
    return cookiesFile;
  }
  try {
    copyFileSync(source, WRITABLE_COOKIES_FILE);
    cookiesFile = WRITABLE_COOKIES_FILE;
  } catch (error) {
    console.warn(`[YouTube red] No se pudieron copiar las cookies (${error.message}); se usan en su ruta original.`);
    cookiesFile = source;
  }
  return cookiesFile;
}

/**
 * Argumentos de yt-dlp para bajar SOLO los subtítulos de un video (sin video ni audio),
 * a través del proxy si hay uno. Función pura: probada en server/tests/youtubeNetwork.test.js.
 */
export function buildYtDlpSubtitleArgs({ videoId, subtitleLanguages, outputTemplate, proxy = '', cookies = null }) {
  return [
    '--js-runtimes', 'node',
    ...(proxy ? ['--proxy', proxy] : []),
    ...(cookies ? ['--cookies', cookies] : []),
    '--skip-download',
    '--no-playlist',
    '--no-warnings',
    '--write-subs',
    '--write-auto-subs',
    '--sub-langs', subtitleLanguages,
    '--sub-format', 'vtt',
    '--output', outputTemplate,
    `https://www.youtube.com/watch?v=${videoId}`
  ];
}

/** Argumentos de yt-dlp con el proxy (PROXY_URL) y las cookies configurados. */
export function getYtDlpSubtitleArgs(options) {
  return buildYtDlpSubtitleArgs({ ...options, proxy: proxyUrl, cookies: resolveCookiesFile() });
}

export function logYouTubeNetworkConfig() {
  console.info(
    `[YouTube red] youtube-transcript=directo · yt-dlp proxy=${proxyUrl ? describeProxy(proxyUrl) : 'no'} `
    + `cookies=${resolveCookiesFile() ? 'sí' : 'no'}`
  );
}
