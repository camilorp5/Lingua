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
  getNextStreak,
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
const word = (text, meaning = '', example = '') => ({ word: text, aiCard: { meaning, example } });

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
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 20].map(getIntervalWeeks), [1, 1, 1, 2, 3, 4, 6, 8, 12, 12]);
  assert.equal(getNextStreak(4, 'green'), 5);
  assert.equal(getNextStreak(6, 'yellow'), 2, 'amarillo: vuelve a semanal, a un verde de espaciarse');
  assert.equal(getNextStreak(1, 'yellow'), 1);
  assert.equal(getNextStreak(6, 'red'), 0);
  assert.equal(getNextStreak(undefined, 'green'), 1);
});

// Simula una prueba por semana (lunes 10:00) y devuelve en qué semanas se evaluó la palabra.
function simulateWeeks(statusForWeek, weeks) {
  const firstMonday = at('2026-12-07T10:00:00');
  const evaluatedWeeks = [];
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
  }
  return { evaluatedWeeks, results };
}

test('chapéu: semanal hasta 3 verdes seguidos, luego cada 2, 3, 4… semanas', () => {
  const { evaluatedWeeks } = simulateWeeks(() => 'green', 30);
  // 1, 2, 3 semanales → +2 → +3 → +4 → +6 → +8
  assert.deepEqual(evaluatedWeeks, [1, 2, 3, 5, 8, 12, 18, 26]);
});

test('un amarillo la devuelve a la prueba semanal y un rojo reinicia la racha', () => {
  const yellowAtWeek8 = simulateWeeks((week) => (week === 8 ? 'yellow' : 'green'), 16);
  // Tras el amarillo de la semana 8 (racha 5 → 2): semana 9 semanal, verde → racha 3 → cada 2.
  assert.deepEqual(yellowAtWeek8.evaluatedWeeks, [1, 2, 3, 5, 8, 9, 11, 14]);

  const redAtWeek5 = simulateWeeks((week) => (week === 5 ? 'red' : 'green'), 12);
  assert.deepEqual(redAtWeek5.evaluatedWeeks, [1, 2, 3, 5, 6, 7, 8, 10]);
});

test('las verdes descansan (sin feed) hasta su próxima prueba', () => {
  const monday = at('2026-12-07T10:00:00');
  const stored = toStoredWordResults({ casa: { status: 'green', ratio: 1 } }, monday, { previous: { casa: { streak: 2 } }, weekStart: monday }).casa;
  assert.equal(stored.streak, 3);
  assert.equal(stored.intervalWeeks, 2);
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
  assert.equal(getQuestionsPerWord(10), 2);
  assert.equal(getQuestionsPerWord(40), 1);
  const questions = buildEvaluationQuestions(words, { random: seeded(5) });
  const covered = new Set(questions.flatMap((question) => question.wordKeys));
  assert.equal(covered.size, 40, 'todas las palabras tienen al menos una pregunta');
  assert.equal(getEvaluationDurationMs(5), 10 * 60 * 1000, 'mínimo 10 minutos');
  assert.equal(getEvaluationDurationMs(40), 20 * 60 * 1000);
  assert.equal(getEvaluationDurationMs(500), 45 * 60 * 1000, 'máximo 45 minutos');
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

test('genera tipos variados y dos preguntas por palabra', () => {
  const words = [
    word('saudade', 'nostalgia profunda', 'Sinto saudade de casa.'),
    word('boate', 'discoteca', 'Fomos à boate ontem.'),
    word('soneca', 'siesta corta', 'Vou tirar uma soneca.'),
    word('rolê', 'paseo', 'Bora dar um rolê?'),
    word('xingar')
  ];
  const questions = buildEvaluationQuestions(words, { canSpeak: true, random: seeded(7) });
  const perWord = {};
  questions.forEach((question) => question.wordKeys.forEach((key) => { perWord[key] = (perWord[key] || 0) + 1; }));
  Object.values(perWord).forEach((count) => assert.equal(count, 2));
  assert.ok(questions.some((question) => question.type === 'matching'));
  assert.ok(new Set(questions.map((question) => question.type)).size >= 5);
  // Sin significado, solo tipos que no lo necesitan.
  questions.filter((question) => question.wordKeys.includes('xingar')).forEach((question) => {
    assert.ok(['listening', 'speaking', 'unscramble'].includes(question.type));
  });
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

test('corrige respuestas escritas y habladas con tolerancia', () => {
  assert.equal(isTextAnswerCorrect('Buquê', 'buquê'), true);
  assert.equal(isTextAnswerCorrect('buque', 'buquê'), true);
  assert.equal(isTextAnswerCorrect('travesero', 'travesseiro'), false);
  assert.equal(isTextAnswerCorrect('travesseir', 'travesseiro'), true);
  assert.equal(isTextAnswerCorrect('', 'casa'), false);
  assert.equal(isSpokenAnswerCorrect('eu sinto saudade | eu sinto saudades', 'saudade'), true);
  assert.equal(isSpokenAnswerCorrect('outra coisa', 'saudade'), false);
});

test('puntúa por palabra y clasifica en verde, amarillo y rojo', () => {
  const questions = [
    { id: 'q1', type: 'true-false', wordKeys: ['a'], answer: true },
    { id: 'q2', type: 'listening', wordKeys: ['a'], word: 'a' },
    { id: 'q3', type: 'multiple-choice', wordKeys: ['b'], options: ['b', 'x'], correctIndex: 0 },
    { id: 'q4', type: 'unscramble', wordKeys: ['b'], answer: 'bbbb' },
    {
      id: 'q5',
      type: 'matching',
      wordKeys: ['c', 'd'],
      pairs: [{ key: 'c', word: 'c' }, { key: 'd', word: 'd' }],
      meanings: [{ key: 'd', text: 'D' }, { key: 'c', text: 'C' }]
    }
  ];
  const answers = { q1: true, q2: 'a', q3: 0, q4: 'nope', q5: { c: 1, d: 1 } };
  const result = scoreEvaluation(questions, answers, ['a', 'b', 'c', 'd'].map((text) => word(text)));
  assert.equal(result.perWord.a.status, 'green');
  assert.equal(result.perWord.b.status, 'yellow');
  assert.equal(result.perWord.c.status, 'green');
  assert.equal(result.perWord.d.status, 'red');
  assert.equal(result.correct, 4);
  assert.equal(result.total, 6);
  // Sin responder cuenta como fallo.
  assert.deepEqual(gradeQuestion(questions[0], undefined), [{ key: 'a', correct: false }]);
  assert.equal(classifyRatio(0.8), 'green');
  assert.equal(classifyRatio(0.5), 'yellow');
  assert.equal(classifyRatio(0.49), 'red');
});

test('feed: rojas primero, amarillas al final y con menos clips', () => {
  const statuses = { rojo: 'red', amarillo: 'yellow' };
  assert.deepEqual(sortByFeedPriority(['amarillo', 'nueva', 'Rojo'], statuses), ['Rojo', 'nueva', 'amarillo']);
  assert.equal(limitClipsForStatus(Array.from({ length: 10 }), 'yellow').length, 4);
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
