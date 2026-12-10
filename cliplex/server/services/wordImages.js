// Imagen de referencia de cada palabra para las flashcards.
//
// Groq propone artículos de la Wikipedia en inglés que la ilustran (y una búsqueda); se toma la
// imagen principal de esos artículos y, como alternativas, fotos de Wikimedia Commons. Son
// imágenes libres servidas por el CDN de Wikimedia (miniaturas de ~320 px). La lista se busca
// una sola vez por palabra y se guarda para todos (disco + Qdrant).
import { generateImageQueries } from './groqService.js';
import { createGeneratedContent } from './generatedContent.js';
import { createPayloadStore } from './payloadStore.js';

const THUMB_WIDTH = 320;
const MAX_IMAGES = 6;
const REQUEST_TIMEOUT_MS = 10_000;
// Wikimedia pide identificar el cliente; genérico, sin datos del usuario.
const HEADERS = { 'User-Agent': 'LinguaLanguageApp/1.0 (educational flashcards)' };

async function fetchJson(url, fetchImpl) {
  const response = await fetchImpl(url, { headers: HEADERS, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Wikimedia respondió ${response.status}`);
  return response.json();
}

function fileTitle(name) {
  return String(name || '').replace(/^File:/, '').replace(/_/g, ' ');
}

/** Imagen principal (libre) de cada artículo, en el orden pedido. */
export async function fetchWikipediaLeadImages(titles, fetchImpl = fetch) {
  if (!titles.length) return [];
  const params = new URLSearchParams({
    action: 'query', format: 'json', prop: 'pageimages', piprop: 'thumbnail|name',
    pithumbsize: String(THUMB_WIDTH), pilicense: 'free', redirects: '1', titles: titles.join('|')
  });
  const data = await fetchJson(`https://en.wikipedia.org/w/api.php?${params}`, fetchImpl);
  const pages = Object.values(data?.query?.pages || {});
  // Respeta el orden de `titles` (siguiendo redirecciones y normalizaciones).
  const aliases = new Map();
  [...(data?.query?.normalized || []), ...(data?.query?.redirects || [])].forEach(({ from, to }) => aliases.set(from, to));
  const resolve = (title) => {
    let current = title;
    for (let step = 0; step < 3 && aliases.has(current); step += 1) current = aliases.get(current);
    return current;
  };
  return titles
    .map((title) => pages.find((page) => page.title === resolve(title)))
    .filter((page) => page?.thumbnail?.source && page.pageimage)
    .map((page) => ({
      thumb: page.thumbnail.source,
      title: fileTitle(page.pageimage),
      page: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(page.pageimage)}`
    }));
}

/** Fotos de Wikimedia Commons para una búsqueda. */
export async function searchCommonsImages(query, fetchImpl = fetch, limit = MAX_IMAGES) {
  if (!query) return [];
  const params = new URLSearchParams({
    action: 'query', format: 'json', generator: 'search', gsrnamespace: '6',
    gsrsearch: `${query} filetype:bitmap`, gsrlimit: String(limit), prop: 'imageinfo',
    iiprop: 'url', iiurlwidth: String(THUMB_WIDTH)
  });
  const data = await fetchJson(`https://commons.wikimedia.org/w/api.php?${params}`, fetchImpl);
  return Object.values(data?.query?.pages || {})
    .sort((left, right) => (left.index || 0) - (right.index || 0))
    .filter((page) => page.imageinfo?.[0]?.thumburl)
    .map((page) => ({
      thumb: page.imageinfo[0].thumburl,
      title: fileTitle(page.title),
      page: page.imageinfo[0].descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title)}`
    }));
}

export async function findWordImages({ word, lang }, { queries = generateImageQueries, fetchImpl = fetch } = {}) {
  const plan = await queries({ word, lang });
  const titles = (Array.isArray(plan?.articles) ? plan.articles : [])
    .map((title) => String(title || '').trim()).filter(Boolean).slice(0, 3);
  const [lead, commons] = await Promise.all([
    fetchWikipediaLeadImages(titles, fetchImpl).catch(() => []),
    searchCommonsImages(String(plan?.search || '').trim(), fetchImpl).catch(() => [])
  ]);
  const seen = new Set();
  const images = [...lead, ...commons].filter((image) => {
    if (seen.has(image.title)) return false;
    seen.add(image.title);
    return true;
  }).slice(0, MAX_IMAGES);
  // Una lista vacía también se guarda: no se vuelve a buscar cada vez.
  return { images };
}

export function createWordImagesService({ queries, fetchImpl, store = createPayloadStore('images') } = {}) {
  return createGeneratedContent({
    namespace: 'word-images',
    store,
    generate: ({ word, lang }) => findWordImages({ word, lang }, { queries, fetchImpl })
  });
}

export const getWordImages = createWordImagesService();
