// Evaluación semanal: horario, generación de preguntas, corrección y clasificación de palabras.
// Funciones puras (sin React ni almacenamiento), para poder probarlas con `node --test`.
import { getCardContent, getWordKey } from './flashcards.js';
import { containsHangul } from '../../shared/hangul.js';

export const EVALUATION_DURATION_MS = 10 * 60 * 1000;
// Una palabra en verde descansa (sin videos, flashcards ni prueba) durante este tiempo.
export const GREEN_REST_DAYS = 21;
const DAY_MS = 24 * 60 * 60 * 1000;
// Palabras por prueba y preguntas por palabra (~20 preguntas en 10 minutos).
export const MAX_EVALUATION_WORDS = 10;
const QUESTIONS_PER_WORD = 2;
const MAX_MATCHING_PAIRS = 4;
const MAX_OPTIONS = 4;
export const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

// Aciertos de una palabra (proporción) para cada color.
export const GREEN_THRESHOLD = 0.8;
export const YELLOW_THRESHOLD = 0.5;

export const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

export const QUESTION_TYPE_LABELS = {
  'true-false': 'Verdadero o falso',
  'multiple-choice': 'Opción múltiple',
  'reverse-choice': 'Elige el significado',
  matching: 'Empareja',
  listening: 'Listening',
  speaking: 'Speaking',
  'fill-blank': 'Completa la frase',
  unscramble: 'Ordena las letras'
};

// --- Horario semanal ---------------------------------------------------------

/** Horario válido: { weekday: 0-6 (domingo = 0), hour: 0-23, minute: 0-59, confirmedAt }. */
export function isValidSchedule(schedule) {
  return Boolean(schedule)
    && Number.isInteger(schedule.weekday) && schedule.weekday >= 0 && schedule.weekday <= 6
    && Number.isInteger(schedule.hour) && schedule.hour >= 0 && schedule.hour <= 23
    && Number.isInteger(schedule.minute) && schedule.minute >= 0 && schedule.minute <= 59
    && !Number.isNaN(Date.parse(schedule.confirmedAt));
}

/** Última ocurrencia del horario (día y hora locales) que es <= `now` (ms). */
export function getLatestOccurrence(schedule, now) {
  const date = new Date(now);
  date.setHours(schedule.hour, schedule.minute, 0, 0);
  date.setDate(date.getDate() - ((date.getDay() - schedule.weekday + 7) % 7));
  if (date.getTime() > now) date.setDate(date.getDate() - 7);
  return date.getTime();
}

/** Primera ocurrencia del horario estrictamente posterior a `after` (ms). */
export function getNextOccurrence(schedule, after) {
  const latest = getLatestOccurrence(schedule, after);
  const next = new Date(latest);
  next.setDate(next.getDate() + 7);
  return next.getTime();
}

/**
 * ¿Se puede hacer la prueba ahora? La primera vez se habilita en la primera ocurrencia del
 * horario posterior a su confirmación; después, una vez por semana (por idioma).
 * Devuelve { status: 'unscheduled' | 'locked' | 'available', availableAt?, since? }.
 */
export function getAvailability(schedule, lastTakenAt, now) {
  if (!isValidSchedule(schedule)) return { status: 'unscheduled' };
  const confirmedAt = Date.parse(schedule.confirmedAt);
  const firstOccurrence = getLatestOccurrence(schedule, confirmedAt) === confirmedAt
    ? confirmedAt
    : getNextOccurrence(schedule, confirmedAt);
  if (now < firstOccurrence) return { status: 'locked', availableAt: firstOccurrence };

  const latest = getLatestOccurrence(schedule, now);
  const takenAt = Date.parse(lastTakenAt || '');
  if (!Number.isNaN(takenAt) && takenAt >= latest) {
    return { status: 'locked', availableAt: getNextOccurrence(schedule, now), takenThisWeek: true };
  }
  return { status: 'available', since: latest };
}

// --- Estado de cada palabra --------------------------------------------------

/**
 * Color vigente de una palabra según su último resultado: 'green' (descansando),
 * 'yellow', 'red' o null (sin evaluar, o verde cuyo descanso ya terminó).
 */
export function getActiveStatus(result, now) {
  if (!result?.status) return null;
  if (result.status === 'green') {
    const restUntil = Date.parse(result.restUntil || '');
    return !Number.isNaN(restUntil) && restUntil > now ? 'green' : null;
  }
  return result.status === 'yellow' || result.status === 'red' ? result.status : null;
}

/** { clave: color } solo con los colores vigentes. */
export function getActiveStatuses(wordResults, now) {
  const statuses = {};
  Object.entries(wordResults || {}).forEach(([key, result]) => {
    const status = getActiveStatus(result, now);
    if (status) statuses[key] = status;
  });
  return statuses;
}

// Prioridad en la prueba: primero lo que más cuesta.
const TEST_PRIORITY = { red: 0, yellow: 1 };

/** Palabras para la prueba: sin las verdes en descanso; rojas, amarillas y nuevas primero. */
export function selectEvaluationWords(vaultWords, wordResults, now, { max = MAX_EVALUATION_WORDS, random = Math.random } = {}) {
  const candidates = shuffle(vaultWords.filter((entry) => entry?.word), random)
    .filter((entry) => getActiveStatus(wordResults?.[getWordKey(entry)], now) !== 'green');
  return candidates
    .map((entry, index) => ({ entry, index, priority: TEST_PRIORITY[wordResults?.[getWordKey(entry)]?.status] ?? 2 }))
    .sort((left, right) => left.priority - right.priority || left.index - right.index)
    .slice(0, max)
    .map(({ entry }) => entry);
}

// --- Feed: frecuencia según el color ----------------------------------------

/** Orden en la cola del feed: rojas primero, amarillas al final (estable). */
export function sortByFeedPriority(words, statuses) {
  const priority = (word) => ({ red: 0, yellow: 2 }[statuses?.[word.toLocaleLowerCase()]] ?? 1);
  return words
    .map((word, index) => ({ word, index }))
    .sort((left, right) => priority(left.word) - priority(right.word) || left.index - right.index)
    .map(({ word }) => word);
}

/** Amarillas: menos clips (40 %, mínimo 2). El resto, todos. */
export function limitClipsForStatus(clips, status) {
  if (status !== 'yellow' || clips.length <= 2) return clips;
  return clips.slice(0, Math.max(2, Math.ceil(clips.length * 0.4)));
}

/**
 * Mezcla clips nuevos en la parte del feed aún no vista (`tail`): rojas en la primera mitad
 * (salen antes y más seguido), amarillas en la segunda, el resto en cualquier sitio (como antes).
 */
export function mergeIntoFeedTail(tail, newClips, status, random = Math.random) {
  if (status !== 'red' && status !== 'yellow') return shuffle([...tail, ...newClips], random);
  const half = Math.ceil(tail.length / 2);
  const first = tail.slice(0, half);
  const second = tail.slice(half);
  return status === 'red'
    ? [...shuffle([...first, ...newClips], random), ...shuffle(second, random)]
    : [...shuffle(first, random), ...shuffle([...second, ...newClips], random)];
}

// --- Texto ----------------------------------------------------------------

export function normalizeAnswer(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function levenshtein(left, right) {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const above = previous[j];
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (left[i - 1] === right[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return previous[right.length];
}

/** Respuesta escrita: sin mayúsculas ni tildes, y se perdona una letra en palabras largas. */
export function isTextAnswerCorrect(answer, expected) {
  const given = normalizeAnswer(answer);
  const target = normalizeAnswer(expected);
  if (!given || !target) return false;
  if (given === target) return true;
  return target.length >= 6 && levenshtein(given, target) <= 1;
}

/** Lo dicho por voz contiene la palabra (o casi). */
export function isSpokenAnswerCorrect(transcript, expected) {
  const spoken = normalizeAnswer(transcript);
  const target = normalizeAnswer(expected);
  if (!spoken || !target) return false;
  if (` ${spoken} `.includes(` ${target} `)) return true;
  return spoken.split(' ').some((token) => isTextAnswerCorrect(token, target));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Frase con la palabra tapada, o null si la frase no la contiene tal cual. */
export function createBlank(sentence, word) {
  if (!sentence || !word) return null;
  // Coreano: la palabra lleva partículas pegadas ("사랑을"); se tapa solo la palabra.
  const tail = containsHangul(word) ? '' : '(?=[^\\p{L}\\p{N}]|$)';
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])(${escapeRegExp(word.trim())})${tail}`, 'iu');
  const match = sentence.match(pattern);
  if (!match) return null;
  const start = match.index + match[1].length;
  return {
    text: `${sentence.slice(0, start)}_____${sentence.slice(start + match[2].length)}`,
    answer: match[2]
  };
}

function shuffle(items, random = Math.random) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function scramble(word, random) {
  const letters = [...word];
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = shuffle(letters, random).join('');
    if (candidate.toLocaleLowerCase() !== word.toLocaleLowerCase()) return candidate;
  }
  return [...letters].reverse().join('');
}

// --- Generación de preguntas ---------------------------------------------

function toItem(entry) {
  const content = getCardContent(entry);
  return {
    key: getWordKey(entry),
    word: entry.word.trim(),
    meaning: content.meaning.trim(),
    blank: createBlank(content.example, entry.word)
  };
}

function pickOptions(correct, distractors, random) {
  const options = shuffle([correct, ...shuffle(distractors, random).slice(0, MAX_OPTIONS - 1)], random);
  return { options, correctIndex: options.indexOf(correct) };
}

/**
 * Preguntas de la prueba. `words` son las palabras evaluadas; `pool` (toda la bóveda del
 * idioma) aporta las opciones incorrectas. `canSpeak`: el navegador reconoce voz.
 */
export function buildEvaluationQuestions(words, { pool = words, canSpeak = false, random = Math.random } = {}) {
  const items = words.filter((entry) => entry?.word?.trim()).map(toItem);
  const poolItems = pool.filter((entry) => entry?.word?.trim()).map(toItem);
  const questions = [];
  const remaining = new Map(items.map((item) => [item.key, QUESTIONS_PER_WORD]));
  const typeCounts = {};
  let nextId = 0;
  const add = (question) => {
    questions.push({ id: `q${nextId += 1}`, ...question });
    typeCounts[question.type] = (typeCounts[question.type] || 0) + 1;
  };

  // Emparejar: una pregunta con varias palabras (cuenta como una pregunta de cada una).
  const withMeaning = items.filter((item) => item.meaning);
  if (withMeaning.length >= 3) {
    const pairs = shuffle(withMeaning, random).slice(0, MAX_MATCHING_PAIRS);
    add({
      type: 'matching',
      wordKeys: pairs.map((item) => item.key),
      pairs: pairs.map(({ key, word }) => ({ key, word })),
      meanings: shuffle(pairs.map(({ key, meaning }) => ({ key, text: meaning })), random)
    });
    pairs.forEach((item) => remaining.set(item.key, remaining.get(item.key) - 1));
  }

  const otherMeanings = (item) => [...new Set(poolItems
    .filter((other) => other.key !== item.key && other.meaning && other.meaning !== item.meaning)
    .map((other) => other.meaning))];
  const otherWords = (item) => [...new Set(poolItems
    .filter((other) => other.key !== item.key)
    .map((other) => other.word))];

  const builders = {
    'true-false': (item) => {
      const wrongMeanings = otherMeanings(item);
      if (!item.meaning || !wrongMeanings.length) return null;
      const isTrue = random() < 0.5;
      return {
        word: item.word,
        statement: isTrue ? item.meaning : shuffle(wrongMeanings, random)[0],
        answer: isTrue
      };
    },
    'multiple-choice': (item) => {
      const distractors = otherWords(item);
      if (!item.meaning || !distractors.length) return null;
      return { meaning: item.meaning, ...pickOptions(item.word, distractors, random) };
    },
    'reverse-choice': (item) => {
      const distractors = otherMeanings(item);
      if (!item.meaning || !distractors.length) return null;
      return { word: item.word, ...pickOptions(item.meaning, distractors, random) };
    },
    'fill-blank': (item) => (item.blank
      ? { sentence: item.blank.text, answer: item.blank.answer, hint: item.meaning }
      : null),
    listening: (item) => ({ word: item.word }),
    speaking: (item) => (canSpeak ? { word: item.word, meaning: item.meaning } : null),
    unscramble: (item) => (/^\p{L}{4,14}$/u.test(item.word)
      ? { letters: scramble(item.word, random), answer: item.word, hint: item.meaning }
      : null)
  };

  for (const item of shuffle(items, random)) {
    const used = new Set();
    while (remaining.get(item.key) > 0) {
      // Tipos posibles para esta palabra, empezando por los menos usados en la prueba.
      const candidates = shuffle(Object.keys(builders).filter((type) => !used.has(type)), random)
        .sort((left, right) => (typeCounts[left] || 0) - (typeCounts[right] || 0));
      let built = null;
      for (const type of candidates) {
        used.add(type);
        const data = builders[type](item);
        if (data) {
          built = { type, wordKeys: [item.key], ...data };
          break;
        }
      }
      if (!built) break;
      add(built);
      remaining.set(item.key, remaining.get(item.key) - 1);
    }
  }
  return shuffle(questions, random);
}

// --- Corrección y clasificación ------------------------------------------

/** [{ key, correct }] de una pregunta con la respuesta dada (undefined = sin responder). */
export function gradeQuestion(question, answer) {
  const single = (correct) => [{ key: question.wordKeys[0], correct: Boolean(correct) }];
  switch (question.type) {
    case 'true-false':
      return single(answer === question.answer);
    case 'multiple-choice':
    case 'reverse-choice':
      return single(answer === question.correctIndex);
    case 'matching':
      return question.pairs.map(({ key }) => ({
        key,
        correct: question.meanings[answer?.[key]]?.key === key
      }));
    case 'listening':
      return single(isTextAnswerCorrect(answer, question.word));
    case 'speaking':
      return single(isSpokenAnswerCorrect(answer, question.word));
    case 'fill-blank':
    case 'unscramble':
      return single(isTextAnswerCorrect(answer, question.answer));
    default:
      return single(false);
  }
}

export function classifyRatio(ratio) {
  if (ratio >= GREEN_THRESHOLD) return 'green';
  if (ratio >= YELLOW_THRESHOLD) return 'yellow';
  return 'red';
}

/**
 * Resultado de la prueba: aciertos totales y, por palabra, { word, correct, total, ratio, status }.
 * Las preguntas sin responder cuentan como fallos.
 */
export function scoreEvaluation(questions, answers, words) {
  const names = new Map(words.map((entry) => [getWordKey(entry), entry.word]));
  const perWord = {};
  let correct = 0;
  let total = 0;
  const graded = questions.map((question) => {
    const results = gradeQuestion(question, answers[question.id]);
    results.forEach((result) => {
      const stats = perWord[result.key] || (perWord[result.key] = { word: names.get(result.key) || result.key, correct: 0, total: 0 });
      stats.total += 1;
      total += 1;
      if (result.correct) {
        stats.correct += 1;
        correct += 1;
      }
    });
    return { question, answer: answers[question.id], results };
  });
  Object.values(perWord).forEach((stats) => {
    stats.ratio = stats.total ? stats.correct / stats.total : 0;
    stats.status = classifyRatio(stats.ratio);
  });
  return { correct, total, perWord, graded };
}

/** Resultados por palabra para guardar: las verdes descansan GREEN_REST_DAYS. */
export function toStoredWordResults(perWord, evaluatedAt) {
  const stored = {};
  Object.entries(perWord).forEach(([key, stats]) => {
    stored[key] = {
      status: stats.status,
      ratio: Math.round(stats.ratio * 100) / 100,
      evaluatedAt: new Date(evaluatedAt).toISOString(),
      ...(stats.status === 'green'
        ? { restUntil: new Date(evaluatedAt + GREEN_REST_DAYS * DAY_MS).toISOString() }
        : {})
    };
  });
  return stored;
}
