import { getUiLocale, tk } from '../../i18n/index.js';

// Textos de Lingua Music que comparten varias pantallas: géneros y países.

export const GENRE_LABELS = {
  pop: tk('Pop'),
  rock: tk('Rock'),
  urban: tk('Urbano y rap'),
  regional: tk('Regional y tradicional'),
  singer: tk('Cantautores y baladas'),
  electronic: tk('Electrónica'),
  rnb: tk('R&B y soul')
};

export function countryName(code) {
  try {
    return new Intl.DisplayNames([getUiLocale()], { type: 'region' }).of(code) || code;
  } catch {
    return code;
  }
}

/** Código de país → bandera (🇧🇷). */
export function countryFlag(code) {
  if (!/^[A-Z]{2}$/.test(code || '')) return '';
  return String.fromCodePoint(...[...code].map((char) => 0x1f1e6 + char.charCodeAt(0) - 65));
}
