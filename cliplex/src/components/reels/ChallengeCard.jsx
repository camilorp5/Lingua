import { useEffect, useRef } from 'react';
import { OPTION_LETTERS } from '../../utils/weeklyEvaluation.js';
import { isChallengeAnswerCorrect } from '../../utils/feedMix.js';
import { t, tk } from '../../i18n/index.js';

const TITLES = {
  cloze: { icon: '🧩', title: tk('Completa lo que escuchaste'), hint: tk('¿Qué palabra falta en la frase del video?') },
  meaning: { icon: '💡', title: tk('¿Qué significa?'), hint: tk('Elige el significado correcto.') },
  listening: { icon: '🎧', title: tk('¿Qué palabra oíste?'), hint: tk('Escucha y elige la palabra.') }
};

/**
 * Reto de aprendizaje activo entre los videos del feed: recuperar la palabra (no solo verla)
 * es lo que la fija en la memoria. Se responde con un toque; se puede saltar deslizando.
 */
export default function ChallengeCard({ challenge, isActive, answer, onAnswer, onPlayWord, onContinue }) {
  const meta = TITLES[challenge.type] || TITLES.cloze;
  const answered = answer !== undefined;
  const correct = answered && isChallengeAnswerCorrect(challenge, answer);
  const playedRef = useRef(false);

  // Escucha: la palabra suena sola al llegar al reto (una vez).
  useEffect(() => {
    if (!isActive || challenge.type !== 'listening' || playedRef.current) return;
    playedRef.current = true;
    onPlayWord?.(challenge.word, challenge.lang);
  }, [challenge, isActive, onPlayWord]);

  return (
    <div className="flex h-full w-full items-center justify-center bg-gradient-to-b from-slate-950 via-indigo-950/40 to-slate-950 p-5">
      <section className="flex w-full max-w-md flex-col gap-4 rounded-3xl border border-indigo-500/30 bg-slate-900/90 p-5 shadow-2xl">
        <header className="flex items-center gap-3">
          <span className="text-3xl">{meta.icon}</span>
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-indigo-300">{t('Reto rápido')}</p>
            <h2 className="text-lg font-black text-white">{t(meta.title)}</h2>
          </div>
        </header>

        {challenge.type === 'cloze' && (
          <p className="rounded-2xl border border-slate-800 bg-slate-950 p-4 text-center text-base font-semibold leading-relaxed text-white">
            “{answered ? challenge.sentence.replace('_____', challenge.answer) : challenge.sentence}”
          </p>
        )}
        {challenge.type === 'meaning' && (
          <p className="text-center text-3xl font-black text-amber-300">{challenge.word}</p>
        )}
        {challenge.type === 'listening' && (
          <button
            type="button"
            onClick={() => onPlayWord?.(challenge.word, challenge.lang)}
            className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-amber-400 text-3xl text-black shadow-lg active:scale-95"
            aria-label={t('Escuchar la palabra otra vez')}
          >
            🔊
          </button>
        )}
        <p className="text-center text-xs text-slate-400">{t(meta.hint)}</p>

        <div className="flex flex-col gap-2">
          {challenge.options.map((option, index) => {
            const isRight = isChallengeAnswerCorrect(challenge, index);
            const isChosen = answer === index;
            let style = 'border-slate-700 bg-slate-950 text-slate-100 hover:border-indigo-400';
            if (answered && isRight) style = 'border-emerald-500 bg-emerald-500/15 text-emerald-200';
            else if (answered && isChosen) style = 'border-rose-500 bg-rose-500/15 text-rose-200';
            else if (answered) style = 'border-slate-800 bg-slate-950 text-slate-500';
            return (
              <button
                key={`${index}-${option}`}
                type="button"
                disabled={answered}
                onClick={() => onAnswer(index)}
                className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left text-sm font-semibold transition-colors ${style}`}
              >
                <span className="shrink-0 font-black text-indigo-300">{OPTION_LETTERS[index]}</span>
                <span>{option}</span>
              </button>
            );
          })}
        </div>

        {answered && (
          <div className={`rounded-xl p-3 text-center text-sm font-bold ${correct ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'}`}>
            {correct
              ? `✅ ${t('¡Bien! Recordarlo así es lo que lo fija.')}`
              : `❌ ${t('Era «{answer}». Verás «{word}» otra vez muy pronto.', { answer: challenge.answer, word: challenge.word })}`}
          </div>
        )}
        <button
          type="button"
          onClick={onContinue}
          className="rounded-xl border border-slate-700 py-2.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
        >
          {answered ? t('Seguir viendo ↓') : t('Saltar reto ↓')}
        </button>
      </section>
    </div>
  );
}
