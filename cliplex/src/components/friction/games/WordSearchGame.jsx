import { useMemo, useState } from 'react';
import GameShell, { GameOver, gameSecondaryButton } from './GameShell.jsx';
import { createRandom, getClue } from '../../../utils/games/gameWords.js';
import { findPlacementForSelection, generateWordSearch, getLineCells } from '../../../utils/games/wordSearch.js';
import { t } from '../../../i18n/index.js';

const FOUND_COLORS = ['bg-emerald-500/70', 'bg-sky-500/70', 'bg-fuchsia-500/70', 'bg-orange-500/70', 'bg-lime-500/70', 'bg-rose-500/70', 'bg-cyan-500/70', 'bg-violet-500/70'];

/**
 * Sopa de letras. Por defecto la pista es el significado (hay que recordar la palabra, no solo
 * buscarla); «Ver palabras» la hace más fácil. Se marca tocando la primera y la última letra.
 * Las palabras se leen de izquierda a derecha o de arriba abajo, en horizontal, vertical o diagonal.
 */
export default function WordSearchGame({ entries, onResult, onBack, onPlayWord }) {
  const [seed, setSeed] = useState(() => Date.now());
  const puzzle = useMemo(() => generateWordSearch(entries, { random: createRandom(seed) }), [entries, seed]);
  const [found, setFound] = useState([]);
  const [start, setStart] = useState(null);
  const [showWords, setShowWords] = useState(false);
  const [flash, setFlash] = useState('');

  const foundCells = new Map();
  found.forEach((key, index) => {
    puzzle.placements.find((placement) => placement.key === key)?.cells.forEach(([r, c]) => {
      foundCells.set(`${r},${c}`, FOUND_COLORS[index % FOUND_COLORS.length]);
    });
  });
  const done = puzzle.placements.length > 0 && found.length === puzzle.placements.length;

  function restart() {
    setSeed((value) => value + 7919);
    setFound([]);
    setStart(null);
    setFlash('');
  }

  function tapCell(row, col) {
    if (done) return;
    if (!start) {
      setStart([row, col]);
      return;
    }
    const line = getLineCells(start, [row, col]);
    setStart(null);
    const placement = line && findPlacementForSelection(puzzle.placements, line);
    if (placement && !found.includes(placement.key)) {
      const next = [...found, placement.key];
      setFound(next);
      setFlash(`✅ ${placement.word}`);
      onPlayWord?.(placement.word);
      onResult?.(placement.key, true);
    } else {
      setFlash(line ? `❌ ${t('Ahí no hay ninguna palabra')}` : t('Marca una línea recta (también en diagonal)'));
    }
  }

  return (
    <GameShell icon="🔤" title={t('Sopa de letras')} subtitle={t('{found}/{total} encontradas', { found: found.length, total: puzzle.placements.length })} onBack={onBack} onRestart={restart}>
      <div
        className="grid select-none gap-[2px] rounded-xl border border-slate-800 bg-slate-900 p-1.5"
        style={{ gridTemplateColumns: `repeat(${puzzle.size}, minmax(0, 1fr))` }}
      >
        {puzzle.grid.map((row, r) => row.map((letter, c) => {
          const isStart = start && start[0] === r && start[1] === c;
          const color = foundCells.get(`${r},${c}`);
          return (
            <button
              key={`${r}-${c}`}
              type="button"
              onClick={() => tapCell(r, c)}
              className={`flex aspect-square items-center justify-center rounded text-[clamp(0.7rem,3.6cqw,1rem)] font-black ${
                isStart ? 'bg-amber-400 text-black' : color ? `${color} text-white` : 'text-slate-200 hover:bg-slate-800'
              }`}
            >
              {letter}
            </button>
          );
        }))}
      </div>
      <p className="min-h-5 text-center text-xs font-bold text-slate-300" aria-live="polite">
        {start ? t('Ahora toca la última letra de la palabra') : flash || t('Busca en horizontal, vertical y diagonal. Toca la primera letra y luego la última.')}
      </p>

      {done ? (
        <GameOver title={t('¡Sopa completa!')} detail={t('Encontraste las {count} palabras.', { count: found.length })} onRestart={restart} onBack={onBack} />
      ) : (
        <section className="flex flex-col gap-2 rounded-2xl border border-slate-800 bg-slate-900 p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-black text-white">{showWords ? t('Palabras') : t('Pistas')}</h3>
            <button type="button" onClick={() => setShowWords((value) => !value)} className={gameSecondaryButton}>
              {showWords ? t('Solo pistas (difícil)') : t('Ver palabras (fácil)')}
            </button>
          </div>
          <ol className="flex flex-col gap-1.5">
            {puzzle.placements.map((placement) => {
              const isFound = found.includes(placement.key);
              const entry = entries.find((item) => item.key === placement.key);
              const clue = getClue(entry);
              return (
                <li key={placement.key} className={`rounded-lg px-2 py-1.5 text-xs ${isFound ? 'bg-emerald-500/10 text-emerald-300 line-through' : 'bg-slate-950 text-slate-300'}`}>
                  {isFound || showWords || !clue
                    ? <strong>{placement.word}</strong>
                    : <>{clue} <span className="text-slate-500">({placement.cells.length})</span></>}
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </GameShell>
  );
}
