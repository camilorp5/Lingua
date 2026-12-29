// Lingua Team: preguntas al azar y partidas de Stop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONVERSATION_QUESTIONS } from '../config/conversationQuestions.js';
import { createTeamChat, MAX_TEXT_LENGTH, TEAM_LANGUAGES } from '../services/teamChat.js';
import { createTeamGames, sanitizeCategories } from '../services/teamGame.js';
import { getAnswerKey, MAX_CATEGORY_LENGTH, scoreRound, startsWithLetter, STOP_LANGUAGES } from '../../shared/stopGame.js';
import { applyTeamEvent, parseCommand } from '../../src/utils/teamChat.js';

test('10 preguntas distintas por idioma', () => {
  assert.deepEqual(Object.keys(CONVERSATION_QUESTIONS).sort(), [...TEAM_LANGUAGES].sort());
  for (const [lang, questions] of Object.entries(CONVERSATION_QUESTIONS)) {
    assert.equal(new Set(questions).size, 10, lang);
    questions.forEach((question) => assert.ok(/[?？.!]$/.test(question) && question.length <= MAX_TEXT_LENGTH, question));
  }
});

test('las preguntas salen al azar en el idioma del grupo y no se repiten enseguida', async () => {
  const saved = new Map();
  const chat = createTeamChat({ store: { read: async (key) => saved.get(key) ?? null, write: async (key, value) => { saved.set(key, structuredClone(value)); } } });
  const texts = [];
  for (let index = 0; index < 60; index += 1) {
    const message = await chat.ask('ko', { authorId: 'a', name: 'Ana', clientId: `q${index}` });
    assert.equal(message.kind, 'question');
    texts.push(message.text);
  }
  assert.equal(new Set(texts).size, 10);
  texts.forEach((text, index) => assert.ok(!texts.slice(Math.max(0, index - 7), index).includes(text)));
  await chat.idle();
  assert.equal(saved.get('ko').messages.at(-1).kind, 'question');
});

test('comandos del chat', () => {
  assert.equal(parseCommand(' /Pregunta '), 'question');
  assert.equal(parseCommand('/질문'), 'question');
  assert.equal(parseCommand('/stop'), 'stop');
  for (const text of ['stop', '/stop ya', '/otra', '/constructor', 'a /stop']) assert.equal(parseCommand(text), null);
});

test('letras y categorías de cada idioma', () => {
  for (const [lang, { letters, categories }] of Object.entries(STOP_LANGUAGES)) {
    assert.ok(new Set(letters).size >= 11, lang);
    assert.equal(sanitizeCategories(categories.slice(0, 8)).length, 8);
    categories.forEach((label) => assert.ok([...label].length <= MAX_CATEGORY_LENGTH, label));
  }
  for (const bad of [null, ['a', 'b'], ['a', 'A', 'b'], ['a', 'b', '!!'], Array(9).fill('x')]) assert.equal(sanitizeCategories(bad), null);
});

test('la letra ignora tildes, mayúsculas y artículos', () => {
  for (const [text, letter, lang] of [
    ['árbol', 'A', 'es'], ['El perro', 'P', 'es'], ['Los Ángeles', 'L', 'es'], ['los ángeles', 'A', 'es'], ["l'école", 'E', 'fr'],
    ['œuf', 'O', 'fr'], ['der Hund', 'H', 'de'], ['Äpfel', 'A', 'de'], ['to run', 'R', 'en'], ["un'amica", 'A', 'it'], ['사과', 'ㅅ', 'ko'], ['빵', 'ㅂ', 'ko'], ['개', 'ㄱ', 'ko']
  ]) assert.ok(startsWithLetter(text, letter, lang), text);
  for (const [text, letter, lang] of [['', 'A', 'es'], ['a', 'A', 'es'], ['casa', 'P', 'es'], ['---', 'P', 'es'], ['사과', 'ㄱ', 'ko']]) assert.ok(!startsWithLetter(text, letter, lang), text);
  assert.equal(getAnswerKey('El  Avión!', 'es'), getAnswerKey('avion', 'es'));
});

test('puntos: única 10, repetida 5, vacía, otra letra o rechazada 0', () => {
  const answers = { a: ['pan', 'pato', 'Perú'], b: ['el Pan', 'casa', 'París'], c: ['', 'perro', 'Polonia'] };
  const result = scoreRound({ answers, categoryCount: 3, letter: 'P', lang: 'es', isRejected: (id, category) => id === 'c' && category === 2 });
  assert.deepEqual(result, { a: [5, 10, 10], b: [5, 0, 10], c: [0, 10, 0] });
});

const OPTIONS = { categories: ['Animal', 'Comida', 'Objeto'], rounds: 3, seconds: 60 };
function setup(times) {
  const events = [];
  const finished = [];
  const games = createTeamGames({ times, onChange: (lang, game) => events.push(game), onFinish: (lang, result) => finished.push(result) });
  const act = (who, action, extra) => games.act('es', action, { authorId: who, name: `N${who}`, ...extra });
  const words = (letter) => OPTIONS.categories.map((label, index) => `${letter}${'aei'[index]}lo`);
  return { events, finished, games, act, words };
}

test('partida completa: tres rondas con letras distintas, votos y ganador', () => {
  const { finished, act, words, events } = setup();
  act('a', 'create', OPTIONS);
  assert.throws(() => act('b', 'create', OPTIONS), { code: 'exists' });
  assert.throws(() => act('a', 'start', { round: 0 }), { code: 'alone' });
  assert.throws(() => act('b', 'start', { round: 0 }), { code: 'not-playing' });
  act('b', 'join');
  const letters = [];
  for (let round = 1; round <= 3; round += 1) {
    const { letter } = act('a', 'start', { round: round - 1 });
    // Pulsar dos veces no se salta una ronda.
    assert.equal(act('b', 'start', { round: round - 1 }).round, round);
    letters.push(letter);
    act('b', 'answers', { round, answers: [`${letter}osa`, 'zzz', ''] });
    assert.throws(() => act('a', 'stop', { round, answers: ['', '', ''] }), { code: 'incomplete' });
    const stopped = act('a', 'stop', { round, answers: words(letter) });
    assert.equal(stopped.phase, 'collecting');
    assert.equal(stopped.stoppedBy, 'Na');
    // Hasta la revisión nadie recibe respuestas ajenas.
    assert.ok(events.filter((game) => ['playing', 'collecting'].includes(game.phase)).every((game) => game.answers === null));
    const review = act('b', 'answers', { round, answers: [`${letter}osa`, `${letter}ico`, 'zzz'] });
    assert.equal(review.phase, 'review');
    assert.deepEqual(review.answers.b.map((answer) => answer.points), [10, 10, 0]);
    assert.throws(() => act('b', 'answers', { round, answers: ['', '', ''] }), { code: 'late' });
    // Con dos jugadores basta el voto del otro; volver a tocar lo quita; el propio no cuenta.
    act('a', 'vote', { round, playerId: 'b', category: 0 });
    act('b', 'vote', { round, playerId: 'b', category: 1 });
    act('b', 'vote', { round, playerId: 'a', category: 0 });
    assert.equal(act('b', 'vote', { round, playerId: 'a', category: 0 }).answers.b[0].points, 0);
    act('a', 'ready', { round });
    assert.equal(act('b', 'ready', { round }).phase, round === 3 ? 'finished' : 'scores');
  }
  assert.equal(new Set(letters).size, 3);
  assert.deepEqual(finished.map(({ ranking }) => ranking), [[{ name: 'Na', score: 90 }, { name: 'Nb', score: 30 }]]);
  assert.equal(act('b', 'create', OPTIONS).phase, 'lobby');
});

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

test('quien cierra la app no bloquea la partida y puede volver', async () => {
  const { act, words, games } = setup({ collectMs: 15, reviewMs: 40 });
  act('a', 'create', OPTIONS);
  act('b', 'join');
  const { letter } = act('a', 'start', { round: 0 });
  act('a', 'stop', { round: 1, answers: words(letter) });
  await wait(28);
  let game = games.get('es');
  assert.equal(game.phase, 'review');
  assert.equal(game.players.find((player) => player.id === 'b').active, false);
  await wait(60);
  game = games.get('es');
  assert.equal(game.phase, 'scores');
  assert.equal(game.players[0].score, 30);
  assert.throws(() => act('a', 'start', { round: 1 }), { code: 'alone' });
  act('b', 'join');
  assert.equal(act('a', 'start', { round: 1 }).phase, 'playing');
  act('a', 'leave');
  assert.equal(act('b', 'leave'), null);
});

test('una partida abandonada se cierra sola', async () => {
  const { act, games } = setup({ idleMs: 10 });
  act('a', 'create', OPTIONS);
  await wait(30);
  assert.equal(games.get('es'), null);
});

test('la app calcula el final con su propio reloj y olvida la partida al reconectar', () => {
  const state = applyTeamEvent({ messages: [], online: 1, game: null }, 'game', { game: { id: 'g', remainingMs: 5000 } }, 100);
  assert.equal(state.game.deadline, 5100);
  assert.equal(applyTeamEvent(state, 'snapshot', { messages: [], online: 1, game: null }).game, null);
});
