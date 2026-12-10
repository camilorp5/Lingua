// Nombre del archivo de la imagen de una palabra (public/word-images/<idioma>/<nombre>.<ext>):
// la palabra en minúsculas, sin tildes ni signos; los espacios y guiones pasan a "-".
// El coreano se queda en hangul. Ejemplos: "Chapéu" → "chapeu", "guarda-roupa" → "guarda-roupa",
// "Straße" → "strasse", "de nada" → "de-nada", "사랑" → "사랑".
export function toImageFileName(word) {
  return String(word || '')
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .normalize('NFC')
    .replace(/[\s_-]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/^-+|-+$/g, '');
}

export const WORD_IMAGE_EXTENSIONS = ['webp', 'png', 'jpg', 'jpeg', 'svg'];
