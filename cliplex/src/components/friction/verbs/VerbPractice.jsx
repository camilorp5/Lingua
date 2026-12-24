import { useEffect, useState } from 'react';
import GameShell, { GameOver, gameButton } from '../games/GameShell.jsx';
import { TENSE_USES } from './tenseUses.js';
import { fetchConjugation } from '../../../services/apiClient.js';
import { createQuestion, gradeVerbAnswer, joinPronoun } from '../../../utils/verbs/verbPractice.js';
import { VERB_LANGUAGES } from '../../../../shared/verbTenses.js';
import { t } from '../../../i18n/index.js';

async function buildQuestions(plan, lang) {
  const verbs = [...new Set(plan.map(({ verb }) => verb))];
  const loaded = await Promise.allSettled(verbs.map((verb) => fetchConjugation({ verb, lang })));
  const tables = Object.fromEntries(verbs.map((verb, index) => [verb, loaded[index].value]));
  const asked = {};
  // Los verbos cuya tabla no llegó se saltan: el resto de la práctica sigue.
  return {
    tables,
    questions: plan.map((item) => {
      const key = `${item.verb}|${item.tenseId}`;
      const question = createQuestion(item, tables[item.verb], { avoidPersons: asked[key] });
      if (question) asked[key] = [...(asked[key] || []), question.person];
      return question;
    }).filter(Boolean)
  };
}

const GRADE_STYLES = { exact: 'text-emerald-300', accents: 'text-amber-300', wrong: 'text-rose-300' };

/** Sesión de conjugación: elegir lo nuevo, escribir lo demás; lo fallado vuelve al final. */
export default function VerbPractice({ plan, lang, onAnswer, onPlaySentence, onNewSession, onBack }) {
  const [data, setData] = useState(null); // { tables, questions }
  const [attempt, setAttempt] = useState(0);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState('');
  const [grade, setGrade] = useState(null);
  const [score, setScore] = useState(0);
  const config = VERB_LANGUAGES[lang];

  useEffect(() => {
    let active = true;
    buildQuestions(plan, lang).then((result) => { if (active) setData(result); });
    return () => { active = false; };
  }, [attempt, lang, plan]);

  const questions = data?.questions || [];
  const total = questions.filter(({ retry }) => !retry).length;
  const question = questions[index];
  const shell = (children, subtitle) => (
    <GameShell icon="🔁" title={t('Verbos')} subtitle={subtitle} onBack={onBack}>{children}</GameShell>
  );

  if (!data) return shell(<p role="status" className="p-6 text-center text-sm text-slate-300">✨ {t('La IA está construyendo los tiempos verbales…')}</p>);
  if (!questions.length) {
    return shell(
      <div role="alert" className="flex flex-col items-center gap-3 p-6 text-center text-sm text-slate-300">
        {t('No se pudo construir la conjugación.')}
        <button type="button" onClick={() => { setData(null); setAttempt((value) => value + 1); }} className={gameButton}>{t('Reintentar')}</button>
      </div>
    );
  }
  if (!question) {
    return shell(
      <GameOver
        title={t('{score} de {total} formas a la primera', { score, total })}
        detail={score < total ? t('Las que fallaste volverán pronto; las demás, dentro de unos días.') : t('Volverán dentro de unos días, justo antes de que las olvides.')}
        onRestart={onNewSession}
        onBack={onBack}
      />,
      t('Partida terminada')
    );
  }

  const tense = config.tenses.find(({ id }) => id === question.tenseId);
  const person = config.persons[question.person];
  const table = data.tables[question.verb].tenses.find(({ id }) => id === question.tenseId);
  const spoken = question.fullSentence || joinPronoun(question.answer, person, lang);

  function check(value) {
    if (grade || !value.trim()) return;
    const correct = value === question.answer ? 'exact' : 'wrong';
    const result = question.type === 'choice' ? correct : gradeVerbAnswer(value, question, lang);
    setAnswer(value);
    setGrade(result);
    if (result === 'exact' && !question.retry) setScore((current) => current + 1);
    // Lo fallado vuelve una vez al final, ahora escrito.
    if (result === 'wrong' && !question.retry) {
      setData((current) => ({ ...current, questions: [...current.questions, { ...question, type: 'write', retry: true }] }));
    }
    onAnswer(question, result);
    onPlaySentence(spoken);
  }

  function next() {
    setIndex((value) => value + 1);
    setAnswer('');
    setGrade(null);
  }

  return shell(
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (grade) next();
        else check(answer);
      }}
      className="flex flex-col gap-4 rounded-2xl border border-slate-800 bg-slate-900 p-4"
    >
      <div>
        <p className="text-2xl font-black text-white">{question.verb}</p>
        <p className="mt-1 text-sm font-bold text-amber-300">{tense.name}</p>
        <p className="text-[11px] text-slate-400">{t(TENSE_USES[tense.use])}</p>
      </div>
      <p className="rounded-xl bg-slate-950 p-3 text-center text-base text-white">
        <span className="block text-xs text-indigo-300">{person}</span>
        {question.sentence || '____'}
      </p>

      {question.type === 'choice' ? (
        <div className="grid grid-cols-1 gap-2">
          {question.options.map((option) => (
            <button
              key={option}
              type="button"
              disabled={Boolean(grade)}
              onClick={() => check(option)}
              className={`rounded-xl border px-3 py-2.5 text-sm font-bold text-white ${
                grade && option === question.answer ? 'border-emerald-400 bg-emerald-500/15' : grade && option === answer ? 'border-rose-400 bg-rose-500/15' : 'border-slate-700 bg-slate-950'
              }`}
            >
              {option}
            </button>
          ))}
        </div>
      ) : (
        <input
          key={index}
          autoFocus
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
          readOnly={Boolean(grade)}
          aria-label={t('Escribe el verbo conjugado')}
          placeholder={t('Escribe el verbo conjugado')}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-3 text-center text-lg font-bold text-white"
        />
      )}

      {grade ? (
        <>
          <p role="status" className={`text-center text-sm font-bold ${GRADE_STYLES[grade]}`}>
            {grade === 'exact' && `✅ ${t('¡Perfecto!')}`}
            {grade === 'accents' && `🟡 ${t('Casi: ojo con las tildes →')} “${question.answer}”`}
            {grade === 'wrong' && `❌ ${t('Es')} “${question.answer}”`}
          </p>
          {/* Ver la fila completa tras responder fija el patrón, no solo la forma suelta. */}
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-xl bg-slate-950 p-3 text-xs">
            {table.forms.map((form, position) => form && (
              <li key={config.persons[position]} className={position === question.person ? 'font-bold text-amber-300' : 'text-slate-300'}>
                <span className="text-slate-500">{config.persons[position]}</span> {form}
              </li>
            ))}
          </ul>
          <button type="submit" autoFocus={question.type === 'choice'} className={gameButton}>{index + 1 < questions.length ? t('Siguiente →') : t('Ver resultado')}</button>
        </>
      ) : question.type === 'write' && (
        <button type="submit" disabled={!answer.trim()} className={gameButton}>{t('Comprobar')}</button>
      )}
    </form>,
    question.retry ? t('Repaso de los fallos') : t('Pregunta {n} de {total}', { n: index + 1, total })
  );
}
