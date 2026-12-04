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

/**
 * Limpia una línea de transcripción: quita etiquetas (<c>, <00:00:01.000>, <i>…),
 * decodifica entidades HTML (incluidas las doblemente codificadas como `&amp;#39;`)
 * y colapsa espacios.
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

  return text
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
