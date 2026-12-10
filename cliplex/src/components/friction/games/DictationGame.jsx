import { useEffect, useRef, useState } from 'react';
import GameShell, { GameOver, gameButton } from './GameShell.jsx';
import { gradeDictation } from '../../../utils/games/miniGames.js';

const ROUNDS = 8;

/** Dictado: escuchar la palabra y escribirla bien (la ortografía también se aprende). */
export default function DictationGame({ entries, onResult, onBack, onPlayWord }) {
  const words = entries.slice(0, ROUNDS);
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState('');
  const [grade, setGrade] = useState(null);
  const [score, setScore] = useState(0);
  const inputRef = useRef(null);
  const playRef = useRef(onPlayWord);
  useEffect(() => {
    playRef.current = onPlayWord;
  }, [onPlayWord]);
  const entry = words[round];
  const word = entry?.word;
  const finished = round >= words.length;

  // La palabra suena sola al empezar cada ronda (una vez).
  useEffect(() => {
    if (!word) return;
    playRef.current?.(word);
    inputRef.current?.focus();
  }, [round, word]);

  function restart() {
    setRound(0);
    setAnswer('');
    setGrade(null);
    setScore(0);
  }

  function check(event) {
    event.preventDefault();
    if (grade || !answer.trim()) return;
    const result = gradeDictation(answer, entry.word);
    setGrade(result);
    if (result !== 'wrong') setScore((value) => value + 1);
    onResult?.(entry.key, result !== 'wrong');
  }

  function next() {
    setRound((value) => value + 1);
    setAnswer('');
    setGrade(null);
  }

  return (
    <GameShell icon="🎧" title="Dictado" subtitle={finished ? 'Partida terminada' : `Palabra ${round + 1} de ${words.length}`} onBack={onBack} onRestart={restart}>
      {finished ? (
        <GameOver title={`${score} de ${words.length} bien escritas`} onRestart={restart} onBack={onBack} />
      ) : (
        <form onSubmit={check} className="flex flex-col items-center gap-4 rounded-2xl border border-slate-800 bg-slate-900 p-5">
          <button
            type="button"
            onClick={() => onPlayWord?.(entry.word)}
            aria-label="Escuchar otra vez"
            className="flex h-20 w-20 items-center justify-center rounded-full bg-amber-400 text-3xl text-black shadow-lg active:scale-95"
          >
            🔊
          </button>
          <input
            ref={inputRef}
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
            disabled={Boolean(grade)}
            placeholder="Escribe lo que oyes"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-3 text-center text-lg font-bold text-white"
          />
          {grade ? (
            <>
              <p className={`text-center text-sm font-bold ${grade === 'exact' ? 'text-emerald-300' : grade === 'accents' ? 'text-amber-300' : 'text-rose-300'}`}>
                {grade === 'exact' && '✅ ¡Perfecto!'}
                {grade === 'accents' && `🟡 Casi: ojo con las tildes → “${entry.word}”`}
                {grade === 'wrong' && `❌ Se escribe “${entry.word}”`}
              </p>
              <button type="button" onClick={next} className={gameButton}>
                {round + 1 < words.length ? 'Siguiente →' : 'Ver resultado'}
              </button>
            </>
          ) : (
            <button type="submit" disabled={!answer.trim()} className={`${gameButton} w-full`}>Comprobar</button>
          )}
        </form>
      )}
    </GameShell>
  );
}
