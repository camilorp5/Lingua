import { copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetch as undiciFetch, ProxyAgent } from 'undici';

// Configuración de red solo para descargar transcripciones de youtube.com.
// La YouTube Data API (googleapis.com) y Qdrant no pasan por aquí: no los bloquean
// y así no se gasta ancho de banda del proxy.

const proxyUrl = process.env.YOUTUBE_PROXY_URL?.trim() || '';
const proxyAgent = proxyUrl ? new ProxyAgent(proxyUrl) : null;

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

export function youtubeFetch(input, options = {}) {
  return proxyAgent
    ? undiciFetch(input, { ...options, dispatcher: proxyAgent })
    : fetch(input, options);
}

export function getYtDlpNetworkArgs() {
  const args = [];
  if (proxyUrl) args.push('--proxy', proxyUrl);
  const cookies = resolveCookiesFile();
  if (cookies) args.push('--cookies', cookies);
  return args;
}

export function logYouTubeNetworkConfig() {
  console.info(
    `[YouTube red] proxy=${proxyUrl ? describeProxy(proxyUrl) : 'no'} `
    + `cookies=${resolveCookiesFile() ? 'sí' : 'no'}`
  );
}
