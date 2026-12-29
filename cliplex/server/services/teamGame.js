// Partidas de Stop de Lingua Team: una por grupo, solo en memoria (si el servidor se reinicia, la
// partida se pierde; el chat no). El servidor manda en letras, tiempos y puntos, y durante la ronda
// nadie recibe las respuestas de los demás.
//
// Fases: lobby → playing → collecting (unos segundos para que lleguen las respuestas) → review
// (se ven y se votan) → scores → playing… → finished.
import { randomUUID } from 'node:crypto';
import {
  MAX_ANSWER_LENGTH, MAX_CATEGORIES, MAX_CATEGORY_LENGTH, MAX_PLAYERS, MIN_CATEGORIES, MIN_PLAYERS,
  ROUND_OPTIONS, SECONDS_OPTIONS, STOP_LANGUAGES, scoreRound, startsWithLetter
} from '../../shared/stopGame.js';
import { cleanLine } from './teamChat.js';

const DEFAULT_TIMES = {
  collectMs: 5 * 1000,
  reviewMs: 120 * 1000,
  // Partidas abandonadas: en la sala de espera, entre rondas o ya terminadas.
  idleMs: 10 * 60 * 1000
};

const fail = (code, message) => Object.assign(new Error(message), { status: 409, code });

/** Categorías limpias y sin repetir, o null si no son válidas. */
export function sanitizeCategories(value) {
  if (!Array.isArray(value) || value.length > MAX_CATEGORIES) return null;
  const labels = value.map((label) => cleanLine(label)).filter((label) => /\p{L}/u.test(label) && [...label].length <= MAX_CATEGORY_LENGTH);
  const unique = labels.filter((label, index) => labels.findIndex((other) => other.toLocaleLowerCase() === label.toLocaleLowerCase()) === index);
  return unique.length === value.length && unique.length >= MIN_CATEGORIES ? unique : null;
}

/** `onChange(lang, partida pública | null)`; `onFinish(lang, { authorId, name, ranking })`. */
export function createTeamGames({ onChange = () => {}, onFinish = () => {}, now = Date.now, random = Math.random, times = {} } = {}) {
  const games = new Map();
  const { collectMs, reviewMs, idleMs } = { ...DEFAULT_TIMES, ...times };

  const activePlayers = (game) => [...game.players.values()].filter((player) => player.active);

  function isRejected(game, playerId, category) {
    const against = game.votes.get(`${playerId}|${category}`)?.size || 0;
    const others = activePlayers(game).filter((player) => player.id !== playerId).length;
    return against > others / 2;
  }

  function getPoints(game) {
    return game.points || scoreRound({
      answers: Object.fromEntries(game.answers), categoryCount: game.categories.length, letter: game.letter, lang: game.lang,
      isRejected: (id, category) => isRejected(game, id, category)
    });
  }

  function toPublic(game) {
    if (!game) return null;
    const { id, phase, categories, rounds, seconds, round, letter, stoppedBy } = game;
    const showAnswers = phase === 'review' || phase === 'scores' || phase === 'finished';
    const points = showAnswers ? getPoints(game) : null;
    return {
      id, phase, categories, rounds, seconds, round, letter, stoppedBy,
      remainingMs: phase === 'playing' || phase === 'review' ? Math.max(0, game.deadline - now()) : null,
      players: [...game.players.values()].map((player) => ({
        id: player.id, name: player.name, score: player.score, active: player.active, ready: game.ready.has(player.id)
      })),
      answers: showAnswers
        ? Object.fromEntries([...game.answers].map(([playerId, texts]) => [playerId, texts.map((text, category) => ({
          text,
          points: points[playerId][category],
          against: [...(game.votes.get(`${playerId}|${category}`) || [])]
        }))]))
        : null
    };
  }

  const publish = (game) => onChange(game.lang, toPublic(game));

  function schedule(game, ms, task) {
    clearTimeout(game.timer);
    game.deadline = now() + ms;
    game.timer = setTimeout(() => {
      if (games.get(game.lang) === game) task();
    }, ms);
    game.timer.unref?.();
  }

  function close(game) {
    clearTimeout(game.timer);
    games.delete(game.lang);
    onChange(game.lang, null);
  }

  function startRound(game) {
    const { letters } = STOP_LANGUAGES[game.lang];
    const unused = letters.filter((letter) => !game.usedLetters.includes(letter));
    game.letter = unused[Math.floor(random() * unused.length)];
    game.usedLetters.push(game.letter);
    game.round += 1;
    game.phase = 'playing';
    game.stoppedBy = null;
    game.answers = new Map();
    game.submitted = new Set();
    game.votes = new Map();
    game.ready = new Set();
    game.points = null;
    schedule(game, game.seconds * 1000, () => collect(game, null));
    publish(game);
  }

  function collect(game, stoppedBy) {
    game.phase = 'collecting';
    game.stoppedBy = stoppedBy;
    schedule(game, collectMs, () => review(game));
    publish(game);
  }

  function review(game) {
    // Quien no envió nada en toda la ronda (cerró la app) deja de contar hasta que vuelva.
    for (const player of game.players.values()) {
      if (!game.answers.has(player.id)) player.active = false;
    }
    if (!game.answers.size) return close(game);
    game.phase = 'review';
    schedule(game, reviewMs, () => finishRound(game));
    return publish(game);
  }

  function finishRound(game) {
    const points = getPoints(game);
    // Ya no cambian aunque alguien se vaya.
    game.points = points;
    for (const [id, list] of Object.entries(points)) {
      const player = game.players.get(id);
      if (player) player.score += list.reduce((sum, value) => sum + value, 0);
    }
    game.phase = game.round >= game.rounds ? 'finished' : 'scores';
    game.ready = new Set();
    schedule(game, idleMs, () => close(game));
    publish(game);
    if (game.phase === 'finished') {
      const ranking = [...game.players.values()].sort((left, right) => right.score - left.score).map(({ name, score }) => ({ name, score }));
      onFinish(game.lang, { id: game.id, authorId: game.hostId, name: game.hostName, ranking });
    }
  }

  function advanceIfComplete(game) {
    const players = activePlayers(game);
    if (game.phase === 'collecting' && players.every((player) => game.submitted.has(player.id))) review(game);
    else if (game.phase === 'review' && players.every((player) => game.ready.has(player.id))) finishRound(game);
    else publish(game);
  }

  function getPlayer(game, authorId) {
    const player = game?.players.get(authorId);
    if (!player) throw fail('not-playing', 'No estás en la partida');
    player.active = true;
    return player;
  }

  function saveAnswers(game, player, answers, round) {
    if (round !== game.round || (game.phase !== 'playing' && game.phase !== 'collecting')) throw fail('late', 'La ronda ya terminó');
    if (!Array.isArray(answers) || answers.length !== game.categories.length) throw Object.assign(new Error('Respuestas inválidas'), { status: 400 });
    game.answers.set(player.id, answers.map((answer) => [...cleanLine(answer)].slice(0, MAX_ANSWER_LENGTH).join('')));
  }

  const actions = {
    create(lang, game, { authorId, name, categories, rounds, seconds }) {
      if (game && game.phase !== 'finished') throw fail('exists', 'Ya hay una partida en este grupo');
      const labels = sanitizeCategories(categories);
      if (!labels || !ROUND_OPTIONS.includes(rounds) || !SECONDS_OPTIONS.includes(seconds)) throw Object.assign(new Error('Partida inválida'), { status: 400 });
      if (game) clearTimeout(game.timer);
      const next = {
        id: randomUUID(), lang, phase: 'lobby', hostId: authorId, hostName: name, categories: labels, rounds, seconds,
        round: 0, letter: null, usedLetters: [], stoppedBy: null, players: new Map(), answers: new Map(),
        submitted: new Set(), votes: new Map(), ready: new Set(), deadline: 0, timer: null
      };
      next.players.set(authorId, { id: authorId, name, score: 0, active: true });
      games.set(lang, next);
      schedule(next, idleMs, () => close(next));
      publish(next);
    },
    join(lang, game, { authorId, name }) {
      if (!game || game.phase === 'finished') throw fail('gone', 'La partida ya terminó');
      const player = game.players.get(authorId);
      if (!player && game.players.size >= MAX_PLAYERS) throw fail('full', 'La partida está llena');
      if (player) Object.assign(player, { name, active: true });
      else game.players.set(authorId, { id: authorId, name, score: 0, active: true });
      publish(game);
    },
    leave(lang, game, { authorId }) {
      if (!game?.players.delete(authorId)) return;
      game.answers.delete(authorId);
      if (!activePlayers(game).length) close(game);
      else advanceIfComplete(game);
    },
    start(lang, game, { authorId, round }) {
      getPlayer(game, authorId);
      // Dos personas pulsan a la vez: la segunda no se salta una ronda.
      if ((game.phase !== 'lobby' && game.phase !== 'scores') || round !== game.round) return;
      if (activePlayers(game).length < MIN_PLAYERS) throw fail('alone', 'Hace falta otra persona');
      startRound(game);
    },
    /** Borrador (mientras se juega) o respuestas definitivas (tras el Stop). No se anuncia a nadie. */
    answers(lang, game, { authorId, answers, round }) {
      const player = getPlayer(game, authorId);
      saveAnswers(game, player, answers, round);
      if (game.phase === 'collecting') {
        game.submitted.add(player.id);
        if (activePlayers(game).every(({ id }) => game.submitted.has(id))) review(game);
      }
    },
    stop(lang, game, { authorId, answers, round }) {
      const player = getPlayer(game, authorId);
      saveAnswers(game, player, answers, round);
      game.submitted.add(player.id);
      if (game.phase === 'collecting') return advanceIfComplete(game);
      if (!game.answers.get(player.id).every((answer) => startsWithLetter(answer, game.letter, lang))) throw fail('incomplete', 'Faltan respuestas');
      return collect(game, player.name);
    },
    vote(lang, game, { authorId, playerId, category, round }) {
      getPlayer(game, authorId);
      if (game.phase !== 'review' || round !== game.round) throw fail('late', 'La ronda ya terminó');
      if (playerId === authorId || !game.answers.has(playerId) || !Number.isInteger(category) || !game.categories[category]) return;
      const key = `${playerId}|${category}`;
      const voters = game.votes.get(key) || new Set();
      if (!voters.delete(authorId)) voters.add(authorId);
      game.votes.set(key, voters);
      publish(game);
    },
    ready(lang, game, { authorId, round }) {
      const player = getPlayer(game, authorId);
      if (game.phase !== 'review' || round !== game.round) return;
      game.ready.add(player.id);
      advanceIfComplete(game);
    }
  };

  return {
    isAction: (action) => Object.hasOwn(actions, action),
    get: (lang) => toPublic(games.get(lang)),
    act(lang, action, input) {
      actions[action](lang, games.get(lang) || null, input);
      return toPublic(games.get(lang));
    }
  };
}
