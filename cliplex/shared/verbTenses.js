// Qué tiempos verbales se practican en cada idioma y con qué personas (servidor y app).
//
// La lista la decide la app, no la IA: son los tiempos que más se usan al hablar, con el nombre que
// reciben en el propio idioma. `core`: los primeros que se practican (presente, pasado y futuro).
// `use`: para qué sirve (la app lo explica en el idioma de la interfaz). `starts`: el auxiliar de
// cada persona en los tiempos que lo llevan fijo; sirve para detectar errores de la IA.
//
// Cambiar tiempos o personas exige subir CONJUGATION_VERSION: las tablas guardadas quedan obsoletas.
export const CONJUGATION_VERSION = 'v1';

const same = (value, count) => Array(count).fill(value);

export const VERB_LANGUAGES = {
  en: {
    persons: ['I', 'you', 'he/she/it', 'we', 'they'],
    tenses: [
      { id: 'present', name: 'Present simple', use: 'present', core: true },
      { id: 'past', name: 'Past simple', use: 'past', core: true },
      { id: 'future', name: 'Future (will)', use: 'future', core: true, starts: same('will', 5) },
      { id: 'continuous', name: 'Present continuous', use: 'now', starts: ['am', 'are', 'is', 'are', 'are'] },
      { id: 'perfect', name: 'Present perfect', use: 'perfect', starts: ['have', 'have', 'has', 'have', 'have'] },
      { id: 'conditional', name: 'Conditional (would)', use: 'conditional', starts: same('would', 5) }
    ],
    common: ['be', 'have', 'do', 'go', 'get', 'make', 'know', 'think', 'take', 'see', 'come', 'want']
  },
  es: {
    persons: ['yo', 'tú', 'él/ella/usted', 'nosotros', 'ellos/ustedes'],
    tenses: [
      { id: 'present', name: 'Presente', use: 'present', core: true },
      { id: 'past', name: 'Pretérito indefinido', use: 'past', core: true },
      { id: 'future', name: 'Futuro', use: 'future', core: true },
      { id: 'imperfect', name: 'Pretérito imperfecto', use: 'imperfect' },
      { id: 'conditional', name: 'Condicional', use: 'conditional' },
      { id: 'subjunctive', name: 'Presente de subjuntivo', use: 'subjunctive' }
    ],
    common: ['ser', 'estar', 'tener', 'hacer', 'ir', 'poder', 'decir', 'querer', 'ver', 'venir', 'saber', 'hablar']
  },
  pt: {
    persons: ['eu', 'você/ele/ela', 'nós', 'vocês/eles/elas'],
    tenses: [
      { id: 'present', name: 'Presente', use: 'present', core: true },
      { id: 'past', name: 'Pretérito perfeito', use: 'past', core: true },
      // En Brasil el futuro se dice casi siempre con «ir» + infinitivo.
      { id: 'future', name: 'Futuro com “ir”', use: 'future', core: true, starts: ['vou', 'vai', 'vamos', 'vão'] },
      { id: 'imperfect', name: 'Pretérito imperfeito', use: 'imperfect' },
      { id: 'conditional', name: 'Futuro do pretérito', use: 'conditional' },
      { id: 'subjunctive', name: 'Presente do subjuntivo', use: 'subjunctive' }
    ],
    common: ['ser', 'estar', 'ter', 'fazer', 'ir', 'poder', 'dizer', 'querer', 'ver', 'vir', 'saber', 'falar']
  },
  it: {
    persons: ['io', 'tu', 'lui/lei', 'noi', 'voi', 'loro'],
    tenses: [
      { id: 'present', name: 'Presente', use: 'present', core: true },
      { id: 'past', name: 'Passato prossimo', use: 'past', core: true },
      { id: 'future', name: 'Futuro semplice', use: 'future', core: true },
      { id: 'imperfect', name: 'Imperfetto', use: 'imperfect' },
      { id: 'conditional', name: 'Condizionale presente', use: 'conditional' },
      { id: 'subjunctive', name: 'Congiuntivo presente', use: 'subjunctive' }
    ],
    common: ['essere', 'avere', 'fare', 'andare', 'potere', 'dire', 'volere', 'vedere', 'venire', 'sapere', 'dovere', 'parlare']
  },
  de: {
    persons: ['ich', 'du', 'er/sie/es', 'wir', 'ihr', 'sie/Sie'],
    tenses: [
      { id: 'present', name: 'Präsens', use: 'present', core: true },
      { id: 'past', name: 'Perfekt', use: 'past', core: true },
      { id: 'future', name: 'Futur I', use: 'future', core: true, starts: ['werde', 'wirst', 'wird', 'werden', 'werdet', 'werden'] },
      { id: 'preterite', name: 'Präteritum', use: 'narrative' },
      { id: 'conditional', name: 'Konjunktiv II', use: 'conditional' }
    ],
    common: ['sein', 'haben', 'werden', 'machen', 'gehen', 'können', 'sagen', 'wollen', 'sehen', 'kommen', 'wissen', 'sprechen']
  },
  fr: {
    persons: ['je', 'tu', 'il/elle/on', 'nous', 'vous', 'ils/elles'],
    tenses: [
      { id: 'present', name: 'Présent', use: 'present', core: true },
      { id: 'past', name: 'Passé composé', use: 'past', core: true },
      { id: 'future', name: 'Futur proche', use: 'future', core: true, starts: ['vais', 'vas', 'va', 'allons', 'allez', 'vont'] },
      { id: 'imperfect', name: 'Imparfait', use: 'imperfect' },
      { id: 'future-simple', name: 'Futur simple', use: 'later' },
      { id: 'conditional', name: 'Conditionnel présent', use: 'conditional' }
    ],
    common: ['être', 'avoir', 'faire', 'aller', 'pouvoir', 'dire', 'vouloir', 'voir', 'venir', 'savoir', 'devoir', 'parler']
  },
  ko: {
    // El verbo no cambia con la persona sino con el trato.
    persons: ['해요체', '해체 (반말)', '합니다체'],
    levels: true,
    tenses: [
      { id: 'present', name: '현재', use: 'present', core: true },
      { id: 'past', name: '과거', use: 'past', core: true },
      { id: 'future', name: '미래 (-(으)ㄹ 거예요)', use: 'future', core: true },
      { id: 'continuous', name: '현재 진행 (-고 있어요)', use: 'now' },
      { id: 'wish', name: '희망 (-고 싶어요)', use: 'wish' }
    ],
    common: ['하다', '가다', '오다', '먹다', '보다', '있다', '알다', '말하다', '만나다', '사다', '마시다', '듣다']
  }
};

/** Quita el pronombre inicial («eu falo» → «falo», «j’ai» → «ai»). */
export function stripPronoun(text, person, lang) {
  const value = String(text ?? '').normalize('NFC').replace(/’/g, "'").replace(/\s+/g, ' ').trim();
  if (VERB_LANGUAGES[lang]?.levels) return value;
  const pronouns = String(person || '').split('/');
  if (pronouns.includes('nosotros')) pronouns.push('nosotras');
  if (pronouns.includes('ellos')) pronouns.push('ellas');
  const lower = value.toLocaleLowerCase();
  if (lang === 'fr' && pronouns.includes('je') && lower.startsWith("j'")) return value.slice(2).trim();
  const found = pronouns.find((pronoun) => lower.startsWith(`${pronoun.toLocaleLowerCase()} `));
  return found ? value.slice(found.length).trim() : value;
}
