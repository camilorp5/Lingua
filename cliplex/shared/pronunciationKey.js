/**
 * Clave para relacionar una palabra con su archivo de audio de pronunciación (frontend y backend):
 * minúsculas, Unicode NFC (á compuesta o descompuesta es igual) y espacios, guiones bajos
 * o guiones como separador único ("bom dia", "bom_dia" y "Bom-Dia" → "bom dia").
 * Se ignoran signos de puntuación al inicio o al final ("¿saudade?" → "saudade").
 * Las tildes se conservan: "avó" y "avô" son palabras distintas.
 */
export function normalizePronunciationKey(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(/[\s_-]+/g, ' ')
    .trim()
    .replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, '');
}
