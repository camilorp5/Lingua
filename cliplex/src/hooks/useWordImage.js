import wordImages from 'virtual:word-images';
import { toImageFileName } from '../utils/wordImageName.js';

/** Ruta de la imagen de la palabra en public/word-images/<idioma>/, o null si no hay. */
export function getWordImageUrl(word, lang) {
  const file = wordImages[lang]?.[toImageFileName(word)];
  return file ? `/word-images/${lang}/${encodeURIComponent(file)}` : null;
}

/**
 * Imagen de referencia de una palabra: la que subió o pegó el usuario en este dispositivo o, si no, la
 * de la app (public/word-images/<idioma>/<palabra>.<ext>). `{ hidden: true }` la oculta.
 */
export default function useWordImage(word, lang, chosen) {
  if (chosen?.hidden) return { image: null, hasDefault: Boolean(getWordImageUrl(word, lang)) };
  if (chosen?.dataUrl) return { image: { src: chosen.dataUrl, uploaded: true }, hasDefault: Boolean(getWordImageUrl(word, lang)) };
  // Dirección de una imagen pegada (se muestra desde su web, sin guardarla en el dispositivo).
  if (chosen?.url) return { image: { src: chosen.url, uploaded: true }, hasDefault: Boolean(getWordImageUrl(word, lang)) };
  const src = word ? getWordImageUrl(word, lang) : null;
  return { image: src ? { src } : null, hasDefault: Boolean(src) };
}
