import { useEffect, useMemo, useState } from 'react';
import GameShell, { GameOver, gameButton, gameSecondaryButton } from './GameShell.jsx';
import { fetchStories } from '../../../services/apiClient.js';
import { shuffle } from '../../../utils/games/gameWords.js';
import { gradeStory, parseStory, storyPlainText } from '../../../utils/games/story.js';
import { t, tk } from '../../../i18n/index.js';

const GRADE_STYLES = {
  exact: 'border-emerald-400 bg-emerald-500/15 text-emerald-200',
  accents: 'border-amber-400 bg-amber-500/15 text-amber-200',
  wrong: 'border-rose-400 bg-rose-500/15 text-rose-200'
};

// Palabras guardadas en estos días cuentan como "nuevas": el servidor intenta que salgan ya.
const NEW_WORD_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

function keyOf(word) {
  return String(word || '').normalize('NFC').trim().toLocaleLowerCase();
}

/**
 * Completa la historia: historias cortas en el idioma que se aprende, escritas con 2–4 palabras
 * de la bóveda. Esas palabras quedan en blanco y hay que escribirlas: recordarlas en contexto.
 * Las historias vienen del servidor (guardadas en Qdrant y compartidas); si no hay bastantes
 * con estas palabras, el servidor crea alguna nueva.
 */
export default function StoryGame({ entries, statuses = {}, lang, recentKeys, recentStoryIds, onShown, onResult, onBack, onNewGame, onPlaySentence }) {
  const [state, setState] = useState({ status: 'loading', stories: [], pendingWords: [], error: '' });
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState({});
  const [grades, setGrades] = useState(null);
  const [showBank, setShowBank] = useState(false);
  const [score, setScore] = useState({ correct: 0, total: 0 });

  const words = useMemo(() => entries.map((entry) => entry.word), [entries]);
  const keyByWord = useMemo(() => new Map(entries.map((entry) => [keyOf(entry.word), entry.key])), [entries]);
  // Las que más cuestan (rojas y amarillas) tienen preferencia si hay que escribir historias nuevas.
  const [priorityWords] = useState(() => entries
    .filter((entry) => statuses[entry.key] === 'red' || statuses[entry.key] === 'yellow')
    .map((entry) => entry.word));
  // Las guardadas hace poco: si aún no tienen historia, el servidor escribe una para esta partida.
  const [newWords] = useState(() => {
    const since = Date.now() - NEW_WORD_DAYS * DAY_MS;
    return entries.filter((entry) => Date.parse(entry.savedAt) >= since).map((entry) => entry.word);
  });

  // Las que han salido en las últimas partidas: el servidor prefiere historias con otras.
  const [recentWords] = useState(() => entries.filter((entry) => recentKeys?.includes(entry.key)).map((entry) => entry.word));

  useEffect(() => {
    const controller = new AbortController();
    fetchStories({ lang, words, priorityWords, newWords, recentWords, recentStoryIds, signal: controller.signal })
      // El servidor ya las ordena para cubrir el máximo de palabras (primero las nuevas).
      .then(({ stories, pendingWords }) => setState({ status: 'ready', stories, pendingWords, error: '' }))
      .catch((error) => {
        if (error.name === 'AbortError') return;
        setState({
          status: 'error',
          stories: [],
          pendingWords: [],
          error: error.status === 429
            ? tk('Has creado muchas historias en poco tiempo. Prueba de nuevo en un rato.')
            : tk('No se pudieron cargar las historias. Revisa tu conexión e inténtalo otra vez.')
        });
      });
    return () => controller.abort();
  }, [lang, newWords, priorityWords, recentStoryIds, recentWords, words]);

  useEffect(() => {
    if (!state.stories.length) return;
    const keys = state.stories.flatMap((item) => item.words.map((word) => keyByWord.get(keyOf(word)))).filter(Boolean);
    onShown?.(keys, state.stories.map((item) => item.id).filter(Boolean));
  }, [keyByWord, onShown, state.stories]);

  const story = state.stories[index];
  const segments = useMemo(() => (story ? parseStory(story.text, words) : []), [story, words]);
  const blanks = segments.filter((segment) => segment.type === 'blank');
  const bank = useMemo(() => shuffle([...new Map(
    segments.filter((segment) => segment.type === 'blank').map((segment) => [keyOf(segment.word), segment.word.toLocaleLowerCase()])
  ).values()]), [segments]);
  const finished = state.status === 'ready' && index >= state.stories.length;

  function check() {
    const result = gradeStory(segments, answers);
    setGrades(result);
    let correct = 0;
    blanks.forEach((segment) => {
      const ok = result[segment.id] !== 'wrong';
      if (ok) correct += 1;
      onResult?.(keyByWord.get(keyOf(segment.word)) || keyOf(segment.word), ok);
    });
    setScore((value) => ({ correct: value.correct + correct, total: value.total + blanks.length }));
  }

  function next() {
    setIndex((value) => value + 1);
    setAnswers({});
    setGrades(null);
    setShowBank(false);
  }

  const subtitle = state.status === 'loading'
    ? t('Buscando historias…')
    : finished ? t('Partida terminada') : story ? t('Historia {n} de {total}', { n: index + 1, total: state.stories.length }) : '';

  return (
    <GameShell icon="📖" title={t('Completa la historia')} subtitle={subtitle} onBack={onBack} onRestart={onNewGame}>
      {state.status === 'loading' && (
        <section className="flex flex-col items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center">
          <span className="text-3xl animate-pulse">📖</span>
          <p className="text-sm text-slate-300">{t('Buscando historias con tus palabras…')}</p>
          <p className="text-[11px] text-slate-500">{t('Si no hay suficientes, se escriben nuevas (puede tardar unos segundos).')}</p>
        </section>
      )}

      {state.status === 'error' && (
        <section className="flex flex-col items-center gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-center">
          <p className="text-sm text-rose-200">{t(state.error)}</p>
          <button type="button" onClick={onNewGame} className={gameButton}>{t('Reintentar')}</button>
        </section>
      )}

      {state.status === 'ready' && !state.stories.length && (
        <section className="flex flex-col items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-5 text-center">
          <p className="text-sm text-slate-300">{t('Todavía no hay historias con tus palabras. Prueba de nuevo en un rato.')}</p>
          <button type="button" onClick={onNewGame} className={gameButton}>{t('Reintentar')}</button>
        </section>
      )}

      {/* Palabras que aún no tienen historia: el servidor las está escribiendo. */}
      {state.status === 'ready' && state.pendingWords.length > 0 && (index === 0 || finished) && (
        <p className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-center text-xs text-sky-100">
          {t('✍️ Escribiendo historias con {words}: saldrán en tu próxima partida.', { words: state.pendingWords.join(', ') })}
        </p>
      )}

      {finished && state.stories.length > 0 && (
        <GameOver
          title={t('{score} de {total} huecos correctos', { score: score.correct, total: score.total })}
          detail={t('Las palabras con tilde mal puesta cuentan como bien, pero fíjate en la corrección.')}
          onRestart={onNewGame}
          onBack={onBack}
        />
      )}

      {story && !finished && (
        <section className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4">
          {story.title && <h3 className="text-base font-black text-white">{story.title}</h3>}
          <p className="text-xs text-slate-400">{t('Escribe en cada hueco la palabra de tu bóveda que falta.')}</p>

          <div className="whitespace-pre-wrap text-[15px] leading-9 text-slate-100">
            {segments.map((segment, position) => {
              if (segment.type === 'text') return <span key={position}>{segment.value}</span>;
              if (segment.type === 'word') return <strong key={position} className="font-semibold text-indigo-200">{segment.value}</strong>;
              const grade = grades?.[segment.id];
              const width = `${Math.max(4, [...segment.word].length) + 2}ch`;
              return (
                <span key={position} className="inline-flex flex-col align-baseline">
                  <input
                    type="text"
                    value={answers[segment.id] || ''}
                    disabled={Boolean(grades)}
                    onChange={(event) => setAnswers((current) => ({ ...current, [segment.id]: event.target.value }))}
                    autoCapitalize="none"
                    autoCorrect="off"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={t('Hueco {n}', { n: segment.id })}
                    style={{ width }}
                    className={`mx-0.5 rounded-md border-b-2 px-1.5 py-0.5 text-center text-[15px] font-bold leading-6 outline-none ${
                      grade ? GRADE_STYLES[grade] : 'border-amber-400 bg-slate-950 text-amber-200 focus:bg-slate-800'
                    }`}
                  />
                  {grade && grade !== 'exact' && (
                    <span className={`-mt-1 text-center text-[11px] font-bold leading-4 ${grade === 'wrong' ? 'text-rose-300' : 'text-amber-300'}`}>
                      {segment.word}
                    </span>
                  )}
                </span>
              );
            })}
          </div>

          {!grades && (
            showBank ? (
              <div className="flex flex-wrap gap-1.5 rounded-xl border border-dashed border-slate-700 bg-slate-950 p-2">
                {bank.map((word) => (
                  <span key={word} className="rounded-lg bg-slate-800 px-2.5 py-1 text-sm font-semibold text-slate-200">{word}</span>
                ))}
              </div>
            ) : (
              <button type="button" onClick={() => setShowBank(true)} className={`${gameSecondaryButton} self-start`}>
                💡 {t('Ver las palabras')}
              </button>
            )
          )}

          {grades ? (
            <>
              <p className="text-sm font-bold text-slate-200">
                {t('{score} de {total} correctas', { score: blanks.filter((segment) => grades[segment.id] !== 'wrong').length, total: blanks.length })}
              </p>
              <div className="flex gap-2">
                {onPlaySentence && (
                  <button type="button" onClick={() => onPlaySentence(storyPlainText(story.text))} className={gameSecondaryButton}>
                    🔊 {t('Escuchar')}
                  </button>
                )}
                <button type="button" onClick={next} className={`${gameButton} flex-1`}>
                  {index + 1 < state.stories.length ? t('Siguiente historia →') : t('Ver resultado')}
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={check}
              disabled={blanks.some((segment) => !answers[segment.id]?.trim())}
              className={gameButton}
            >
              {t('Comprobar')}
            </button>
          )}
        </section>
      )}
    </GameShell>
  );
}
