import { useEffect, useState } from 'react';
import MicrophoneCheck from './MicrophoneCheck.jsx';
import QuestionCard from './QuestionCard.jsx';
import {
  EVALUATION_DURATION_MS,
  MASTERY_MIN_DAYS,
  MASTERY_STREAK,
  QUESTION_TYPE_LABELS,
  WEEKDAYS,
  buildEvaluationQuestions,
  describeInterval,
  getEvaluationDurationMs,
  getMasteryLevel,
  getQuestionsPerWord,
  isOnlyAccentError,
  selectEvaluationWords
} from '../../utils/weeklyEvaluation.js';
import { getUiLanguage, getUiLocale, t, tk } from '../../i18n/index.js';
import T from '../../i18n/T.jsx';

const STATUS_STYLES = {
  green: { label: tk('Verde'), dot: 'bg-emerald-400', text: 'text-emerald-300', border: 'border-emerald-500/40' },
  yellow: { label: tk('Amarillo'), dot: 'bg-amber-400', text: 'text-amber-300', border: 'border-amber-500/40' },
  red: { label: tk('Rojo'), dot: 'bg-rose-500', text: 'text-rose-300', border: 'border-rose-500/40' }
};
// Nivel tras la prueba: un verde aislado es «en consolidación»; «dominada» exige meses de racha.
const LEVEL_LABELS = {
  mastered: tk('🟢 Dominada'),
  consolidating: tk('En consolidación'),
  yellow: tk('Casi'),
  red: tk('Por reforzar')
};
const cardClass = 'flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4';
const primaryButton = 'rounded-xl bg-amber-400 py-3 text-sm font-black text-black disabled:opacity-50';
const secondaryButton = 'rounded-xl border border-slate-700 py-2.5 text-xs font-bold text-slate-200 hover:bg-slate-800';

function formatDateTime(timestamp) {
  return new Date(timestamp).toLocaleString(getUiLocale(), {
    weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
  });
}

function formatCountdown(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  return `${minutes}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

function formatWait(ms) {
  const minutes = Math.max(1, Math.ceil(ms / 60000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return `${days} d ${hours} h`;
  if (hours) return `${hours} h ${minutes % 60} min`;
  return `${minutes} min`;
}

function ScheduleForm({ schedule, onConfirm, onCancel }) {
  const [weekday, setWeekday] = useState(schedule?.weekday ?? 0);
  const [time, setTime] = useState(schedule
    ? `${String(schedule.hour).padStart(2, '0')}:${String(schedule.minute).padStart(2, '0')}`
    : '10:00');

  function submit(event) {
    event.preventDefault();
    const [hour, minute] = time.split(':').map(Number);
    if (!Number.isInteger(hour) || !Number.isInteger(minute)) return;
    onConfirm({ weekday: Number(weekday), hour, minute });
  }

  return (
    <form onSubmit={submit} className={cardClass}>
      <h3 className="text-sm font-black text-white">📅 {t('¿Cuándo quieres hacer tu prueba semanal?')}</h3>
      <p className="text-xs text-slate-400">
        {t('La prueba se habilita cada semana desde ese día y hora. Antes no se puede empezar.')}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-xs text-slate-300">
          {t('Día')}
          <select
            value={weekday}
            onChange={(event) => setWeekday(event.target.value)}
            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          >
            {WEEKDAYS.map((name, index) => <option key={name} value={index}>{t(name)}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-300">
          {t('Hora')}
          <input
            type="time"
            required
            value={time}
            onChange={(event) => setTime(event.target.value)}
            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </label>
      </div>
      {schedule && (
        <p className="text-[11px] text-amber-300">
          {t('Al cambiar el horario, la próxima prueba se habilita en la siguiente fecha del nuevo horario.')}
        </p>
      )}
      <div className="flex gap-2">
        {onCancel && (
          <button type="button" onClick={onCancel} className={`${secondaryButton} flex-1`}>{t('Cancelar')}</button>
        )}
        <button type="submit" className={`${primaryButton} flex-1`}>{t('Confirmar horario')}</button>
      </div>
    </form>
  );
}

function StatusLegend() {
  return (
    <ul className="flex flex-col gap-1.5 text-[11px] text-slate-400">
      <li><span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-emerald-400" />
        <T k="{status}: esta semana la recordaste y la usaste. Sigue en videos y flashcards (algo menos) y vuelve a la prueba cada vez más espaciada." vars={{ status: <strong className="text-emerald-300">{t('Verde')}</strong> }} /></li>
      <li><span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-amber-400" />
        <T k="{status}: la reconoces, pero aún no la produces bien. Sale algo menos en el feed." vars={{ status: <strong className="text-amber-300">{t('Amarillo')}</strong> }} /></li>
      <li><span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-rose-500" />
        <T k="{status}: a repasar. Aparece más en el feed." vars={{ status: <strong className="text-rose-300">{t('Rojo')}</strong> }} /></li>
      <li className="mt-1 text-slate-500">
        {t('Verde exige acertar todas sus preguntas, incluidas dos en las que hay que escribirla o decirla sin verla. Se corrige exacto: las tildes cuentan.')}
      </li>
      <li className="text-slate-500">
        {t('Una palabra cuenta como dominada cuando sigue en verde {count} pruebas seguidas a lo largo de al menos {days} días. Aun dominada se sigue repasando; un amarillo le quita el dominio y un rojo reinicia su racha.', { count: MASTERY_STREAK, days: MASTERY_MIN_DAYS })}
      </li>
    </ul>
  );
}

function RunningTest({ session, onAnswer, onGoTo, onFinish, onPlayWord, speechLang }) {
  const [clock, setClock] = useState(() => Date.now());
  const remaining = session.startedAt + (session.durationMs || EVALUATION_DURATION_MS) - clock;

  // Solo muestra el reloj: el cierre por tiempo agotado lo hace useWeeklyEvaluation
  // (funciona aunque esta vista no esté abierta). El tiempo no se pausa.
  useEffect(() => {
    const interval = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  const question = session.questions[session.index];
  const isLast = session.index === session.questions.length - 1;
  const answeredCount = session.questions.filter((item) => session.answers[item.id] !== undefined && session.answers[item.id] !== '').length;

  return (
    <div className="flex flex-col gap-3">
      <div className="sticky top-0 z-10 flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-950/95 px-4 py-2 backdrop-blur">
        <span className="text-xs font-bold text-slate-300">
          {t('Pregunta {n} de {total}', { n: session.index + 1, total: session.questions.length })}
          <span className="ml-2 text-slate-500">({t('{count} respondidas', { count: answeredCount })})</span>
        </span>
        <span
          role="timer"
          aria-label={t('Tiempo restante')}
          className={`font-mono text-lg font-black ${remaining < 60000 ? 'text-rose-400' : 'text-amber-300'}`}
        >
          ⏱ {formatCountdown(remaining)}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
        <div
          className="h-full bg-amber-400 transition-all"
          style={{ width: `${((session.index + 1) / session.questions.length) * 100}%` }}
        />
      </div>

      <QuestionCard
        key={question.id}
        question={question}
        value={session.answers[question.id]}
        onChange={(value) => onAnswer(question.id, value)}
        onPlayWord={onPlayWord}
        speechLang={speechLang}
      />

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onGoTo(session.index - 1)}
          disabled={session.index === 0}
          className={`${secondaryButton} disabled:opacity-40`}
        >
          ← {t('Anterior')}
        </button>
        {isLast ? (
          <button
            type="button"
            onClick={() => {
              const pending = session.questions.length - answeredCount;
              if (pending && !window.confirm(t('Quedan {count} preguntas sin responder y contarán como falladas. ¿Finalizar?', { count: pending }))) return;
              onFinish('finished');
            }}
            className="rounded-xl bg-rose-600 py-2.5 text-xs font-black text-white hover:bg-rose-500"
          >
            🏁 {t('Finalizar prueba')}
          </button>
        ) : (
          <button type="button" onClick={() => onGoTo(session.index + 1)} className="rounded-xl bg-indigo-600 py-2.5 text-xs font-black text-white hover:bg-indigo-500">
            {t('Siguiente')} →
          </button>
        )}
      </div>
    </div>
  );
}

function describeAnswer(question, answer) {
  if (answer === undefined || answer === '') return t('Sin responder');
  switch (question.type) {
    case 'true-false': return t(answer ? 'Verdadero' : 'Falso');
    case 'multiple-choice':
    case 'reverse-choice':
    case 'correct-usage': return question.options[answer] ?? t('Sin responder');
    case 'matching': return t('Emparejamiento');
    case 'speaking': return `“${String(answer).split(' | ')[0]}”`;
    default: return String(answer);
  }
}

function describeExpected(question) {
  switch (question.type) {
    case 'true-false': return t(question.answer ? 'Verdadero' : 'Falso');
    case 'multiple-choice':
    case 'reverse-choice':
    case 'correct-usage': return question.options[question.correctIndex];
    case 'matching': return question.pairs.map((pair) => `${pair.word} → ${question.meanings.find((meaning) => meaning.key === pair.key)?.text}`).join(' · ');
    case 'listening':
    case 'speaking': return question.word;
    default: return question.answer;
  }
}

function Results({ result, onClose }) {
  const words = Object.entries(result.perWord)
    .sort(([, left], [, right]) => left.ratio - right.ratio);
  const percent = result.total ? Math.round((result.correct / result.total) * 100) : 0;
  const levelOf = (key, stats) => getMasteryLevel(result.stored?.[key]) || stats.status;
  const counts = words.reduce((current, [key, stats]) => {
    const level = levelOf(key, stats);
    return { ...current, [level]: (current[level] || 0) + 1 };
  }, {});

  return (
    <div className="flex flex-col gap-3">
      <section className={`${cardClass} items-center text-center`}>
        <span className="text-3xl">{percent >= 80 ? '🏆' : percent >= 50 ? '💪' : '📚'}</span>
        <h3 className="text-2xl font-black text-white">{percent}%</h3>
        <p className="text-xs text-slate-400">
          {t('{correct} de {total} aciertos', { correct: result.correct, total: result.total })}
          {result.reason === 'timeout' ? ` · ${t('se acabó el tiempo')}` : ''}
        </p>
        <div className="flex flex-wrap justify-center gap-3 text-xs font-bold">
          {[['mastered', 'green'], ['consolidating', 'green'], ['yellow', 'yellow'], ['red', 'red']].map(([level, color]) => (
            counts[level] ? (
              <span key={level} className={STATUS_STYLES[color].text}>
                {counts[level]} · {t(LEVEL_LABELS[level])}
              </span>
            ) : null
          ))}
        </div>
      </section>

      <section className={cardClass}>
        <h3 className="text-sm font-black text-white">{t('Tus palabras')}</h3>
        <ul className="flex flex-col gap-2">
          {words.map(([key, stats]) => (
            <li key={key} className={`flex items-center justify-between rounded-xl border bg-slate-950 px-3 py-2 ${STATUS_STYLES[stats.status].border}`}>
              <span className="flex items-center gap-2 text-sm font-bold text-white">
                <span className={`h-2.5 w-2.5 rounded-full ${STATUS_STYLES[stats.status].dot}`} />
                {stats.word}
              </span>
              <span className="flex flex-col items-end">
                <span className={`text-xs font-bold ${STATUS_STYLES[stats.status].text}`}>
                  {stats.correct}/{stats.total} · {t(LEVEL_LABELS[levelOf(key, stats)])}
                </span>
                {stats.production?.total > 0 && (
                  <span className="text-[10px] text-slate-400">
                    {t('Uso activo: {correct}/{total}', { correct: stats.production.correct, total: stats.production.total })}
                  </span>
                )}
                {result.stored?.[key] && (
                  <span className="text-[10px] text-slate-500">
                    {result.stored[key].streak > 0 ? `🔥 ${t('{count} seguidas', { count: result.stored[key].streak })} · ` : ''}
                    {t('Próxima:')} {describeInterval(result.stored[key].intervalWeeks)}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
        <StatusLegend />
      </section>

      <details className={cardClass}>
        <summary className="cursor-pointer text-sm font-black text-white">{t('Revisar respuestas')}</summary>
        <ol className="mt-2 flex flex-col gap-2">
          {result.graded.map(({ question, answer, results }) => {
            const allCorrect = results.every((item) => item.correct);
            const accentOnly = !allCorrect && typeof answer === 'string' && isOnlyAccentError(answer, question.answer || question.word);
            return (
              <li key={question.id} className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs">
                <p className="font-bold text-slate-300">
                  {allCorrect ? '✅' : '❌'} {t(QUESTION_TYPE_LABELS[question.type] || question.type)}
                  {accentOnly && <span className="ml-1 font-normal text-amber-300">· {t('fallo de tildes')}</span>}
                </p>
                <p className="mt-1 text-slate-400">{t('Tu respuesta:')} <span className="text-slate-200">{describeAnswer(question, answer)}</span></p>
                {!allCorrect && (
                  <p className="text-slate-400">{t('Correcta:')} <span className="text-emerald-300">{describeExpected(question)}</span></p>
                )}
              </li>
            );
          })}
        </ol>
      </details>

      <button type="button" onClick={onClose} className={primaryButton}>{t('Listo')}</button>
    </div>
  );
}

export default function EvaluationView({
  lang,
  languageName,
  speechLang,
  words,
  evaluation,
  onPlayWord,
  onGoToVault
}) {
  const [isEditingSchedule, setIsEditingSchedule] = useState(false);
  const [isCheckingMicrophone, setIsCheckingMicrophone] = useState(false);
  const {
    schedule,
    confirmSchedule,
    getLanguageData,
    getLanguageAvailability,
    statusesByLanguage,
    now,
    session,
    lastResult
  } = evaluation;
  const availability = getLanguageAvailability(lang);
  const languageData = getLanguageData(lang);
  const statuses = statusesByLanguage[lang] || {};
  // Palabras que tocan esta semana (todas las que no están descansando).
  const dueWords = selectEvaluationWords(words, languageData.words, now, { random: () => 0 });
  const eligibleCount = dueWords.length;
  const restingCount = words.filter((entry) => statuses[entry.word.toLocaleLowerCase()] === 'green').length;
  const estimatedMinutes = Math.round(getEvaluationDurationMs(
    Math.max(1, eligibleCount * getQuestionsPerWord(eligibleCount))
  ) / 60000);

  function start(canSpeak) {
    setIsCheckingMicrophone(false);
    const selected = selectEvaluationWords(words, languageData.words, now);
    const questions = buildEvaluationQuestions(selected, { pool: words, canSpeak, uiLang: getUiLanguage(), previous: languageData.words });
    evaluation.startSession(lang, selected, questions, {
      weekStart: availability.since,
      durationMs: getEvaluationDurationMs(questions.length)
    });
  }

  let content;
  if (session && session.lang !== lang) {
    content = (
      <section className={cardClass}>
        <p className="text-sm text-slate-300">{t('Tienes una prueba en curso en otro idioma. Cambia al idioma de esa prueba para continuar.')}</p>
      </section>
    );
  } else if (session) {
    content = (
      <RunningTest
        session={session}
        onAnswer={evaluation.answerQuestion}
        onGoTo={evaluation.goToQuestion}
        onFinish={evaluation.finishSession}
        onPlayWord={onPlayWord}
        speechLang={speechLang}
      />
    );
  } else if (lastResult && lastResult.lang === lang) {
    content = <Results result={lastResult} onClose={evaluation.dismissResult} />;
  } else if (!schedule || isEditingSchedule) {
    content = (
      <ScheduleForm
        schedule={schedule}
        onConfirm={(value) => {
          confirmSchedule(value);
          setIsEditingSchedule(false);
        }}
        onCancel={schedule ? () => setIsEditingSchedule(false) : undefined}
      />
    );
  } else if (isCheckingMicrophone && availability.status !== 'locked' && eligibleCount > 0) {
    content = (
      <MicrophoneCheck
        speechLang={speechLang}
        languageName={languageName || lang}
        onStart={start}
        onBack={() => setIsCheckingMicrophone(false)}
      />
    );
  } else {
    const scheduleText = t('{day} a las {time}', { day: t(WEEKDAYS[schedule.weekday]), time: `${String(schedule.hour).padStart(2, '0')}:${String(schedule.minute).padStart(2, '0')}` });
    const lastHistory = languageData.history?.[0];
    content = (
      <>
        {availability.status === 'locked' ? (
          <section className={`${cardClass} items-center text-center`}>
            <span className="text-3xl">🔒</span>
            <h3 className="text-sm font-black text-white">
              {t(availability.takenThisWeek ? 'Ya hiciste la prueba de esta semana' : 'Tu prueba aún no está disponible')}
            </h3>
            <p className="text-xs text-slate-400">
              <T k="Se habilita el {date} (en {wait})." vars={{ date: <strong className="text-amber-300">{formatDateTime(availability.availableAt)}</strong>, wait: formatWait(availability.availableAt - now) }} />
            </p>
          </section>
        ) : words.length === 0 ? (
          <section className={`${cardClass} items-center text-center`}>
            <p className="text-sm text-slate-300">{t('Aún no hay palabras en tu bóveda para este idioma.')}</p>
            <button type="button" onClick={onGoToVault} className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-black text-black">
              {t('Ir a la bóveda')}
            </button>
          </section>
        ) : eligibleCount === 0 ? (
          <section className={`${cardClass} items-center text-center`}>
            <span className="text-3xl">🌿</span>
            <p className="text-sm text-slate-300">
              {t('Esta semana no toca evaluar ninguna palabra: las que acertaste vuelven cuando les toca su repaso espaciado. Añade palabras nuevas o vuelve la próxima semana.')}
            </p>
          </section>
        ) : (
          <section className={cardClass}>
            <h3 className="text-sm font-black text-white">✅ {t('Tu prueba está disponible')}</h3>
            <ul className="flex flex-col gap-1 text-xs text-slate-400">
              <li>⏱ {t('Hasta {count} minutos', { count: estimatedMinutes })} · {t(eligibleCount === 1 ? '{count} palabra' : '{count} palabras', { count: eligibleCount })}</li>
              <li>{t('Sin opciones de adivinar: primero escribes o dices cada palabra a partir de su significado, su traducción o una frase; después, en qué frase está bien usada.')}</li>
              {restingCount > 0 && <li>🌿 {t(restingCount === 1 ? '{count} palabra en verde espera su próximo repaso.' : '{count} palabras en verde esperan su próximo repaso.', { count: restingCount })}</li>}
            </ul>
            <button type="button" onClick={() => setIsCheckingMicrophone(true)} className={primaryButton}>{t('Comenzar prueba')}</button>
          </section>
        )}

        <section className={cardClass}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-slate-400">{t('Horario:')} <strong className="text-white">{scheduleText}</strong></p>
            <button type="button" onClick={() => setIsEditingSchedule(true)} className="text-xs font-bold text-amber-400 hover:text-amber-300">
              {t('Cambiar')}
            </button>
          </div>
          {lastHistory && (
            <p className="text-xs text-slate-500">
              {t('Última prueba:')} {formatDateTime(Date.parse(lastHistory.takenAt))} · {t('{correct}/{total} aciertos', { correct: lastHistory.correct, total: lastHistory.total })}
            </p>
          )}
          <StatusLegend />
        </section>
      </>
    );
  }

  return (
    <div className="app-view w-full h-full p-4 overflow-y-auto flex flex-col gap-4 bg-slate-950">
      <header className="bg-slate-900 border border-slate-800 rounded-2xl p-4 text-center">
        <h2 className="text-lg font-black text-white">📝 {t('Evaluación semanal')}</h2>
        <p className="text-xs text-slate-400 mt-1">
          {t('Pon a prueba las palabras de tu bóveda')}{languageName ? ` · ${languageName}` : ''}
        </p>
      </header>
      {content}
    </div>
  );
}
