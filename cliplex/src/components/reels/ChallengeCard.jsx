import { useEffect, useRef } from 'react';
import { OPTION_LETTERS } from '../../utils/weeklyEvaluation.js';
import { isChallengeAnswerCorrect } from '../../utils/feedMix.js';
import { useLineTranslations } from '../../hooks/useSubtitleTranslation.js';
import { LANGUAGES } from '../../config/languages.js';
import SentenceBuilder from './challenges/SentenceBuilder.jsx';
import PairsChallenge from './challenges/PairsChallenge.jsx';
import { t, tk } from '../../i18n/index.js';

const TITLES = {
  cloze: { icon: '🧩', title: tk('Completa lo que escuchaste'), hint: tk('¿Qué palabra falta en la frase del video?') },
  meaning: { icon: '💡', title: tk('¿Qué significa?'), hint: tk('Elige el significado correcto.') },
  listening: { icon: '🎧', title: tk('¿Qué palabra oíste?'), hint: tk('Escucha y elige la palabra.') },
  translate: { icon: '🌍', title: tk('Traduce la frase'), hint: tk('Arma en {language} la frase que acabas de oír en el video.') },
  dictation: { icon: '📝', title: tk('Escucha y escribe'), hint: tk('Escucha la frase del video y escríbela en {language}.') },
  pairs: {
    icon: '🔗',
    title: tk('Une las parejas'),
    hint: tk('Toca una palabra y luego su significado.'),
    audioHint: tk('Toca 🔊 para escuchar cada palabra y únela con su significado.')
  }
};

function languageName(code) {
  return LANGUAGES.find((language) => language.code === code)?.name || code;
}

/** Botones para escuchar la frase (normal y despacio). */
function SentenceAudio({ challenge, onPlaySentence, large = false }) {
  return (
    <div className="flex items-center justify-center gap-3">
      <button
        type="button"
        onClick={() => onPlaySentence?.(challenge.sentence, challenge.lang, 0.9)}
        className={`flex items-center justify-center rounded-full bg-amber-400 text-black shadow-lg active:scale-95 ${large ? 'h-16 w-16 text-2xl' : 'h-11 w-11 text-lg'}`}
        aria-label={t('Escuchar la frase')}
      >
        🔊
      </button>
      <button
        type="button"
        onClick={() => onPlaySentence?.(challenge.sentence, challenge.lang, 0.6)}
        className={`flex items-center justify-center rounded-full border border-amber-400/60 text-amber-200 active:scale-95 ${large ? 'h-12 w-12 text-xl' : 'h-10 w-10 text-base'}`}
        aria-label={t('Escuchar la frase despacio')}
      >
        🐢
      </button>
    </div>
  );
}

/** Traducción: la frase del video traducida al idioma de la app (con caché compartida). */
function TranslatePrompt({ challenge, onPlaySentence, answered }) {
  const lines = challenge.lines.map((text) => ({ text }));
  const { translations, status } = useLineTranslations({ active: true, lines, from: challenge.from, to: challenge.to });
  const translation = translations?.[challenge.lineIndex];
  if (status === 'loading') {
    return <p className="animate-pulse text-center text-sm text-slate-400">{t('Traduciendo la frase…')}</p>;
  }
  if (!translation) {
    // Sin traducción (cuota de IA, sin conexión): el reto pasa a ser de escuchar la frase.
    return (
      <div className="flex flex-col gap-2">
        <p className="text-center text-[11px] text-amber-200/80">{t('No se pudo traducir la frase: escúchala y ármala.')}</p>
        <SentenceAudio challenge={challenge} onPlaySentence={onPlaySentence} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <p className="rounded-2xl border border-slate-800 bg-slate-950 p-4 text-center text-base font-semibold leading-relaxed text-white">
        “{translation}”
      </p>
      {answered && <SentenceAudio challenge={challenge} onPlaySentence={onPlaySentence} />}
    </div>
  );
}

/** Opciones de selección múltiple (completar, significado, escuchar). */
function ChoiceOptions({ challenge, result, onAnswer }) {
  const answered = Boolean(result);
  return (
    <div className="flex flex-col gap-2">
      {challenge.options.map((option, index) => {
        const isRight = isChallengeAnswerCorrect(challenge, index);
        const isChosen = result?.optionIndex === index;
        let style = 'border-slate-700 bg-slate-950 text-slate-100 hover:border-indigo-400';
        if (answered && isRight) style = 'border-emerald-500 bg-emerald-500/15 text-emerald-200';
        else if (answered && isChosen) style = 'border-rose-500 bg-rose-500/15 text-rose-200';
        else if (answered) style = 'border-slate-800 bg-slate-950 text-slate-500';
        return (
          <button
            key={`${index}-${option}`}
            type="button"
            disabled={answered}
            onClick={() => onAnswer({ correct: isChallengeAnswerCorrect(challenge, index), optionIndex: index })}
            className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left text-sm font-semibold transition-colors ${style}`}
          >
            <span className="shrink-0 font-black text-indigo-300">{OPTION_LETTERS[index]}</span>
            <span>{option}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Mensaje tras responder. */
function Feedback({ challenge, result }) {
  const again = t('Verás «{word}» otra vez muy pronto.', { word: challenge.word });
  const tone = result.correct ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300';
  if (challenge.type === 'translate' || challenge.type === 'dictation') {
    const messages = {
      exact: `✅ ${t('¡Perfecto!')}`,
      accents: `✅ ${t('¡Bien! Fíjate en las tildes:')}`,
      typo: `✅ ${t('¡Casi perfecto! Así se escribe:')}`,
      wrong: `❌ ${t('La frase era:')}`
    };
    return (
      <div className={`flex flex-col gap-1 rounded-xl p-3 text-center text-sm font-bold ${tone}`}>
        <span>{messages[result.grade] || messages.wrong}</span>
        {result.grade !== 'exact' && <span className="text-base text-white">“{challenge.sentence}”</span>}
        {!result.correct && <span className="text-xs font-semibold">{again}</span>}
      </div>
    );
  }
  let text;
  if (challenge.type === 'pairs') {
    text = result.correct
      ? `✅ ${t('¡Todas las parejas! Errores: {count}.', { count: result.mistakes })}`
      : `❌ ${t('Errores: {count}. Repasa estas palabras.', { count: result.mistakes })} ${again}`;
  } else {
    text = result.correct
      ? `✅ ${t('¡Bien! Recordarlo así es lo que lo fija.')}`
      : `❌ ${t('Era «{answer}». Verás «{word}» otra vez muy pronto.', { answer: challenge.answer, word: challenge.word })}`;
  }
  return <div className={`rounded-xl p-3 text-center text-sm font-bold ${tone}`}>{text}</div>;
}

/**
 * Reto de aprendizaje activo entre los videos del feed: recuperar la palabra (no solo verla)
 * es lo que la fija en la memoria. Tipos: selección múltiple (cloze, meaning, listening),
 * traducción y dictado (bloques o escritura) y parejas. Se puede saltar deslizando.
 * `answer`: resultado ya dado ({ correct, ... }); onAnswer(resultado) al responder.
 */
export default function ChallengeCard({ challenge, isActive, answer, onAnswer, onPlayWord, onPlaySentence, onContinue }) {
  const meta = TITLES[challenge.type] || TITLES.cloze;
  const answered = Boolean(answer);
  const playedRef = useRef(false);
  const language = languageName(challenge.lang);

  // Escuchar: la palabra (o la frase del dictado) suena sola al llegar al reto, una vez.
  useEffect(() => {
    if (!isActive || answered || playedRef.current) return;
    if (challenge.type === 'listening') {
      playedRef.current = true;
      onPlayWord?.(challenge.word, challenge.lang);
    } else if (challenge.type === 'dictation') {
      playedRef.current = true;
      onPlaySentence?.(challenge.sentence, challenge.lang, 0.9);
    }
  }, [answered, challenge, isActive, onPlaySentence, onPlayWord]);

  const hint = challenge.type === 'pairs' && challenge.variant === 'audio' ? meta.audioHint : meta.hint;

  return (
    <div className="h-full w-full overflow-y-auto bg-gradient-to-b from-slate-950 via-indigo-950/40 to-slate-950">
      <div className="flex min-h-full items-center justify-center p-5">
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
          {challenge.type === 'translate' && <TranslatePrompt challenge={challenge} onPlaySentence={onPlaySentence} answered={answered} />}
          {challenge.type === 'dictation' && <SentenceAudio challenge={challenge} onPlaySentence={onPlaySentence} large />}

          <p className="text-center text-xs text-slate-400">{t(hint, { language })}</p>

          {['cloze', 'meaning', 'listening'].includes(challenge.type) && (
            <ChoiceOptions challenge={challenge} result={answer} onAnswer={onAnswer} />
          )}
          {(challenge.type === 'translate' || challenge.type === 'dictation') && (
            <SentenceBuilder
              sentence={challenge.sentence}
              blocks={challenge.blocks}
              initialMode={challenge.mode}
              lang={challenge.lang}
              result={answer}
              onSubmit={onAnswer}
            />
          )}
          {challenge.type === 'pairs' && (
            <PairsChallenge challenge={challenge} result={answer} onSubmit={onAnswer} onPlayWord={onPlayWord} />
          )}

          {answered && <Feedback challenge={challenge} result={answer} />}
          <button
            type="button"
            onClick={onContinue}
            className="rounded-xl border border-slate-700 py-2.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
          >
            {answered ? t('Seguir viendo ↓') : t('Saltar reto ↓')}
          </button>
        </section>
      </div>
    </div>
  );
}
