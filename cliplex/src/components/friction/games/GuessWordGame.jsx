import { useEffect, useMemo, useState } from 'react';
import GameShell, { GameOver, gameButton, gameSecondaryButton } from './GameShell.jsx';
import { fetchWordClues } from '../../../services/apiClient.js';
import { gradeDictation } from '../../../utils/games/miniGames.js';
import { buildClueLadder, getClueLevel, getGuessPoints } from '../../../utils/games/guessWord.js';

const ROUNDS = 5;
const LEVEL_STYLES = {
  Difícil: 'bg-rose-500/20 text-rose-200',
  Media: 'bg-amber-500/20 text-amber-200',
  Fácil: 'bg-emerald-500/20 text-emerald-200'
};

/**
 * Adivina la palabra: empieza con la pista más difícil (palabras relacionadas) y, al pedir otra
 * pista o fallar, baja la dificultad (categoría, sinónimos, definición, frase, letras...).
 * Hay que ESCRIBIR la palabra. Cuantas menos pistas, más puntos.
 */
export default function GuessWordGame({ entries, lang, onResult, onBack, onPlayWord }) {
  const rounds = useMemo(() => entries.slice(0, ROUNDS), [entries]);
  const [round, setRound] = useState(0);
  const [cluesByWord, setCluesByWord] = useState({}); // key -> clues | null (sin pistas del servidor)
  const [shown, setShown] = useState(1);
  const [guess, setGuess] = useState('');
  const [misses, setMisses] = useState([]);
  const [outcome, setOutcome] = useState(null); // { result: 'exact'|'accents'|'gave-up', points }
  const [total, setTotal] = useState(0);
  const entry = rounds[round];
  const finished = round >= rounds.length;
  const loaded = entry ? entry.key in cluesByWord : true;

  useEffect(() => {
    if (!entry || entry.key in cluesByWord) return undefined;
    let cancelled = false;
    fetchWordClues({ word: entry.word, lang })
      .then((clues) => !cancelled && setCluesByWord((current) => ({ ...current, [entry.key]: clues })))
      // Sin servidor se juega con el significado y el ejemplo de la tarjeta.
      .catch(() => !cancelled && setCluesByWord((current) => ({ ...current, [entry.key]: null })));
    return () => {
      cancelled = true;
    };
  }, [cluesByWord, entry, lang]);

  // Precarga la palabra siguiente mientras se juega esta.
  useEffect(() => {
    const nextEntry = rounds[round + 1];
    if (nextEntry) fetchWordClues({ word: nextEntry.word, lang }).catch(() => {});
  }, [lang, round, rounds]);

  const ladder = entry && loaded ? buildClueLadder(entry, cluesByWord[entry.key]) : [];
  const visible = ladder.slice(0, shown);
  const level = getClueLevel(shown - 1, ladder.length);

  function restart() {
    setRound(0);
    setShown(1);
    setGuess('');
    setMisses([]);
    setOutcome(null);
    setTotal(0);
  }

  function revealMore() {
    setShown((value) => Math.min(value + 1, ladder.length));
  }

  function submit(event) {
    event.preventDefault();
    if (!guess.trim() || outcome) return;
    const result = gradeDictation(guess, entry.word);
    if (result === 'wrong') {
      setMisses((current) => [...current, guess.trim()]);
      setGuess('');
      // Fallar también baja la dificultad: aparece la siguiente pista.
      revealMore();
      return;
    }
    const points = getGuessPoints(shown);
    setOutcome({ result, points });
    setTotal((value) => value + points);
    onResult?.(entry.key, true);
    onPlayWord?.(entry.word);
  }

  function giveUp() {
    setOutcome({ result: 'gave-up', points: 0 });
    onResult?.(entry.key, false);
    onPlayWord?.(entry.word);
  }

  function next() {
    setRound((value) => value + 1);
    setShown(1);
    setGuess('');
    setMisses([]);
    setOutcome(null);
  }

  return (
    <GameShell
      icon="🕵️"
      title="Adivina la palabra"
      subtitle={finished ? 'Partida terminada' : `Palabra ${round + 1} de ${rounds.length} · ${total} puntos`}
      onBack={onBack}
      onRestart={restart}
    >
      {finished ? (
        <GameOver title={`${total} puntos`} detail={`Máximo posible: ${rounds.length * 10}.`} onRestart={restart} onBack={onBack} />
      ) : !loaded ? (
        <section className="flex flex-col items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900 p-6 text-center">
          <span className="animate-pulse text-3xl">🕵️</span>
          <p className="text-sm text-slate-300">Preparando las pistas…</p>
        </section>
      ) : (
        <section className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className={`rounded-full px-2.5 py-1 text-[11px] font-black uppercase tracking-wide ${LEVEL_STYLES[level]}`}>
              Pista {level.toLocaleLowerCase()}
            </span>
            {!outcome && (
              <span className="text-[11px] font-bold text-slate-400">Vale {getGuessPoints(shown)} pts</span>
            )}
          </div>

          <ol className="flex flex-col gap-2">
            {visible.map((clue, index) => (
              <li
                key={clue.type}
                className={`rounded-xl border p-3 ${index === visible.length - 1 && !outcome ? 'border-amber-400/60 bg-amber-500/5' : 'border-slate-800 bg-slate-950'}`}
              >
                <p className="text-[10px] font-black uppercase tracking-wide text-indigo-300">{index + 1}. {clue.label}</p>
                <p className={`mt-1 text-sm text-slate-100 ${clue.type === 'pattern' ? 'font-mono text-base font-black tracking-widest' : ''}`}>{clue.text}</p>
              </li>
            ))}
          </ol>

          {misses.length > 0 && !outcome && (
            <p className="text-xs text-rose-300">No es: {misses.map((miss) => `«${miss}»`).join(', ')}</p>
          )}

          {outcome ? (
            <>
              <div className={`rounded-xl p-3 text-center ${outcome.result === 'gave-up' ? 'bg-rose-500/10' : 'bg-emerald-500/10'}`}>
                <p className="text-xs text-slate-300">
                  {outcome.result === 'gave-up' ? 'La palabra era' : outcome.result === 'accents' ? '¡Bien! Ojo con las tildes:' : `¡Correcto! +${outcome.points} puntos`}
                </p>
                <p className="mt-1 text-2xl font-black text-white">{entry.word}</p>
                {outcome.result === 'accents' && <p className="text-xs font-bold text-emerald-300">+{outcome.points} puntos</p>}
                {entry.meaning && <p className="mt-2 text-xs text-slate-400">{entry.meaning}</p>}
              </div>
              <div className="flex gap-2">
                {onPlayWord && <button type="button" onClick={() => onPlayWord(entry.word)} className={gameSecondaryButton}>🔊</button>}
                <button type="button" onClick={next} className={`${gameButton} flex-1`}>
                  {round + 1 < rounds.length ? 'Siguiente palabra →' : 'Ver resultado'}
                </button>
              </div>
            </>
          ) : (
            <>
              <form onSubmit={submit} className="flex gap-2">
                <input
                  value={guess}
                  onChange={(event) => setGuess(event.target.value)}
                  placeholder="Escribe la palabra"
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-base font-bold text-white outline-none focus:border-amber-400"
                />
                <button type="submit" disabled={!guess.trim()} className={gameButton}>Adivinar</button>
              </form>
              <div className="flex gap-2">
                <button type="button" onClick={revealMore} disabled={shown >= ladder.length} className={`${gameSecondaryButton} flex-1`}>
                  💡 Otra pista
                </button>
                <button type="button" onClick={giveUp} className={gameSecondaryButton}>Me rindo</button>
              </div>
            </>
          )}
        </section>
      )}
    </GameShell>
  );
}
