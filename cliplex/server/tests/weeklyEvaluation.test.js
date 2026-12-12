// Lógica pura de la evaluación semanal del frontend (src/utils/weeklyEvaluation.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEvaluationQuestions,
  classifyRatio,
  createBlank,
  getActiveStatus,
  getAvailability,
  getEvaluationDurationMs,
  getIntervalWeeks,
  getMasteryLevel,
  getNextStreak,
  isOnlyAccentError,
  getQuestionsPerWord,
  isWordDue,
  getLatestOccurrence,
  gradeQuestion,
  isSpokenAnswerCorrect,
  isTextAnswerCorrect,
  limitClipsForStatus,
  mergeIntoFeedTail,
  scoreEvaluation,
  selectEvaluationWords,
  sortByFeedPriority,
  toStoredWordResults
} from '../../src/utils/weeklyEvaluation.js';

const DAY = 24 * 60 * 60 * 1000;
// Generador pseudoaleatorio reproducible.
function seeded(seed = 1) {
  let value = seed;
  return () => {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
}
const at = (iso) => new Date(iso).getTime();
const word = (text, meaning = '', example = '', translation = '') => ({
  word: text,
  aiCard: { meaning, example },
  dictionaryMeaning: translation ? { es: translation } : {}
});

// Lunes a las 10:00 (hora local).
const schedule = (confirmedAt) => ({ weekday: 1, hour: 10, minute: 0, confirmedAt });

test('calcula la última ocurrencia del horario', () => {
  const latest = new Date(getLatestOccurrence(schedule('2026-01-01T00:00:00'), at('2026-12-09T12:00:00')));
  assert.equal(latest.getDay(), 1);
  assert.equal(latest.getHours(), 10);
  assert.equal(latest.getDate(), 7);
});

test('bloquea antes de la primera fecha y habilita desde ella', () => {
  const confirmed = schedule('2026-12-05T09:00:00'); // sábado
  assert.equal(getAvailability(null, null, Date.now()).status, 'unscheduled');
  const before = getAvailability(confirmed, null, at('2026-12-07T09:59:00'));
  assert.equal(before.status, 'locked');
  assert.equal(new Date(before.availableAt).getDate(), 7);
  assert.equal(getAvailability(confirmed, null, at('2026-12-07T10:00:00')).status, 'available');
  assert.equal(getAvailability(confirmed, null, at('2026-12-10T18:00:00')).status, 'available');
});

test('una prueba por semana: tras hacerla se bloquea hasta la próxima fecha', () => {
  const confirmed = schedule('2026-12-05T09:00:00');
  const taken = getAvailability(confirmed, '2026-12-07T10:30:00', at('2026-12-09T12:00:00'));
  assert.equal(taken.status, 'locked');
  assert.equal(taken.takenThisWeek, true);
  assert.equal(new Date(taken.availableAt).getDate(), 14);
  assert.equal(getAvailability(confirmed, '2026-12-07T10:30:00', at('2026-12-14T10:00:00')).status, 'available');
});

test('confirmar el horario a la misma hora de la ocurrencia no espera una semana más', () => {
  const confirmed = schedule('2026-12-05T09:00:00');
  const sameDay = { ...confirmed, weekday: 6, hour: 9, minute: 0 };
  assert.equal(getAvailability(sameDay, null, at('2026-12-05T09:00:00')).status, 'available');
});

test('el intervalo crece con la racha de semanas en verde', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 20].map(getIntervalWeeks), [1, 1, 2, 3, 5, 8, 12, 16, 16]);
  assert.equal(getNextStreak(4, 'green'), 5);
  assert.equal(getNextStreak(6, 'yellow'), 4, 'amarillo: resta dos a la racha');
  assert.equal(getNextStreak(1, 'yellow'), 0);
  assert.equal(getNextStreak(6, 'red'), 0);
  assert.equal(getNextStreak(undefined, 'green'), 1);
});

// Simula una prueba por semana (lunes 10:00) y devuelve en qué semanas se evaluó la palabra.
function simulateWeeks(statusForWeek, weeks) {
  const firstMonday = at('2026-12-07T10:00:00');
  const evaluatedWeeks = [];
  const masteredWeeks = [];
  let results = {};
  for (let week = 0; week < weeks; week += 1) {
    const weekStart = firstMonday + week * 7 * DAY;
    // La prueba se hace el jueves de esa semana.
    const takenAt = weekStart + 3 * DAY;
    const due = selectEvaluationWords([word('chapéu')], results, takenAt).length === 1;
    if (!due) continue;
    evaluatedWeeks.push(week + 1);
    const status = statusForWeek(week + 1);
    const stored = toStoredWordResults({ 'chapéu': { status, ratio: status === 'green' ? 1 : 0 } }, takenAt, { previous: results, weekStart });
    results = { ...results, ...stored };
    if (stored['chapéu'].mastered) masteredWeeks.push(week + 1);
  }
  return { evaluatedWeeks, masteredWeeks, results };
}

test('chapéu: un verde no es dominio; dominada solo tras meses de racha', () => {
  const { evaluatedWeeks, masteredWeeks, results } = simulateWeeks(() => 'green', 40);
  // +1 → +2 → +3 → +5 → +8 → +12 semanas.
  assert.deepEqual(evaluatedWeeks, [1, 2, 4, 7, 12, 20, 32]);
  // Semana 7: 4 verdes pero solo 6 semanas de racha → aún en consolidación.
  // Semana 12: 5 verdes a lo largo de 11 semanas (77 días) → dominada.
  assert.deepEqual(masteredWeeks, [12, 20, 32]);
  assert.equal(getMasteryLevel(results['chapéu']), 'mastered');
  assert.equal(getMasteryLevel({ status: 'green', mastered: false }), 'consolidating');
});

test('el primer verde no es dominada', () => {
  const { masteredWeeks, results } = simulateWeeks(() => 'green', 1);
  assert.deepEqual(masteredWeeks, []);
  assert.equal(getMasteryLevel(results['chapéu']), 'consolidating');
});

test('un amarillo quita el dominio y reinicia el reloj; un rojo reinicia la racha', () => {
  const yellowAtWeek12 = simulateWeeks((week) => (week === 12 ? 'yellow' : 'green'), 30);
  // Dominada en la 12 no: el amarillo llega justo ahí (racha 4 → 2, semanal).
  assert.deepEqual(yellowAtWeek12.evaluatedWeeks.slice(0, 7), [1, 2, 4, 7, 12, 13, 16]);
  assert.equal(yellowAtWeek12.masteredWeeks.includes(12), false);
  // Tras el amarillo hacen falta otros 60 días de verdes para volver a dominarla.
  const firstMasteredAfter = yellowAtWeek12.masteredWeeks.find((week) => week > 12);
  assert.ok(firstMasteredAfter >= 13 + 9, `vuelve a dominarse en la semana ${firstMasteredAfter}`);

  const redAtWeek7 = simulateWeeks((week) => (week === 7 ? 'red' : 'green'), 14);
  assert.deepEqual(redAtWeek7.evaluatedWeeks, [1, 2, 4, 7, 8, 9, 11, 14]);
});

test('las verdes esperan su próxima prueba sin desaparecer', () => {
  const monday = at('2026-12-07T10:00:00');
  const stored = toStoredWordResults({ casa: { status: 'green', ratio: 1 } }, monday, { previous: { casa: { streak: 1 } }, weekStart: monday }).casa;
  assert.equal(stored.streak, 2);
  assert.equal(stored.intervalWeeks, 2);
  assert.equal(stored.mastered, false);
  assert.equal(getActiveStatus(stored, monday + 7 * DAY), 'green');
  assert.equal(getActiveStatus(stored, monday + 14 * DAY), null);
  assert.equal(getActiveStatus({ status: 'red' }, monday), 'red');
  assert.equal(getActiveStatus(undefined, monday), null);
});

test('resultados antiguos (con restUntil) siguen funcionando', () => {
  const now = at('2026-12-07T10:00:00');
  assert.equal(isWordDue({ status: 'green', restUntil: new Date(now + DAY).toISOString() }, now), false);
  assert.equal(isWordDue({ status: 'green', restUntil: new Date(now - DAY).toISOString() }, now), true);
  assert.equal(isWordDue({ status: 'yellow', evaluatedAt: new Date(now - 7 * DAY).toISOString() }, now), true);
});

test('evalúa todas las palabras que tocan, sin tope, y ajusta preguntas y duración', () => {
  const now = at('2026-12-07T10:00:00');
  const words = Array.from({ length: 40 }, (_, index) => word(`palabra${index}`, `significado ${index}`));
  assert.equal(selectEvaluationWords(words, {}, now).length, 40);
  assert.equal(getQuestionsPerWord(10), 3);
  assert.equal(getQuestionsPerWord(40), 2);
  const questions = buildEvaluationQuestions(words, { random: seeded(5) });
  const covered = new Set(questions.flatMap((question) => question.wordKeys));
  assert.equal(covered.size, 40, 'todas las palabras tienen al menos una pregunta');
  assert.equal(getEvaluationDurationMs(5), 10 * 60 * 1000, 'mínimo 10 minutos');
  assert.equal(getEvaluationDurationMs(40), 20 * 60 * 1000);
  assert.equal(getEvaluationDurationMs(500), 60 * 60 * 1000, 'máximo 60 minutos');
});

test('la prueba omite verdes en descanso y prioriza rojas', () => {
  const now = at('2026-12-07T10:00:00');
  const words = [word('uno'), word('dos'), word('tres'), word('cuatro')];
  const results = {
    uno: { status: 'green', restUntil: new Date(now + DAY).toISOString() },
    dos: { status: 'red' },
    tres: { status: 'green', restUntil: new Date(now - DAY).toISOString() }
  };
  const selected = selectEvaluationWords(words, results, now, { random: seeded(3) }).map((entry) => entry.word);
  assert.equal(selected.includes('uno'), false);
  assert.equal(selected[0], 'dos');
  assert.deepEqual([...selected].sort(), ['cuatro', 'dos', 'tres']);
});

test('sin IA y exigente: dos de producción y una de comprensión por palabra', () => {
  const words = [
    word('saudade', 'nostalgia profunda', 'Sinto saudade de casa.', 'nostalgia'),
    word('boate', 'discoteca', 'Fomos à boate ontem.', 'discoteca'),
    word('soneca', 'siesta corta', 'Vou tirar uma soneca.', 'siesta'),
    word('rolê', 'paseo', 'Bora dar um rolê?', 'paseo'),
    word('xingar', 'insultar', '', 'insultar')
  ];
  const questions = buildEvaluationQuestions(words, { canSpeak: true, uiLang: 'es', random: seeded(7) });
  const types = new Set(questions.map((question) => question.type));
  for (const banned of ['use-in-sentence', 'true-false', 'matching', 'unscramble']) assert.equal(types.has(banned), false, banned);
  const count = (key, skill) => questions.filter((question) => question.wordKeys.includes(key) && (!skill || question.skill === skill)).length;
  for (const entry of words) {
    assert.equal(count(entry.word, 'production'), 2, entry.word);
    assert.equal(count(entry.word, 'recognition'), 1, entry.word);
  }
  // Con frase de ejemplo, una de las de producción es en contexto.
  assert.ok(questions.some((question) => question.type === 'fill-blank' && question.wordKeys[0] === 'boate'));
  assert.ok(types.has('correct-usage'));
  // Primero todas las de producción, luego las de comprensión.
  const firstRecognition = questions.findIndex((question) => question.skill === 'recognition');
  assert.ok(questions.slice(firstRecognition).every((question) => question.skill === 'recognition'));
  // Speaking muestra el significado, no la palabra a leer.
  questions.filter((question) => question.type === 'speaking').forEach((question) => assert.ok(question.meaning));
});

test('«¿Dónde está bien usada?»: su frase frente a frases de otras palabras con ella dentro', () => {
  const words = [
    word('boate', 'discoteca', 'Fomos à boate ontem.'),
    word('soneca', 'siesta corta', 'Vou tirar uma soneca.'),
    word('rolê', 'paseo', 'Bora dar um rolê?'),
    word('chapéu', 'sombrero', 'Esse chapéu é lindo.')
  ];
  for (let seed = 1; seed <= 10; seed += 1) {
    const usage = buildEvaluationQuestions(words, { random: seeded(seed) }).filter((question) => question.type === 'correct-usage');
    for (const question of usage) {
      const target = question.wordKeys[0];
      const correct = question.options[question.correctIndex];
      assert.equal(correct, words.find((entry) => entry.word === target).aiCard.example);
      assert.ok(question.options.every((option) => option.toLocaleLowerCase().includes(target)));
    }
  }
});

test('opción múltiple: las palabras falsas son las de forma más parecida', () => {
  const words = [word('casa', 'vivienda'), word('caza', 'cacería'), word('cama', 'mueble para dormir'), word('perro', 'animal'), word('elefante', 'animal grande')];
  const found = [];
  for (let seed = 1; seed <= 30; seed += 1) {
    const question = buildEvaluationQuestions([words[0]], { pool: words, random: seeded(seed) }).find((item) => item.type === 'multiple-choice');
    if (question) found.push(question);
  }
  assert.ok(found.length > 0);
  found.forEach((question) => assert.deepEqual([...question.options].sort(), ['cama', 'casa', 'caza', 'perro']));
});

test('las que ya estaban en verde pierden la pista en la frase con hueco', () => {
  const words = [word('boate', 'discoteca', 'Fomos à boate ontem.'), word('soneca', 'siesta corta', 'Vou tirar uma soneca.')];
  const fresh = buildEvaluationQuestions(words, { random: seeded(3) }).find((question) => question.type === 'fill-blank' && question.wordKeys[0] === 'boate');
  const hardened = buildEvaluationQuestions(words, { previous: { boate: { status: 'green' } }, random: seeded(3) })
    .find((question) => question.type === 'fill-blank' && question.wordKeys[0] === 'boate');
  assert.equal(fresh.hint, 'discoteca');
  assert.equal(hardened.hint, '');
});

test('con muchas palabras, solo preguntas de producción (dos por palabra)', () => {
  const words = Array.from({ length: 20 }, (_, index) => word(`palabra${index}`, `significado ${index}`, `Uso palabra${index} hoy.`));
  const questions = buildEvaluationQuestions(words, { random: seeded(9) });
  assert.equal(questions.length, 40);
  assert.ok(questions.every((question) => question.skill === 'production'));
});

test('sin reconocimiento de voz no hay preguntas de speaking', () => {
  const words = [word('casa', 'hogar'), word('perro', 'animal'), word('gato', 'felino')];
  const questions = buildEvaluationQuestions(words, { canSpeak: false, random: seeded(2) });
  assert.equal(questions.some((question) => question.type === 'speaking'), false);
});

test('fill in the blank solo si la frase contiene la palabra', () => {
  assert.deepEqual(createBlank('Sinto Saudade de casa.', 'saudade'), { text: 'Sinto _____ de casa.', answer: 'Saudade' });
  assert.equal(createBlank('Sinto saudades de casa.', 'saudade'), null);
});

test('corrige exacto: las tildes y cada letra cuentan', () => {
  assert.equal(isTextAnswerCorrect('Buquê', 'buquê'), true);
  assert.equal(isTextAnswerCorrect(' buquê. ', 'buquê'), true);
  assert.equal(isTextAnswerCorrect('buque', 'buquê'), false);
  assert.equal(isOnlyAccentError('buque', 'buquê'), true);
  assert.equal(isTextAnswerCorrect('travesseir', 'travesseiro'), false);
  assert.equal(isOnlyAccentError('travesseir', 'travesseiro'), false);
  assert.equal(isTextAnswerCorrect('', 'casa'), false);
  assert.equal(isSpokenAnswerCorrect('eu sinto saudade | eu sinto saudades', 'saudade'), true);
  assert.equal(isSpokenAnswerCorrect('eu sinto saudades', 'saudade'), false);
  assert.equal(isSpokenAnswerCorrect('outra coisa', 'saudade'), false);
});

test('puntúa por palabra: verde solo con todo acertado y producción', () => {
  const questions = [
    { id: 'q1', type: 'recall', wordKeys: ['a'], answer: 'a' },
    { id: 'q2', type: 'translate', wordKeys: ['a'], answer: 'a' },
    { id: 'q3', type: 'correct-usage', wordKeys: ['a'], options: ['x', 'y'], correctIndex: 1 },
    { id: 'q4', type: 'recall', wordKeys: ['b'], answer: 'bé' },
    { id: 'q5', type: 'fill-blank', wordKeys: ['b'], answer: 'bé' },
    { id: 'q6', type: 'reverse-choice', wordKeys: ['b'], options: ['m', 'n'], correctIndex: 0 },
    { id: 'q7', type: 'recall', wordKeys: ['c'], answer: 'c' },
    { id: 'q8', type: 'fill-blank', wordKeys: ['c'], answer: 'c' },
    { id: 'q9', type: 'listening', wordKeys: ['d'], word: 'd' }
  ];
  const answers = { q1: 'a', q2: 'A', q3: 1, q4: 'be', q5: 'bé', q6: 0, q7: 'x', q9: 'd' };
  const result = scoreEvaluation(questions, answers, ['a', 'b', 'c', 'd'].map((text) => word(text)));
  assert.equal(result.perWord.a.status, 'green');
  assert.deepEqual(result.perWord.a.production, { correct: 2, total: 2 });
  assert.equal(result.perWord.b.status, 'yellow', 'una tilde mal: ya no es verde');
  assert.equal(result.perWord.c.status, 'red');
  assert.equal(result.perWord.d.status, 'yellow', 'todo bien, pero sin producción: como mucho amarillo');
  assert.equal(result.correct, 6);
  assert.equal(result.total, 9);
  // Sin responder cuenta como fallo.
  assert.deepEqual(gradeQuestion(questions[0], undefined), [{ key: 'a', correct: false, skill: 'production' }]);
  assert.equal(classifyRatio(0.8), 'green');
  assert.equal(classifyRatio(0.5), 'yellow');
  assert.equal(classifyRatio(0.49), 'red');
});

test('feed: rojas primero; amarillas y verdes al final, con menos clips pero sin desaparecer', () => {
  const statuses = { rojo: 'red', amarillo: 'yellow', verde: 'green' };
  assert.deepEqual(sortByFeedPriority(['verde', 'amarillo', 'nueva', 'Rojo'], statuses), ['Rojo', 'nueva', 'amarillo', 'verde']);
  assert.equal(limitClipsForStatus(Array.from({ length: 10 }), 'yellow').length, 6);
  assert.equal(limitClipsForStatus(Array.from({ length: 10 }), 'green').length, 4);
  assert.equal(limitClipsForStatus(Array.from({ length: 3 }), 'green').length, 2);
  assert.equal(limitClipsForStatus(Array.from({ length: 10 }), 'red').length, 10);
  assert.equal(limitClipsForStatus(Array.from({ length: 10 }), undefined).length, 10);

  const tail = ['t1', 't2', 't3', 't4', 't5', 't6'];
  const red = mergeIntoFeedTail(tail, ['r1', 'r2'], 'red', seeded(4));
  assert.ok(red.indexOf('r1') < 5 && red.indexOf('r2') < 5);
  const yellow = mergeIntoFeedTail(tail, ['y1'], 'yellow', seeded(4));
  assert.ok(yellow.indexOf('y1') >= 3);
  assert.equal(mergeIntoFeedTail(tail, ['n1'], undefined, seeded(4)).length, 7);
});

test('palabras iniciales: cada idioma llega a 10 y no se toca el que ya las tiene', async () => {
  const { MIN_STARTER_WORDS, STARTER_WORDS, getMissingStarterWords } = await import('../../src/config/starterWords.js');
  const entry = (word) => ({ word });
  for (const [language, starters] of Object.entries(STARTER_WORDS)) {
    assert.ok(starters.length >= MIN_STARTER_WORDS, language);
    assert.equal(new Set(starters.map((item) => item.word.toLowerCase())).size, starters.length, language);
    assert.ok(starters.every((item) => item.phonetic && Object.keys(item.dictionaryMeaning).length >= 5), language);
    // Bóveda vacía: todas las iniciales.
    assert.equal(getMissingStarterWords(language, []).length, starters.length);
  }
  // Con 4 palabras (una de ellas inicial) se añaden 6, sin repetir.
  const partial = [entry('Sprezzatura'), entry('ragazza'), entry('brioche'), entry('GRAZIE')];
  const added = getMissingStarterWords('it', partial);
  assert.equal(added.length, 6);
  assert.equal(added.some((item) => item.word === 'grazie'), false);
  // Con 10 o más no se añade nada.
  assert.deepEqual(getMissingStarterWords('pt', Array.from({ length: 10 }, (_, index) => entry(`palavra${index}`))), []);
});
