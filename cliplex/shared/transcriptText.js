// Utilidades de texto compartidas por el servidor (Node) y el cliente (Vite).

const NAMED_ENTITIES = {
  nbsp: ' ',
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

function decodeHtmlEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const isHex = entity[1].toLowerCase() === 'x';
      const code = Number.parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

// Anotaciones de sonido de los subtítulos (no son habla): [Música], [Aplausos], [Risas],
// [Music], [Musique], [Musik], [음악]… En los subtítulos de YouTube los corchetes solo se usan
// para esto. También las notas musicales (♪ letra de canción ♪ conserva la letra).
const BRACKET_TAG = /\[[^\]]{0,40}\]/g;
const MUSIC_NOTES = /[♪♫♬♩🎵🎶]/gu;
// Entre paréntesis solo se quitan las de sonido conocidas: un paréntesis puede ser habla real.
const SOUND_WORDS = 'm[uú]sica|music|musique|musik|aplausos?|applause|applaudissements|applausi|beifall|risas?|laughter|laughs|rires|risate|lachen|gelächter|risos|suspiros?|sighs?|silencio|silence|stille|음악|박수|웃음';
const PAREN_SOUND_TAG = new RegExp(`\\(\\s*(?:${SOUND_WORDS})(?:\\s+[^)]{0,20})?\\s*\\)`, 'giu');

/** Quita las anotaciones de sonido ([Música], (aplausos), ♪…). */
export function removeSoundTags(text) {
  return text.replace(BRACKET_TAG, ' ').replace(PAREN_SOUND_TAG, ' ').replace(MUSIC_NOTES, ' ');
}

/**
 * Limpia una línea de transcripción: quita etiquetas (<c>, <00:00:01.000>, <i>…) y
 * anotaciones de sonido ([Música], ♪…), decodifica entidades HTML (incluidas las doblemente
 * codificadas como `&amp;#39;`) y colapsa espacios. Una línea que solo era "[Música]" queda vacía.
 */
export function cleanTranscriptText(value) {
  if (typeof value !== 'string') return '';

  let text = value.replace(/<[^>]*>/g, ' ');
  // youtube-transcript a veces devuelve entidades codificadas dos veces.
  for (let pass = 0; pass < 3; pass += 1) {
    const decoded = decodeHtmlEntities(text);
    if (decoded === text) break;
    text = decoded;
  }

  return removeSoundTags(text)
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
