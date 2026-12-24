// Práctica de verbos: qué repasar, qué preguntar y cómo se corrige. Funciones puras, probadas en
// server/tests/verbs.test.js.
//
// Lo que se repasa es cada pareja verbo + tiempo («falar|past»), con repaso espaciado: cada acierto la
// aleja más días y un fallo la devuelve al principio. Lo nuevo se elige entre opciones; a partir de
// ahí hay que escribirlo.
import { stripPronoun, VERB_LANGUAGES } from '../../../shared/verbTenses.js';
import { blankWordInSentence, normalizeGuess, shuffle } from '../games/gameWords.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const BOX_DAYS = [0, 1, 3, 7, 16, 35];
export const MAX_BOX = BOX_DAYS.length - 1;
export const SESSION_SIZE = 10;
const MAX_SESSION_VERBS = 5;
// Pocas cosas nuevas por sesión: el resto del tiempo es para lo que ya se está aprendiendo.
const MAX_NEW_ITEMS = 6;
const MAX_REPEATS = 3;

export const getItemKey = (verb, tenseId) => `${verb}|${tenseId}`;

export function getCoreTenses(lang) {
  return (VERB_LANGUAGES[lang]?.tenses || []).filter(({ core }) => core).map(({ id }) => id);
}

/** Verbos de la bóveda sin repetir: [{ verb, words }] (`words`: cómo están guardados). */
export function getVaultVerbs(vaultWords, lemmas = {}) {
  const verbs = new Map();
  for (const { word } of vaultWords || []) {
    const verb = lemmas[word?.trim().toLocaleLowerCase()];
    if (verb) verbs.set(verb, [...(verbs.get(verb) || []), word]);
  }
  return [...verbs].map(([verb, words]) => ({ verb, words }));
}

const isDue = (item, now) => Boolean(item) && (item.due || 0) <= now;

export function countDue(verbs, tenseIds, items, now = Date.now()) {
  return verbs.reduce((total, verb) => total + tenseIds.filter((id) => isDue(items[getItemKey(verb, id)], now)).length, 0);
}

/**
 * Qué practicar ahora: [{ verb, tenseId, box }]. Primero lo que toca repasar, luego lo nuevo (antes
 * los tiempos básicos) y, si sobra sitio, se adelanta lo próximo. Con pocos verbos, el mismo tiempo
 * se repite con otras personas.
 */
export function planSession(verbs, tenseIds, items, { now = Date.now(), size = SESSION_SIZE, random = Math.random } = {}) {
  const candidates = shuffle(verbs, random).flatMap((verb) => tenseIds.map((tenseId, order) => {
    const item = items[getItemKey(verb, tenseId)];
    const group = !item ? 1 : isDue(item, now) ? 0 : 2;
    return { verb, tenseId, box: item?.box || 0, isNew: !item, group, order: group === 1 ? order : item.due || 0 };
  })).sort((left, right) => left.group - right.group || left.order - right.order);

  const chosen = [];
  const chosenVerbs = new Set();
  const take = (newLimit) => candidates.forEach((candidate) => {
    if (chosen.length >= size || chosen.includes(candidate)) return;
    if (!chosenVerbs.has(candidate.verb) && chosenVerbs.size >= MAX_SESSION_VERBS) return;
    if (candidate.isNew && chosen.filter(({ isNew }) => isNew).length >= newLimit) return;
    chosen.push(candidate);
    chosenVerbs.add(candidate.verb);
  });
  take(MAX_NEW_ITEMS);

  const total = Math.min(size, chosen.length * MAX_REPEATS);
  // La primera vuelta va completa antes de repetir: así lo repetido ya se ha visto una vez.
  const plan = [];
  while (plan.length < total) {
    const round = shuffle(chosen, random).slice(0, total - plan.length);
    plan.push(...spreadVerbs(round, plan.at(-1)?.verb).map(({ verb, tenseId, box }) => (
      { verb, tenseId, box, repeated: plan.length >= chosen.length }
    )));
  }
  return plan;
}

// Mezcla los verbos: seguidos, el segundo se responde por imitación del primero.
function spreadVerbs(questions, previousVerb) {
  const rest = [...questions];
  const result = [];
  let last = previousVerb;
  while (rest.length) {
    const counts = rest.reduce((map, { verb }) => map.set(verb, (map.get(verb) || 0) + 1), new Map());
    const options = rest.filter(({ verb }) => verb !== last);
    const next = (options.length ? options : rest).reduce((best, item) => (counts.get(item.verb) > counts.get(best.verb) ? item : best));
    rest.splice(rest.indexOf(next), 1);
    result.push(next);
    last = next.verb;
  }
  return result;
}

const pick = (list, random) => list[Math.floor(random() * list.length)];

/**
 * Pregunta concreta para un punto del plan, o null si la tabla no tiene ese tiempo.
 * `avoidPersons`: personas ya preguntadas de ese verbo y tiempo en la sesión.
 */
export function createQuestion({ verb, tenseId, box = 0, repeated = false, retry = false }, table, { random = Math.random, avoidPersons = [] } = {}) {
  const tense = table?.tenses?.find(({ id }) => id === tenseId);
  if (!tense) return null;
  const fresh = (list, personOf) => {
    const unused = list.filter((item) => !avoidPersons.includes(personOf(item)));
    return unused.length ? unused : list;
  };
  const persons = tense.forms.map((form, index) => index).filter((index) => tense.forms[index]);
  const examples = fresh(tense.examples, ({ person }) => person);
  // Con frase siempre que sea nuevo; después, a veces sin ella, para no depender del contexto.
  const example = examples.length && (box === 0 || random() < 0.5) ? pick(examples, random) : null;
  const person = example ? example.person : pick(fresh(persons, (index) => index), random);
  const answer = tense.forms[person];

  const question = {
    verb, tenseId, person, answer,
    sentence: example ? blankWordInSentence(example.sentence, answer) : '',
    fullSentence: example?.sentence || '',
    type: 'write',
    retry
  };
  if (box > 0 || repeated || retry) return question;

  // Distractores: otras formas del mismo verbo. Obligan a fijarse en la persona y en el tiempo.
  const seen = new Set([answer.toLocaleLowerCase()]);
  const others = (list) => shuffle(list, random).filter((form) => {
    const key = form?.toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const distractors = [
    ...others(table.tenses.filter(({ id }) => id !== tenseId).map(({ forms }) => forms[person])).slice(0, 2),
    ...others([...tense.forms, ...table.tenses.flatMap(({ forms }) => forms)])
  ].slice(0, 3);
  if (distractors.length < 2) return question;
  return { ...question, type: 'choice', options: shuffle([answer, ...distractors], random) };
}

// Contracciones del inglés: "I'll work" y "she's worked" también valen.
function expandEnglish(text) {
  const base = text.replace(/'ll\b/g, ' will').replace(/'ve\b/g, ' have').replace(/'re\b/g, ' are').replace(/\bi'm\b/g, 'i am').replace(/^'m\b/, 'am');
  const variants = /'[sd]\b/.test(base)
    ? [["'s", ' is'], ["'s", ' has'], ["'d", ' would']].map(([from, to]) => base.replace(from, to))
    : [base];
  return variants;
}

// Participios que concuerdan con quien habla: «è andata», «sont allées».
const AGREEMENT = {
  it: { auxiliary: /(^| )(sono|sei|è|siamo|siete) /u, neutral: (form) => form.replace(/a$/u, 'o').replace(/e$/u, 'i') },
  fr: { auxiliary: /(^| )(suis|es|est|sommes|êtes|sont) /u, neutral: (form) => form.replace(/e(s?)$/u, '$1') }
};

function getVariants(text, person, lang) {
  const lower = text.normalize('NFC').replace(/’/g, "'").replace(/[.!?¡¿,]+/g, ' ').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
  const list = lang === 'en' ? expandEnglish(lower) : [lower];
  return list.map((item) => {
    const form = stripPronoun(item, person, lang);
    const rule = AGREEMENT[lang];
    return rule?.auxiliary.test(form) ? rule.neutral(form) : form;
  });
}

/** 'exact', 'accents' (solo fallan las tildes) o 'wrong'. El pronombre delante es opcional. */
export function gradeVerbAnswer(answer, question, lang) {
  const person = VERB_LANGUAGES[lang]?.persons[question.person];
  const given = getVariants(String(answer || ''), person, lang).filter(Boolean);
  const [expected] = getVariants(question.answer, person, lang);
  if (given.includes(expected)) return 'exact';
  // En alemán «ß/ss» y las diéresis, y en el resto las tildes: casi bien, pero cambia la palabra.
  const loose = (text) => normalizeGuess(text.replace(/ß/g, 'ss'));
  return given.some((item) => loose(item) === loose(expected)) ? 'accents' : 'wrong';
}

/**
 * Estado de un verbo + tiempo tras responder. Acertar antes de que toque no lo aleja más: repetirlo
 * diez veces en una tarde no equivale a recordarlo semanas después.
 */
export function updateItem(item, grade, now = Date.now()) {
  const box = item?.box || 0;
  if (grade === 'wrong') return { box: 0, due: now };
  if (item && !isDue(item, now)) return item;
  if (grade === 'accents') return { box, due: now + DAY_MS };
  const next = Math.min(MAX_BOX, box + 1);
  return { box: next, due: now + BOX_DAYS[next] * DAY_MS };
}

/** Pronombre y forma juntos, como se dicen: «j'ai mangé», «eu falo». Solo el primer pronombre. */
export function joinPronoun(form, person, lang) {
  if (!form || VERB_LANGUAGES[lang]?.levels) return form || '';
  const pronoun = String(person).split('/')[0];
  // «h» muda salvo en unos pocos verbos frecuentes (je hais, je hurle…).
  if (lang === 'fr' && pronoun === 'je' && /^([aeiouyàâéèêëîïôûœ]|h(?!a[iïu]|ur|eur|iss|och))/iu.test(form)) return `j'${form}`;
  return `${pronoun} ${form}`;
}
