import { useMemo, useState } from 'react';
import GameShell, { GameOver, gameButton } from './GameShell.jsx';
import { createRandom, getClue } from '../../../utils/games/gameWords.js';
import { ALPHABETS, HANGMAN_MAX_MISSES, getHangmanKeyboard, getHangmanState } from '../../../utils/games/miniGames.js';
import { t } from '../../../i18n/index.js';

const ROUNDS = 5;

/** Ahorcado: adivinar la palabra letra a letra con su significado como pista. */
export default function HangmanGame({ entries, lang, onResult, onBack, onPlayWord }) {
  const [seed, setSeed] = useState(() => Date.now());
  const words = useMemo(() => entries.slice(0, ROUNDS), [entries]);
  const [round, setRound] = useState(0);
  const [guessed, setGuessed] = useState([]);
  const [score, setScore] = useState(0);
  const entry = words[round];
  const state = entry ? getHangmanState(entry.word, guessed) : null;
  const keyboard = useMemo(
    () => (entry ? getHangmanKeyboard(entry.word, ALPHABETS[lang] || ALPHABETS.en, createRandom(seed + round)) : []),
    [entry, lang, round, seed]
  );
  const finished = round >= words.length;

  function restart() {
    setSeed((value) => value + 7919);
    setRound(0);
    setGuessed([]);
    setScore(0);
  }

  function guess(letter) {
    if (!state || state.won || state.lost || guessed.includes(letter)) return;
    const next = [...guessed, letter];
    setGuessed(next);
    const result = getHangmanState(entry.word, next);
    if (result.won || result.lost) {
      if (result.won) setScore((value) => value + 1);
      onResult?.(entry.key, result.won);
      onPlayWord?.(entry.word);
    }
  }

  function nextRound() {
    setRound((value) => value + 1);
    setGuessed([]);
  }

  return (
    <GameShell icon="🪢" title={t('Ahorcado')} subtitle={finished ? t('Partida terminada') : t('Palabra {n} de {total}', { n: round + 1, total: words.length })} onBack={onBack} onRestart={restart}>
      {finished ? (
        <GameOver title={t('{score} de {total} adivinadas', { score, total: words.length })} onRestart={restart} onBack={onBack} />
      ) : (
        <>
          <section className="flex flex-col items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4 text-center">
            {getClue(entry) && <p className="text-sm text-slate-300">{getClue(entry)}</p>}
            <p className="text-lg tracking-widest" aria-label={t('Vidas: {lives}', { lives: HANGMAN_MAX_MISSES - state.misses })}>
              {Array.from({ length: HANGMAN_MAX_MISSES }, (_, index) => (index < HANGMAN_MAX_MISSES - state.misses ? '❤️' : '🖤')).join('')}
            </p>
            <p className="flex flex-wrap justify-center gap-1.5 text-2xl font-black text-amber-300">
              {(state.lost ? [...entry.word.toLocaleUpperCase()] : state.masked).map((letter, index) => (
                <span key={index} className="min-w-[1.25rem] border-b-2 border-slate-600 text-center">{letter === '_' ? ' ' : letter}</span>
              ))}
            </p>
            {(state.won || state.lost) && (
              <>
                <p className={`text-sm font-bold ${state.won ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {state.won ? `✅ ${t('¡La tienes!')}` : `❌ ${t('Era')} “${entry.word}”.`}
                </p>
                <button type="button" onClick={nextRound} className={gameButton}>
                  {round + 1 < words.length ? t('Siguiente palabra →') : t('Ver resultado')}
                </button>
              </>
            )}
          </section>
          {!state.won && !state.lost && (
            <div className="grid grid-cols-7 gap-1.5">
              {keyboard.map((letter) => {
                const used = guessed.includes(letter);
                const hit = used && state.masked.includes(letter);
                return (
                  <button
                    key={letter}
                    type="button"
                    disabled={used}
                    onClick={() => guess(letter)}
                    className={`rounded-lg py-2.5 text-sm font-black ${
                      hit ? 'bg-emerald-500/30 text-emerald-200' : used ? 'bg-slate-900 text-slate-600' : 'bg-slate-800 text-white hover:bg-slate-700'
                    }`}
                  >
                    {letter}
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
    </GameShell>
  );
}
