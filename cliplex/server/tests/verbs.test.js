// Verbos: detección, comprobación de lo que genera la IA, repaso espaciado y corrección.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = await mkdtemp(join(tmpdir(), 'verbs-'));
process.env.CLIP_CACHE_FILE = join(dir, 'cache.json');
const { cleanInfinitive, createConjugationService, detectVerbs, sanitizeConjugation } = await import('../services/verbs.js');
const { stripPronoun, VERB_LANGUAGES } = await import('../../shared/verbTenses.js');
const practice = await import('../../src/utils/verbs/verbPractice.js');
const { createRandom } = await import('../../src/utils/games/gameWords.js');
after(() => rm(dir, { recursive: true, force: true }));

const DAY = 24 * 60 * 60 * 1000;

const FALAR = {
  known: true,
  tenses: [
    { id: 'present', irregular: false, forms: ['eu falo', 'fala', 'falamos', 'falam'], examples: [{ person: 1, sentence: 'Eu falo com ela todo dia.' }, { person: 2, sentence: 'Ele falou ontem.' }] },
    { id: 'past', irregular: false, forms: ['falei', 'falou', 'falamos', 'falaram'], examples: [{ person: 2, sentence: 'Ontem ela falou comigo.' }] },
    { id: 'future', irregular: false, forms: ['vou falar', 'vai falar', 'vamos falar', 'vão falar'], examples: [] },
    { id: 'imperfect', irregular: false, forms: ['falava', 'falava', 'falávamos', 'falavam'], examples: [] },
    { id: 'conditional', irregular: false, forms: ['falaria', 'falaria', 'falaríamos', 'falariam'], examples: [] },
    { id: 'subjunctive', irregular: false, forms: ['fale', 'fale', 'falemos', 'falem'], examples: [] }
  ]
};
const change = (id, patch) => ({ ...FALAR, tenses: FALAR.tenses.map((tense) => (tense.id === id ? { ...tense, ...patch } : tense)) });
const table = sanitizeConjugation(FALAR, 'falar', 'pt');

test('cada idioma tiene presente, pasado y futuro, y verbos frecuentes en infinitivo', () => {
  for (const [lang, config] of Object.entries(VERB_LANGUAGES)) {
    assert.deepEqual(practice.getCoreTenses(lang), ['present', 'past', 'future'], lang);
    config.tenses.forEach(({ starts }) => assert.ok(!starts || starts.length === config.persons.length, lang));
    config.common.forEach((verb) => assert.equal(cleanInfinitive(verb, lang), verb, `${lang}: ${verb}`));
  }
});

test('detecta verbos una sola vez por palabra y descarta infinitivos dudosos', async () => {
  let calls = 0;
  const find = async ({ words }) => {
    calls += 1;
    assert.deepEqual(words, ['topa', 'casa', 'fui']);
    return [{ number: 1, infinitive: 'Topar' }, { number: 3, infinitive: 'fui' }, { number: 9, infinitive: 'ser' }];
  };
  assert.deepEqual(await detectVerbs(['Topa', 'casa', 'fui'], 'pt', { find }), { Topa: 'topar', casa: '' });
  assert.deepEqual(await detectVerbs(['topa', 'casa', 'topar'], 'pt', { find }), { topa: 'topar', casa: '', topar: 'topar' });
  assert.equal(calls, 1);
  await assert.rejects(detectVerbs(['nova'], 'pt', { find, canGenerate: () => false }), { status: 503 });
  assert.equal(cleanInfinitive('to work', 'en'), 'work');
  assert.equal(cleanInfinitive('dar certo', 'pt'), 'dar certo');
});

test('la tabla se limpia y solo conserva frases que contienen la forma', () => {
  assert.equal(table.complete, true);
  assert.deepEqual(table.tenses[0].forms, ['falo', 'fala', 'falamos', 'falam']);
  assert.deepEqual(table.tenses[0].examples, [{ person: 0, sentence: 'Eu falo com ela todo dia.' }]);
});

test('se rechazan tablas con personas de menos, auxiliar equivocado o sin tiempos básicos', () => {
  assert.equal(sanitizeConjugation(change('present', { forms: ['falo', 'fala'] }), 'falar', 'pt'), null);
  assert.equal(sanitizeConjugation(change('future', { forms: ['vou falar', 'vou falar', 'vamos falar', 'vão falar'] }), 'falar', 'pt'), null);
  assert.equal(sanitizeConjugation(change('past', { forms: ['falei/disse', 'falou', 'falamos', 'falaram'] }), 'falar', 'pt'), null);
  assert.equal(sanitizeConjugation({ known: false, tenses: [] }, 'xyz', 'pt'), null);
  const partial = sanitizeConjugation(change('imperfect', { forms: [] }), 'falar', 'pt');
  assert.deepEqual([partial.complete, partial.tenses.length], [false, 5]);
  // Impersonal: hay personas que no existen.
  assert.ok(sanitizeConjugation(change('present', { forms: ['', 'chove', '', ''] }), 'chover', 'pt'));
});

test('una tabla con errores se pide otra vez; la buena se guarda', async () => {
  const answers = [change('present', { forms: [] }), FALAR];
  let calls = 0;
  const get = createConjugationService({ store: null, generate: async () => { calls += 1; return answers.shift(); } });
  assert.equal((await get('falar', 'pt')).complete, true);
  await get('falar', 'pt');
  assert.equal(calls, 2);
});

test('verbos de la bóveda: agrupa las formas del mismo verbo', () => {
  assert.deepEqual(
    practice.getVaultVerbs([{ word: 'Topa' }, { word: 'casa' }, { word: 'topar' }], { topa: 'topar', topar: 'topar', casa: '' }),
    [{ verb: 'topar', words: ['Topa', 'topar'] }]
  );
});

test('la sesión empieza por lo que toca, limita lo nuevo y mezcla los verbos', () => {
  const verbs = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const tenses = ['present', 'past', 'future'];
  const items = { 'a|past': { box: 2, due: 5 }, 'b|past': { box: 1, due: 50 }, 'c|present': { box: 3, due: 999 } };
  const plan = practice.planSession(verbs, tenses, items, { now: 100, random: createRandom(3) });
  const keys = plan.map(({ verb, tenseId }) => `${verb}|${tenseId}`);
  assert.equal(plan.length, 10);
  assert.ok(keys.includes('a|past') && keys.includes('b|past'));
  assert.ok(new Set(plan.map(({ verb }) => verb)).size <= 5);
  assert.ok(new Set(keys.filter((key) => !items[key])).size <= 6);
  plan.slice(1).forEach(({ verb }, index) => assert.notEqual(verb, plan[index].verb));
  assert.equal(practice.countDue(verbs, tenses, items, 100), 2);
});

test('con un solo verbo se repiten los tiempos con otras personas, ya escribiendo', () => {
  const plan = practice.planSession(['falar'], ['present', 'past', 'future'], {}, { random: createRandom(1) });
  assert.equal(plan.length, 9);
  assert.deepEqual(plan.map(({ repeated }) => repeated), [false, false, false, true, true, true, true, true, true]);
  assert.deepEqual(practice.planSession([], ['present'], {}), []);
});

test('lo nuevo se elige entre formas distintas; lo conocido se escribe', () => {
  for (let seed = 1; seed < 40; seed += 1) {
    const question = practice.createQuestion({ verb: 'falar', tenseId: 'past', box: 0 }, table, { random: createRandom(seed) });
    assert.equal(question.type, 'choice');
    assert.equal(question.options.length, 4);
    assert.equal(new Set(question.options).size, 4);
    assert.ok(question.options.includes(question.answer));
    assert.equal(question.sentence, 'Ontem ela ____ comigo.');
  }
  const known = practice.createQuestion({ verb: 'falar', tenseId: 'future', box: 2 }, table, { avoidPersons: [0, 1, 2] });
  assert.deepEqual([known.type, known.person, known.answer, known.sentence], ['write', 3, 'vão falar', '']);
  assert.equal(practice.createQuestion({ verb: 'falar', tenseId: 'perfect' }, table), null);
});

test('corrección: pronombre opcional, tildes, contracciones y concordancia', () => {
  const grade = (answer, expected, person, lang) => practice.gradeVerbAnswer(answer, { answer: expected, person }, lang);
  assert.equal(grade('Eu falo', 'falo', 0, 'pt'), 'exact');
  assert.equal(grade('ela falou.', 'falou', 1, 'pt'), 'exact');
  assert.equal(grade('falavamos', 'falávamos', 2, 'pt'), 'accents');
  assert.equal(grade('falou', 'falei', 0, 'pt'), 'wrong');
  assert.equal(grade('', 'falei', 0, 'pt'), 'wrong');
  assert.equal(grade("I'll work", 'will work', 0, 'en'), 'exact');
  assert.equal(grade("she's worked", 'has worked', 2, 'en'), 'exact');
  assert.equal(grade("he's working", 'is working', 2, 'en'), 'exact');
  assert.equal(grade('works', 'work', 0, 'en'), 'wrong');
  assert.equal(grade('lei è andata', 'è andato', 2, 'it'), 'exact');
  assert.equal(grade('siamo andate', 'siamo andati', 3, 'it'), 'exact');
  assert.equal(grade('ha mangiata', 'ha mangiato', 2, 'it'), 'wrong');
  assert.equal(grade('sont allées', 'sont allés', 5, 'fr'), 'exact');
  assert.equal(grade('J’ai mangé', 'ai mangé', 0, 'fr'), 'exact');
  assert.equal(grade('heisst', 'heißt', 2, 'de'), 'accents');
  assert.equal(grade('먹어요', '먹어요', 0, 'ko'), 'exact');
});

test('repaso espaciado: acertar aleja, fallar reinicia y adelantar no cuenta', () => {
  const first = practice.updateItem(undefined, 'exact', 0);
  assert.deepEqual(first, { box: 1, due: DAY });
  assert.equal(practice.updateItem(first, 'exact', 10), first);
  assert.deepEqual(practice.updateItem(first, 'exact', DAY), { box: 2, due: 4 * DAY });
  assert.deepEqual(practice.updateItem({ box: 4, due: 0 }, 'accents', 0), { box: 4, due: DAY });
  assert.deepEqual(practice.updateItem({ box: 4, due: 99 }, 'wrong', 5), { box: 0, due: 5 });
  assert.equal(practice.updateItem({ box: 5, due: 0 }, 'exact', 0).box, practice.MAX_BOX);
});

test('pronombres', () => {
  assert.equal(practice.joinPronoun('ai mangé', 'je', 'fr'), "j'ai mangé");
  assert.equal(practice.joinPronoun('habite', 'je', 'fr'), "j'habite");
  assert.equal(practice.joinPronoun('parle', 'je', 'fr'), 'je parle');
  assert.equal(practice.joinPronoun('fala', 'você/ele/ela', 'pt'), 'você fala');
  assert.equal(practice.joinPronoun('먹어요', '해요체', 'ko'), '먹어요');
  assert.equal(stripPronoun('nosotras hablamos', 'nosotros', 'es'), 'hablamos');
  assert.equal(stripPronoun('tuve', 'tú', 'es'), 'tuve');
});
