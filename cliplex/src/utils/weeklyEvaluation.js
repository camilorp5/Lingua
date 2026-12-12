// Evaluación semanal: horario, generación de preguntas, corrección y clasificación de palabras.
// Funciones puras (sin React ni almacenamiento), para poder probarlas con `node --test`.
import { getCardContent, getWordKey } from './flashcards.js';
import { containsHangul } from '../../shared/hangul.js';
import { t, tk } from '../i18n/index.js';
import { hideWordInText, revealsWord } from './games/hideWord.js';

// Duración de la prueba: ~30 s por pregunta, entre 10 y 60 minutos (se evalúan todas las
// palabras que tocan esa semana, así que el tamaño varía).
export const EVALUATION_DURATION_MS = 10 * 60 * 1000;
export const MAX_EVALUATION_DURATION_MS = 60 * 60 * 1000;
const SECONDS_PER_QUESTION = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
// Cada palabra lleva 2 preguntas de producción. Hasta este número de palabras, además, una de
// comprensión (para que la prueba no se haga eterna con bóvedas grandes).
const PRODUCTION_PER_WORD = 2;
const WITH_COMPREHENSION_MAX_WORDS = 15;

// --- Repaso espaciado y dominio a largo plazo -----------------------------------
// Un verde significa «esta semana la recordaste y la usaste», no «la dominas». Cada verde
// seguido (racha) aleja la siguiente prueba para comprobar que la palabra sigue ahí con el
// paso del tiempo:
//   racha 1 → 1 semana · 2 → 2 · 3 → 3 · 4 → 5 · 5 → 8 · 6 → 12 · 7 o más → 16 semanas.
// Una palabra está DOMINADA solo cuando lleva al menos MASTERY_STREAK verdes seguidos que
// abarcan MASTERY_MIN_DAYS días o más (unos 2-3 meses recordándola y usándola). Aun dominada
// se sigue evaluando (cada 3-4 meses) y sigue saliendo en videos y flashcards; un amarillo le
// quita el dominio y acorta el intervalo, y un rojo reinicia la racha.
export const MASTERY_STREAK = 4;
export const MASTERY_MIN_DAYS = 60;
const INTERVAL_WEEKS_BY_STREAK = [1, 1, 2, 3, 5, 8, 12, 16];
export const MAX_INTERVAL_WEEKS = INTERVAL_WEEKS_BY_STREAK[INTERVAL_WEEKS_BY_STREAK.length - 1];
// Margen al comparar fechas: una palabra semanal toca en la prueba siguiente aunque esta se
// haga unos días antes o después dentro de su semana.
const DUE_TOLERANCE_MS = 3 * DAY_MS;
const MAX_OPTIONS = 4;
export const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

// Aciertos de una palabra (proporción) para cada color. Ojo: además, una palabra solo es verde
// si acierta TODAS sus preguntas (ver classifyWord).
export const GREEN_THRESHOLD = 0.8;
export const YELLOW_THRESHOLD = 0.5;

// Textos en español marcados con tk(): se traducen al mostrarlos con t().
export const WEEKDAYS = [tk('Domingo'), tk('Lunes'), tk('Martes'), tk('Miércoles'), tk('Jueves'), tk('Viernes'), tk('Sábado')];

export const QUESTION_TYPE_LABELS = {
  'true-false': tk('Verdadero o falso'),
  'multiple-choice': tk('Opción múltiple'),
  'reverse-choice': tk('Elige el significado'),
  matching: tk('Empareja'),
  listening: tk('Listening'),
  speaking: tk('Speaking'),
  'fill-blank': tk('Completa la frase'),
  unscramble: tk('Ordena las letras'),
  recall: tk('Escribe la palabra'),
  translate: tk('Tradúcela'),
  'correct-usage': tk('¿Dónde está bien usada?')
};

// Evaluación sin IA: todas las respuestas se corrigen de forma objetiva.
// Producción activa: hay que RECORDAR la palabra sin verla y escribirla (o decirla) a partir de
// su significado, de su traducción o de una frase con hueco. Las tildes y la ortografía cuentan.
// Comprensión: elegir el significado, la palabra entre otras de forma parecida, la frase en la
// que está bien usada, o escribirla al oírla.
// Una palabra solo es verde si acierta TODAS sus preguntas (las de producción incluidas).
export const PRODUCTION_TYPES = new Set(['recall', 'translate', 'fill-blank', 'speaking']);

/** 'production' o 'recognition' según el tipo de pregunta. */
export function getQuestionSkill(type) {
  return PRODUCTION_TYPES.has(type) ? 'production' : 'recognition';
}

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

/** Semanas hasta la próxima evaluación según la racha de semanas seguidas en verde. */
export function getIntervalWeeks(streak) {
  const safe = Number.isInteger(streak) && streak > 0 ? streak : 0;
  return INTERVAL_WEEKS_BY_STREAK[Math.min(safe, INTERVAL_WEEKS_BY_STREAK.length - 1)];
}

/** Nueva racha tras una prueba: verde suma, amarillo resta dos, rojo reinicia. */
export function getNextStreak(previousStreak, status) {
  const previous = Number.isInteger(previousStreak) && previousStreak > 0 ? previousStreak : 0;
  if (status === 'green') return previous + 1;
  if (status === 'yellow') return Math.max(0, previous - 2);
  return 0;
}

/**
 * ¿Dominada? Racha de al menos MASTERY_STREAK verdes que empezó hace MASTERY_MIN_DAYS días o
 * más (`greenSince`: primer verde de la racha; `at`: momento de la última prueba, en ms).
 */
export function isMasteredStreak(streak, greenSince, at) {
  const since = Date.parse(greenSince || '');
  return Number.isInteger(streak) && streak >= MASTERY_STREAK
    && !Number.isNaN(since) && at - since >= MASTERY_MIN_DAYS * DAY_MS;
}

/**
 * Nivel de una palabra según su último resultado: 'mastered' (dominada), 'consolidating'
 * (verde, pero aún sin meses de racha), 'yellow', 'red' o null (sin evaluar).
 */
export function getMasteryLevel(result) {
  if (!result?.status) return null;
  if (result.status === 'green') return result.mastered ? 'mastered' : 'consolidating';
  return result.status === 'yellow' || result.status === 'red' ? result.status : null;
}

/**
 * Momento (ms) desde el que la palabra vuelve a la prueba, o null si nunca se evaluó.
 * Resultados antiguos (sin `dueAt`): las verdes al terminar su descanso, el resto a la semana.
 */
export function getDueAt(result) {
  if (!result?.status) return null;
  const dueAt = Date.parse(result.dueAt || '');
  if (!Number.isNaN(dueAt)) return dueAt;
  const restUntil = Date.parse(result.restUntil || '');
  if (result.status === 'green' && !Number.isNaN(restUntil)) return restUntil;
  const evaluatedAt = Date.parse(result.evaluatedAt || '');
  return Number.isNaN(evaluatedAt) ? 0 : evaluatedAt + WEEK_MS - DUE_TOLERANCE_MS;
}

/** ¿Toca evaluar la palabra? Las nuevas siempre. */
export function isWordDue(result, now) {
  const dueAt = getDueAt(result);
  return dueAt === null || dueAt <= now;
}

/**
 * Color vigente de una palabra según su último resultado: 'green' (acertada y esperando su
 * próxima prueba; sigue saliendo en el feed y en las flashcards, solo que menos), 'yellow',
 * 'red' o null (sin evaluar, o verde a la que ya le toca).
 */
export function getActiveStatus(result, now) {
  if (!result?.status) return null;
  if (result.status === 'green') return isWordDue(result, now) ? null : 'green';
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

// Orden en la prueba: primero lo que más cuesta, luego las nuevas, luego las que repasan.
const TEST_PRIORITY = { red: 0, yellow: 1, green: 3 };

/**
 * Palabras de la prueba de esta semana: TODAS a las que les toca (nuevas, rojas, amarillas,
 * verdes semanales y las espaciadas cuyo intervalo terminó). Las demás descansan.
 */
export function selectEvaluationWords(vaultWords, wordResults, now, { max = Infinity, random = Math.random } = {}) {
  const seen = new Set();
  const candidates = shuffle(vaultWords.filter((entry) => {
    if (!entry?.word?.trim()) return false;
    const key = getWordKey(entry);
    if (seen.has(key)) return false;
    seen.add(key);
    return isWordDue(wordResults?.[key], now);
  }), random);
  return candidates
    .map((entry, index) => ({ entry, index, priority: TEST_PRIORITY[wordResults?.[getWordKey(entry)]?.status] ?? 2 }))
    .sort((left, right) => left.priority - right.priority || left.index - right.index)
    .slice(0, max)
    .map(({ entry }) => entry);
}

/** Preguntas por palabra según cuántas palabras entran en la prueba (2 de producción + 1 de comprensión). */
export function getQuestionsPerWord(wordCount) {
  return PRODUCTION_PER_WORD + (wordCount <= WITH_COMPREHENSION_MAX_WORDS ? 1 : 0);
}

/** Duración de una prueba con este número de preguntas. */
export function getEvaluationDurationMs(questionCount) {
  return Math.min(
    MAX_EVALUATION_DURATION_MS,
    Math.max(EVALUATION_DURATION_MS, questionCount * SECONDS_PER_QUESTION * 1000)
  );
}

// --- Feed: frecuencia según el color ----------------------------------------
// Ninguna palabra desaparece del feed: verlas en contexto real es lo que las mantiene vivas.
// El color solo cambia cuántos clips salen y cuándo.

/** Orden en la cola del feed: rojas primero, luego sin evaluar, amarillas y verdes (estable). */
export function sortByFeedPriority(words, statuses) {
  const priority = (word) => ({ red: 0, yellow: 2, green: 3 }[statuses?.[word.toLocaleLowerCase()]] ?? 1);
  return words
    .map((word, index) => ({ word, index }))
    .sort((left, right) => priority(left.word) - priority(right.word) || left.index - right.index)
    .map(({ word }) => word);
}

// Parte de los clips de una palabra que entra en el feed según su color (mínimo 2).
const CLIP_SHARE_BY_STATUS = { yellow: 0.6, green: 0.4 };

/** Amarillas: 60 % de los clips; verdes: 40 % (repaso de mantenimiento). Mínimo 2. El resto, todos. */
export function limitClipsForStatus(clips, status) {
  const share = CLIP_SHARE_BY_STATUS[status];
  if (!share || clips.length <= 2) return clips;
  return clips.slice(0, Math.max(2, Math.ceil(clips.length * share)));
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

/** Forma exacta: minúsculas y sin signos alrededor, pero CON tildes (é ≠ e). */
function strictForm(value) {
  return String(value ?? '')
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Respuesta escrita: exacta. Solo se ignoran mayúsculas, espacios y signos; las tildes y
 * cualquier letra de más o de menos cuentan como error.
 */
export function isTextAnswerCorrect(answer, expected) {
  const given = strictForm(answer);
  return Boolean(given) && given === strictForm(expected);
}

/** ¿Falla solo por las tildes? (para explicarlo en la corrección; sigue contando como error). */
export function isOnlyAccentError(answer, expected) {
  const given = normalizeAnswer(answer);
  return Boolean(given) && !isTextAnswerCorrect(answer, expected) && given === normalizeAnswer(expected);
}

/**
 * Lo dicho por voz: alguna alternativa del reconocedor contiene la palabra completa. Las tildes
 * se ignoran (el reconocedor no siempre las pone), pero no se perdona ninguna letra.
 */
export function isSpokenAnswerCorrect(transcript, expected) {
  const target = normalizeAnswer(expected);
  if (!target) return false;
  return String(transcript ?? '').split('|').some((alternative) => ` ${normalizeAnswer(alternative)} `.includes(` ${target} `));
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

// --- Generación de preguntas ---------------------------------------------

function toItem(entry, uiLang) {
  const content = getCardContent(entry);
  const word = entry.word.trim();
  const translation = uiLang ? String(entry.dictionaryMeaning?.[uiLang] || '').trim() : '';
  const blank = createBlank(content.example, entry.word);
  return {
    key: getWordKey(entry),
    word,
    // Sin la palabra dentro: el significado se usa como pista y como opción.
    meaning: hideWordInText(content.meaning, entry.word),
    // Traducción al idioma de la interfaz, salvo que sea un calco de la palabra.
    translation: translation && !revealsWord(translation, word) ? translation : '',
    blank,
    // Frase de ejemplo tal cual (para «¿Dónde está bien usada?»).
    sentence: blank ? content.example.trim() : ''
  };
}

function wordDistance(left, right) {
  return levenshtein(normalizeAnswer(left), normalizeAnswer(right));
}

/** Otras palabras ordenadas de más a menos parecidas en la forma (las más fáciles de confundir). */
function bySimilarForm(item, others, random) {
  return shuffle(others, random)
    .map((other, index) => ({ other, index, distance: wordDistance(item.word, other.word) }))
    .sort((left, right) => left.distance - right.distance || left.index - right.index)
    .map(({ other }) => other);
}

function pickOptions(correct, distractors, random) {
  const options = shuffle([correct, ...distractors.slice(0, MAX_OPTIONS - 1)], random);
  return { options, correctIndex: options.indexOf(correct) };
}

/** La palabra en el hueco de otra frase, con mayúscula si el hueco abre la frase. */
function fillBlankWith(blankText, word) {
  const index = blankText.indexOf('_____');
  const atStart = !/[\p{L}\p{N}]/u.test(blankText.slice(0, index));
  const form = atStart ? word.charAt(0).toLocaleUpperCase() + word.slice(1) : word;
  return blankText.replace('_____', form);
}

/**
 * Preguntas de la prueba, sin IA: todas se corrigen de forma objetiva. `words` son las palabras
 * evaluadas; `pool` (toda la bóveda del idioma) aporta las opciones incorrectas y las frases
 * de otras palabras. `canSpeak`: el navegador reconoce voz. `uiLang`: idioma de la interfaz
 * (para las traducciones). `previous`: resultados guardados ({ clave: resultado }).
 *
 * Cada palabra lleva DOS preguntas de producción distintas (escribirla a partir del
 * significado, de la traducción o de una frase con hueco, o decirla) y, si la prueba no es muy
 * larga, una de comprensión (en qué frase está bien usada, elegir el significado, elegirla
 * entre palabras parecidas o escribirla al oírla). Las de producción van primero: así las
 * opciones de las otras no regalan la respuesta. A las que ya estaban en verde se les quita la
 * pista del significado en la frase con hueco: solo el contexto.
 */
export function buildEvaluationQuestions(words, {
  pool = words,
  canSpeak = false,
  uiLang = '',
  previous = {},
  random = Math.random,
  withComprehension = words.length <= WITH_COMPREHENSION_MAX_WORDS
} = {}) {
  const items = words.filter((entry) => entry?.word?.trim()).map((entry) => toItem(entry, uiLang));
  const poolItems = pool.filter((entry) => entry?.word?.trim()).map((entry) => toItem(entry, uiLang));
  const production = [];
  const recognition = [];
  const typeCounts = {};
  let nextId = 0;
  const add = (question) => {
    const full = { id: `q${nextId += 1}`, skill: getQuestionSkill(question.type), ...question };
    (full.skill === 'production' ? production : recognition).push(full);
    typeCounts[question.type] = (typeCounts[question.type] || 0) + 1;
  };
  const others = (item) => poolItems.filter((other) => other.key !== item.key);

  const productionBuilders = {
    // Del significado (en el idioma que se aprende) a la palabra, sin opciones.
    recall: (item) => (item.meaning ? { meaning: item.meaning, answer: item.word } : null),
    // De la traducción a la palabra.
    translate: (item) => (item.translation ? { translation: item.translation, answer: item.word } : null),
    'fill-blank': (item, { hardened }) => (item.blank
      ? { sentence: item.blank.text, answer: item.blank.answer, hint: hardened ? '' : item.meaning }
      : null),
    // Se ve el significado (o la traducción), no la palabra: hay que recordarla y decirla.
    speaking: (item) => {
      const cue = item.meaning || item.translation;
      return canSpeak && cue ? { word: item.word, meaning: cue } : null;
    }
  };
  const recognitionBuilders = {
    // Su frase de ejemplo frente a frases de otras palabras con esta metida en el hueco.
    'correct-usage': (item) => {
      if (!item.sentence) return null;
      const wrong = [...new Set(shuffle(others(item).filter((other) => other.blank), random)
        .map((other) => fillBlankWith(other.blank.text, item.word)))];
      if (wrong.length < 2) return null;
      return { word: item.word, ...pickOptions(item.sentence, wrong, random) };
    },
    // Del significado a la palabra, entre palabras de forma parecida.
    'multiple-choice': (item) => {
      const distractors = [...new Set(bySimilarForm(item, others(item), random).map((other) => other.word))]
        .filter((word) => normalizeAnswer(word) !== normalizeAnswer(item.word));
      if (!item.meaning || distractors.length < 2) return null;
      return { meaning: item.meaning, ...pickOptions(item.word, distractors, random) };
    },
    // De la palabra a su significado; las opciones falsas son de palabras parecidas.
    'reverse-choice': (item) => {
      const distractors = [...new Set(bySimilarForm(item, others(item), random)
        .map((other) => other.meaning)
        .filter((meaning) => meaning && meaning !== item.meaning))];
      if (!item.meaning || distractors.length < 2) return null;
      return { word: item.word, ...pickOptions(item.meaning, distractors, random) };
    },
    listening: (item) => ({ word: item.word })
  };

  const leastUsedFirst = (types) => shuffle(types, random)
    .sort((left, right) => (typeCounts[left] || 0) - (typeCounts[right] || 0));
  const build = (item, builders, type, options = {}) => {
    const data = builders[type](item, options);
    return data ? { type, wordKeys: [item.key], ...data } : null;
  };

  for (const item of shuffle(items, random)) {
    const hardened = previous?.[item.key]?.status === 'green';
    // 1) Dos de producción: una en contexto (frase con hueco) si se puede, y otra a partir
    //    del significado, la traducción o de viva voz.
    const chosen = [];
    const fromContext = build(item, productionBuilders, 'fill-blank', { hardened });
    if (fromContext) chosen.push(fromContext);
    for (const type of leastUsedFirst(['recall', 'translate', 'speaking'])) {
      if (chosen.length >= PRODUCTION_PER_WORD) break;
      const question = build(item, productionBuilders, type, { hardened });
      if (question) chosen.push(question);
    }
    chosen.forEach(add);

    // 2) Comprensión (o, si no hubo ninguna de producción, al menos esta).
    if (withComprehension || !chosen.length) {
      const preferred = ['correct-usage', ...leastUsedFirst(['multiple-choice', 'reverse-choice', 'listening'])];
      for (const type of preferred) {
        const question = build(item, recognitionBuilders, type);
        if (question) {
          add(question);
          break;
        }
      }
    }
  }
  return [...shuffle(production, random), ...shuffle(recognition, random)];
}

// --- Corrección y clasificación ------------------------------------------

/** [{ key, correct, skill }] de una pregunta con la respuesta dada (undefined = sin responder). */
export function gradeQuestion(question, answer) {
  const skill = question.skill || getQuestionSkill(question.type);
  const single = (correct) => [{ key: question.wordKeys[0], correct: Boolean(correct), skill }];
  switch (question.type) {
    case 'true-false':
      return single(answer === question.answer);
    case 'multiple-choice':
    case 'reverse-choice':
    case 'correct-usage':
      return single(answer === question.correctIndex);
    case 'matching':
      return question.pairs.map(({ key }) => ({
        key,
        correct: question.meanings[answer?.[key]]?.key === key,
        skill
      }));
    case 'listening':
      return single(isTextAnswerCorrect(answer, question.word));
    case 'speaking':
      return single(isSpokenAnswerCorrect(answer, question.word));
    case 'fill-blank':
    case 'unscramble':
    case 'recall':
    case 'translate':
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
 * Color de una palabra en una prueba. Exigente: verde solo si acierta TODAS sus preguntas y al
 * menos una era de producción. Si falla alguna, amarillo con al menos la mitad bien; si no, rojo.
 */
export function classifyWord(stats) {
  const production = stats.production || { correct: 0, total: 0 };
  if (stats.total > 0 && stats.correct === stats.total && production.total > 0) return 'green';
  return stats.ratio >= YELLOW_THRESHOLD ? 'yellow' : 'red';
}

/**
 * Resultado de la prueba: aciertos totales y, por palabra, { word, correct, total, ratio,
 * production, recognition, status }. Las preguntas sin responder cuentan como fallos.
 */
export function scoreEvaluation(questions, answers, words) {
  const names = new Map(words.map((entry) => [getWordKey(entry), entry.word]));
  const perWord = {};
  let correct = 0;
  let total = 0;
  const graded = questions.map((question) => {
    const results = gradeQuestion(question, answers[question.id]);
    results.forEach((result) => {
      const stats = perWord[result.key] || (perWord[result.key] = {
        word: names.get(result.key) || result.key,
        correct: 0,
        total: 0,
        production: { correct: 0, total: 0 },
        recognition: { correct: 0, total: 0 }
      });
      const skill = stats[result.skill] || stats.recognition;
      stats.total += 1;
      skill.total += 1;
      total += 1;
      if (result.correct) {
        stats.correct += 1;
        skill.correct += 1;
        correct += 1;
      }
    });
    return { question, answer: answers[question.id], results };
  });
  Object.values(perWord).forEach((stats) => {
    stats.ratio = stats.total ? stats.correct / stats.total : 0;
    stats.status = classifyWord(stats);
  });
  return { correct, total, perWord, graded };
}

/**
 * Resultados por palabra para guardar, con la racha, el dominio y la próxima fecha de
 * evaluación. `previous`: resultados guardados antes de esta prueba. `weekStart`: inicio (fecha
 * del horario) de la semana de esta prueba; el intervalo se cuenta desde ahí, no desde el día
 * en que se hizo, para que una prueba hecha tarde no retrase la siguiente.
 */
export function toStoredWordResults(perWord, evaluatedAt, { previous = {}, weekStart = evaluatedAt } = {}) {
  const stored = {};
  Object.entries(perWord).forEach(([key, stats]) => {
    const before = previous?.[key];
    const streak = getNextStreak(before?.streak, stats.status);
    // Inicio de la racha de verdes: se mantiene mientras siga verde (resultados antiguos sin
    // `greenSince`: la fecha de su último verde).
    const greenSince = stats.status !== 'green'
      ? null
      : before?.status === 'green' && (before.greenSince || before.evaluatedAt)
        ? before.greenSince || before.evaluatedAt
        : new Date(evaluatedAt).toISOString();
    const mastered = stats.status === 'green' && isMasteredStreak(streak, greenSince, evaluatedAt);
    const intervalWeeks = stats.status === 'green' ? getIntervalWeeks(streak) : 1;
    stored[key] = {
      status: stats.status,
      ratio: Math.round(stats.ratio * 100) / 100,
      evaluatedAt: new Date(evaluatedAt).toISOString(),
      streak,
      greenSince,
      mastered,
      masteredAt: mastered ? before?.masteredAt || new Date(evaluatedAt).toISOString() : null,
      production: stats.production ? { ...stats.production } : { correct: 0, total: 0 },
      intervalWeeks,
      dueAt: new Date(weekStart + intervalWeeks * WEEK_MS - DUE_TOLERANCE_MS).toISOString()
    };
  });
  return stored;
}

/** Texto corto para la próxima evaluación de una palabra. */
export function describeInterval(intervalWeeks) {
  if (!intervalWeeks || intervalWeeks <= 1) return t('la próxima semana');
  return t('en {weeks} semanas', { weeks: intervalWeeks });
}
