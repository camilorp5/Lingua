import { useState } from 'react';
import GameShell, { GameOver, gameButton, gameSecondaryButton } from './GameShell.jsx';
import { createRandom } from '../../../utils/games/gameWords.js';
import { isSentenceOrderCorrect, scrambleSentence } from '../../../utils/games/miniGames.js';
import { t } from '../../../i18n/index.js';

const ROUNDS = 5;

/**
 * Ordena la frase: las frases de ejemplo de tus palabras, desordenadas. Reconstruirlas obliga a
 * pensar en el orden y la gramática del idioma, no solo en la palabra suelta.
 */
export default function SentenceGame({ entries, onResult, onBack, onPlaySentence }) {
  const [seed, setSeed] = useState(() => Date.now());
  const rounds = entries.slice(0, ROUNDS);
  const [round, setRound] = useState(0);
  const [chosen, setChosen] = useState([]);
  const [result, setResult] = useState(null);
  const [score, setScore] = useState(0);
  const entry = rounds[round];
  // Mezcla determinista (misma semilla → mismo orden): se puede recalcular en cada render.
  const tokens = entry ? scrambleSentence(entry.example, createRandom(seed + round)) : [];
  const finished = round >= rounds.length;
  const available = tokens.filter((token) => !chosen.some((item) => item.id === token.id));

  function restart() {
    setSeed((value) => value + 7919);
    setRound(0);
    setChosen([]);
    setResult(null);
    setScore(0);
  }

  function check() {
    const correct = isSentenceOrderCorrect(chosen, entry.example);
    setResult(correct ? 'correct' : 'wrong');
    if (correct) setScore((value) => value + 1);
    onResult?.(entry.key, correct);
    onPlaySentence?.(entry.example);
  }

  function next() {
    setRound((value) => value + 1);
    setChosen([]);
    setResult(null);
  }

  return (
    <GameShell icon="🧱" title={t('Ordena la frase')} subtitle={finished ? t('Partida terminada') : t('Frase {n} de {total}', { n: round + 1, total: rounds.length })} onBack={onBack} onRestart={restart}>
      {finished ? (
        <GameOver title={t('{score} de {total} frases correctas', { score, total: rounds.length })} onRestart={restart} onBack={onBack} />
      ) : (
        <section className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4">
          <p className="text-xs text-slate-400">{t('Frase con')} <strong className="text-amber-300">{entry.word}</strong>. {t('Toca las palabras en orden.')}</p>
          <div className="flex min-h-16 flex-wrap content-start gap-1.5 rounded-xl border border-dashed border-slate-700 bg-slate-950 p-2">
            {chosen.map((token) => (
              <button
                key={token.id}
                type="button"
                disabled={Boolean(result)}
                onClick={() => setChosen((current) => current.filter((item) => item.id !== token.id))}
                className="rounded-lg bg-indigo-500/30 px-2.5 py-1.5 text-sm font-semibold text-white"
              >
                {token.text}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {available.map((token) => (
              <button
                key={token.id}
                type="button"
                disabled={Boolean(result)}
                onClick={() => setChosen((current) => [...current, token])}
                className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-sm font-semibold text-slate-100 hover:bg-slate-700"
              >
                {token.text}
              </button>
            ))}
          </div>
          {result ? (
            <>
              <p className={`text-sm font-bold ${result === 'correct' ? 'text-emerald-300' : 'text-rose-300'}`}>
                {result === 'correct' ? `✅ ${t('¡Exacto!')}` : `❌ ${t('Así es:')}`} <span className="font-normal text-slate-200">“{entry.example}”</span>
              </p>
              <button type="button" onClick={next} className={gameButton}>{round + 1 < rounds.length ? t('Siguiente →') : t('Ver resultado')}</button>
            </>
          ) : (
            <div className="flex gap-2">
              <button type="button" onClick={() => setChosen([])} className={gameSecondaryButton}>{t('Borrar')}</button>
              <button type="button" onClick={check} disabled={available.length > 0} className={`${gameButton} flex-1`}>{t('Comprobar')}</button>
            </div>
          )}
        </section>
      )}
    </GameShell>
  );
}
