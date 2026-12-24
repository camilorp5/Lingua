// Verbos: detectar cuáles de las palabras son verbos (y su infinitivo) y construir su tabla de
// conjugación. La IA propone y aquí se comprueba: una forma equivocada se memorizaría.
import { CONJUGATION_VERSION, stripPronoun, VERB_LANGUAGES } from '../../shared/verbTenses.js';
import { getCachedValue, setCachedValue } from '../cache/cacheStore.js';
import { isAcceptableWord } from '../security/validation.js';
import { createGeneratedContent } from './generatedContent.js';
import { findVerbs, generateConjugation } from './groqService.js';
import { createPayloadStore } from './payloadStore.js';

export const MAX_DETECT_WORDS = 40;
const LEMMAS = 'verb-lemmas';
const LEMMAS_OPTIONS = { ttlMs: 180 * 24 * 60 * 60 * 1000, maxEntries: 20000 };
const MAX_SENTENCE_LENGTH = 160;
const FORM_PATTERN = /^[\p{L}\p{M}' -]+$/u;

// Aspecto de un infinitivo: descarta respuestas en las que la IA repite la forma conjugada.
const INFINITIVES = {
  en: /^\p{L}/u,
  es: /[aeií]r(se)?$/u,
  pt: /([aei]r|[oô]r)(-se)?$/u,
  it: /(re|rsi|rre|rci|rne|rla|rsela|rcela)$/u,
  de: /n$/u,
  fr: /(er|ir|ïr|re|oir)$/u,
  ko: /다$/u
};

const normalizeWord = (word) => word.normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase();

/** Infinitivo limpio, o null si no parece un infinitivo del idioma. */
export function cleanInfinitive(value, lang) {
  if (typeof value !== 'string') return null;
  const text = normalizeWord(value);
  const lemma = lang === 'en' ? text.replace(/^to /, '') : text;
  if (!isAcceptableWord(lemma)) return null;
  // En expresiones basta con que una de las palabras sea el infinitivo («dar certo», «se laver»).
  return lemma.split(' ').some((part) => INFINITIVES[lang].test(part)) ? lemma : null;
}

/**
 * { [palabra]: infinitivo | '' } ('' = no es un verbo). Las dudosas no aparecen: se podrán volver a
 * preguntar. `canGenerate`: función que se consulta solo si hay palabras nuevas que clasificar.
 */
export async function detectVerbs(words, lang, { find = findVerbs, canGenerate = () => true } = {}) {
  const result = {};
  const pending = new Map(); // normalizada → escrituras originales
  for (const word of words) {
    const key = normalizeWord(word);
    const cached = await getCachedValue(LEMMAS, `${lang}:${key}`);
    if (typeof cached?.lemma === 'string') result[word] = cached.lemma;
    else pending.set(key, [...(pending.get(key) || []), word]);
  }
  if (!pending.size) return result;
  if (!canGenerate()) throw Object.assign(new Error('Detección de verbos no disponible.'), { status: 503 });

  const keys = [...pending.keys()];
  const found = new Map((await find({ words: keys, lang })).map((item) => [item.number - 1, item.infinitive]));
  for (const [index, key] of keys.entries()) {
    const lemma = found.has(index) ? cleanInfinitive(found.get(index), lang) : '';
    if (lemma === null) continue;
    await setCachedValue(LEMMAS, `${lang}:${key}`, { lemma }, LEMMAS_OPTIONS);
    // El infinitivo es, claro, un verbo: no hace falta preguntarlo otra vez.
    if (lemma) await setCachedValue(LEMMAS, `${lang}:${lemma}`, { lemma }, LEMMAS_OPTIONS);
    pending.get(key).forEach((word) => { result[word] = lemma; });
  }
  return result;
}

function containsForm(sentence, form) {
  const escaped = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?=[^\\p{L}\\p{N}]|$)`, 'iu').test(sentence);
}

function cleanTense(raw, tense, { persons }, lang) {
  if (!Array.isArray(raw?.forms) || raw.forms.length !== persons.length) return null;
  const forms = raw.forms.map((form, index) => stripPronoun(form, persons[index], lang));
  // Vacía = esa persona no existe (llover); cualquier otra cosa rara invalida el tiempo entero.
  if (!forms.some(Boolean) || forms.some((form) => form && (form.length > 50 || !FORM_PATTERN.test(form)))) return null;
  if (tense.starts && forms.some((form, index) => form && !form.toLocaleLowerCase().split(/[ ']/).includes(tense.starts[index]))) return null;
  const examples = (Array.isArray(raw.examples) ? raw.examples : [])
    .map((example) => ({
      person: example.person - 1,
      sentence: String(example.sentence || '').replace(/’/g, "'").replace(/\s+/g, ' ').trim()
    }))
    // La frase tiene que contener la forma tal cual: luego será un hueco.
    .filter(({ person, sentence }) => forms[person] && sentence.length <= MAX_SENTENCE_LENGTH && containsForm(sentence, forms[person]));
  return { id: tense.id, irregular: raw.irregular === true, forms, examples };
}

/** Tabla comprobada: { infinitive, complete, tenses }, o null si falta algún tiempo básico. */
export function sanitizeConjugation(raw, infinitive, lang) {
  const config = VERB_LANGUAGES[lang];
  if (!config || !raw || raw.known === false) return null;
  const tenses = config.tenses
    .map((tense) => cleanTense((raw.tenses || []).find((item) => item.id === tense.id), tense, config, lang))
    .filter(Boolean);
  if (config.tenses.some(({ id, core }) => core && !tenses.some((tense) => tense.id === id))) return null;
  return { infinitive, complete: tenses.length === config.tenses.length, tenses };
}

export function createConjugationService({ generate = generateConjugation, store = createPayloadStore('conjugations') } = {}) {
  return createGeneratedContent({
    namespace: 'conjugations',
    version: CONJUGATION_VERSION,
    store,
    generate: async ({ word, lang }) => {
      const options = { verb: word, lang, ...VERB_LANGUAGES[lang] };
      const first = sanitizeConjugation(await generate(options), word, lang);
      if (first?.complete) return first;
      // Incompleta o con errores: un segundo intento, porque la tabla se guarda para siempre.
      const second = sanitizeConjugation(await generate(options).catch(() => null), word, lang);
      return second?.complete ? second : first || second;
    }
  });
}

export const getConjugation = createConjugationService();
