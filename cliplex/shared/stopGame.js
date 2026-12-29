// Reglas del juego Stop (tutti frutti) de Lingua Team, iguales en el servidor (que decide) y en la app
// (que avisa mientras se escribe). Funciones puras: server/tests/teamGame.test.js.

export const MIN_CATEGORIES = 3;
export const MAX_CATEGORIES = 8;
export const MAX_CATEGORY_LENGTH = 24;
export const MAX_ANSWER_LENGTH = 40;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 12;
export const ROUND_OPTIONS = [3, 5, 8];
export const SECONDS_OPTIONS = [60, 90, 120];
export const UNIQUE_POINTS = 10;
export const REPEATED_POINTS = 5;

// Letras: sin las que apenas empiezan palabras en cada idioma. Categorías: en el idioma del grupo;
// las 5 primeras salen elegidas. Artículos: «el perro» vale para la P.
export const STOP_LANGUAGES = {
  en: {
    letters: [...'ABCDEFGHILMNOPRSTW'],
    categories: ['Name', 'Country or city', 'Animal', 'Food or drink', 'Object', 'Job', 'Verb', 'Adjective', 'Clothes', 'Sport or hobby', 'Part of the body', 'In nature', 'At home', 'Film or series'],
    articles: /^(the|an?|to) /
  },
  es: {
    letters: [...'ABCDEFGILMNOPRSTV'],
    categories: ['Nombre', 'País o ciudad', 'Animal', 'Comida o bebida', 'Objeto', 'Profesión', 'Verbo', 'Adjetivo', 'Ropa', 'Deporte o afición', 'Parte del cuerpo', 'En la naturaleza', 'En casa', 'Película o serie'],
    articles: /^(el|la|los|las|una?|unos|unas) /
  },
  pt: {
    letters: [...'ABCDEFGILMNOPRSTV'],
    categories: ['Nome', 'País ou cidade', 'Animal', 'Comida ou bebida', 'Objeto', 'Profissão', 'Verbo', 'Adjetivo', 'Roupa', 'Esporte ou hobby', 'Parte do corpo', 'Na natureza', 'Em casa', 'Filme ou série'],
    articles: /^(os?|as?|uma?|uns|umas) /
  },
  it: {
    letters: [...'ABCDEFGILMNOPRSTV'],
    categories: ['Nome', 'Paese o città', 'Animale', 'Cibo o bevanda', 'Oggetto', 'Professione', 'Verbo', 'Aggettivo', 'Vestiti', 'Sport o hobby', 'Parte del corpo', 'Nella natura', 'In casa', 'Film o serie'],
    articles: /^((il|lo|la|i|gli|le|un|uno|una) |(l|un)')/
  },
  de: {
    letters: [...'ABDEFGHKLMNPRSTW'],
    categories: ['Name', 'Land oder Stadt', 'Tier', 'Essen oder Getränk', 'Gegenstand', 'Beruf', 'Verb', 'Adjektiv', 'Kleidung', 'Sport oder Hobby', 'Körperteil', 'In der Natur', 'Zu Hause', 'Film oder Serie'],
    articles: /^(der|die|das|ein|eine) /
  },
  fr: {
    letters: [...'ABCDEFGILMNOPRSTV'],
    categories: ['Prénom', 'Pays ou ville', 'Animal', 'Plat ou boisson', 'Objet', 'Métier', 'Verbe', 'Adjectif', 'Vêtement', 'Sport ou loisir', 'Partie du corps', 'Dans la nature', 'À la maison', 'Film ou série'],
    articles: /^((le|la|les|une?|des) |l')/
  },
  ko: {
    letters: [...'ㄱㄴㄷㅁㅂㅅㅇㅈㅊㅍㅎ'],
    categories: ['이름', '나라나 도시', '동물', '음식이나 음료', '물건', '직업', '동사', '형용사', '옷', '운동이나 취미', '몸', '자연', '집 안', '영화나 드라마'],
    articles: null
  }
};

const HANGUL_INITIALS = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
const TENSE_INITIALS = { ㄲ: 'ㄱ', ㄸ: 'ㄷ', ㅃ: 'ㅂ', ㅆ: 'ㅅ', ㅉ: 'ㅈ' };

/** Primera letra en mayúscula y sin tildes; en coreano, la consonante inicial de la sílaba. */
export function getInitial(text) {
  const [first = ''] = String(text).normalize('NFC');
  const code = first.codePointAt(0) - 0xac00;
  if (code >= 0 && code < 11172) {
    const initial = HANGUL_INITIALS[Math.floor(code / 588)];
    return TENSE_INITIALS[initial] || initial;
  }
  return first.replace(/œ/i, 'O').replace(/æ/i, 'A').normalize('NFD').charAt(0).toUpperCase();
}

// Minúsculas, sin tildes, signos iniciales ni artículo: así se comparan dos respuestas.
function simplify(answer) {
  return String(answer ?? '').normalize('NFC').toLocaleLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ').trim()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}
const stripArticle = (text, lang) => (STOP_LANGUAGES[lang].articles ? text.replace(STOP_LANGUAGES[lang].articles, '') : text);

/** ¿Empieza por la letra de la ronda? Con o sin artículo («Los Ángeles» vale para L y para A). */
export function startsWithLetter(answer, letter, lang) {
  const text = simplify(answer);
  // Al menos dos letras (una sílaba en coreano): «p» no es una palabra.
  if ([...text].length < (lang === 'ko' ? 1 : 2)) return false;
  return getInitial(text) === letter || getInitial(stripArticle(text, lang)) === letter;
}

/** Forma para saber si dos personas escribieron lo mismo. */
export function getAnswerKey(answer, lang) {
  const text = stripArticle(simplify(answer), lang);
  return lang === 'ko' ? text.replace(/\s/g, '') : text.normalize('NFD').replace(/\p{M}/gu, '');
}

/**
 * Puntos de una ronda. `answers`: { [jugador]: [texto por categoría] }; `isRejected(jugador, categoría)`:
 * los demás la votaron en contra. Única = 10, repetida = 5, vacía, con otra letra o rechazada = 0.
 */
export function scoreRound({ answers, categoryCount, letter, lang, isRejected = () => false }) {
  const players = Object.keys(answers);
  const result = Object.fromEntries(players.map((id) => [id, Array(categoryCount).fill(0)]));
  for (let category = 0; category < categoryCount; category += 1) {
    const valid = players.filter((id) => startsWithLetter(answers[id][category], letter, lang) && !isRejected(id, category));
    const keys = valid.map((id) => getAnswerKey(answers[id][category], lang));
    valid.forEach((id, index) => {
      result[id][category] = keys.filter((key) => key === keys[index]).length > 1 ? REPEATED_POINTS : UNIQUE_POINTS;
    });
  }
  return result;
}
