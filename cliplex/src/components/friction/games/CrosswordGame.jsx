import { useEffect, useMemo, useRef, useState } from 'react';
import GameShell, { GameOver, gameButton, gameSecondaryButton } from './GameShell.jsx';
import { createRandom, getClue, toGridForm } from '../../../utils/games/gameWords.js';
import { crosswordCellKey, generateCrossword, getClueCells, isClueSolved } from '../../../utils/games/crossword.js';
import { t } from '../../../i18n/index.js';

/**
 * Crucigrama con las palabras de la bóveda. Pistas: el significado (o la frase de ejemplo con la
 * palabra tapada). Escribir la palabra letra a letra obliga a recordar su ortografía.
 */
export default function CrosswordGame({ entries, onShown, onResult, onBack, onNewGame }) {
  const [seed] = useState(() => Date.now());
  const puzzle = useMemo(() => generateCrossword(
    // Sin pista de significado no hay crucigrama posible para esa palabra: se deja fuera.
    entries.map((entry) => ({ ...entry, clue: getClue(entry) })).filter((entry) => entry.clue),
    { random: createRandom(seed), maxWords: 8 }
  ), [entries, seed]);
  // No todas las palabras se pueden cruzar: solo cuentan como jugadas las que salen.
  useEffect(() => {
    if (puzzle.clues.length) onShown?.(puzzle.clues.map((clue) => clue.key));
  }, [onShown, puzzle]);
  const [answers, setAnswers] = useState({});
  const [activeIndex, setActiveIndexState] = useState(0);
  // Copia inmediata de la pista activa: al tocar una pista se enfoca su casilla en el mismo
  // evento, antes de que React actualice el estado.
  const activeIndexRef = useRef(0);
  const setActiveIndex = (index) => {
    activeIndexRef.current = index;
    setActiveIndexState(index);
  };
  const [checked, setChecked] = useState(false);
  const [revealed, setRevealed] = useState([]);
  const reportedRef = useRef(new Set());
  const inputsRef = useRef({});

  const active = puzzle.clues[activeIndex];
  const activeCells = new Set(active ? getClueCells(active).map(([r, c]) => crosswordCellKey(r, c)) : []);
  const numbers = new Map(puzzle.clues.map((clue) => [crosswordCellKey(clue.row, clue.col), clue.number]));
  const solved = puzzle.clues.filter((clue) => isClueSolved(clue, puzzle.cells, answers));
  const done = puzzle.clues.length > 0 && solved.length === puzzle.clues.length;

  // Cada palabra cuenta una vez: acierto si se resolvió sin revelarla.
  const solvedKeys = solved.map((clue) => clue.key).join('|');
  useEffect(() => {
    solvedKeys.split('|').filter(Boolean).forEach((key) => {
      if (reportedRef.current.has(key)) return;
      reportedRef.current.add(key);
      onResult?.(key, !revealed.includes(key));
    });
  }, [onResult, revealed, solvedKeys]);

  function focusCell(row, col) {
    inputsRef.current[crosswordCellKey(row, col)]?.focus();
  }

  function cluesAt(row, col) {
    const key = crosswordCellKey(row, col);
    return puzzle.clues
      .map((clue, index) => ({ clue, index }))
      .filter(({ clue }) => getClueCells(clue).some(([r, c]) => crosswordCellKey(r, c) === key));
  }

  // Al entrar en una casilla se mantiene la pista activa si la incluye (p. ej. al elegirla en
  // la lista); si no, se activa la primera pista de esa casilla.
  function selectCell(row, col) {
    const matching = cluesAt(row, col);
    if (!matching.length || matching.some(({ index }) => index === activeIndexRef.current)) return;
    setActiveIndex(matching[0].index);
  }

  // Tocar otra vez la casilla en la que ya estás cambia entre horizontal y vertical.
  function toggleDirection(row, col) {
    const matching = cluesAt(row, col);
    if (matching.length < 2) return;
    const current = matching.findIndex(({ index }) => index === activeIndexRef.current);
    setActiveIndex(matching[(current + 1) % matching.length].index);
  }

  function typeLetter(row, col, value) {
    const letter = [...toGridForm(value)].filter((char) => /\p{L}/u.test(char)).pop() || '';
    setAnswers((current) => ({ ...current, [crosswordCellKey(row, col)]: letter }));
    setChecked(false);
    if (!letter || !active) return;
    const cells = getClueCells(active);
    const position = cells.findIndex(([r, c]) => r === row && c === col);
    const nextCell = cells[position + 1];
    if (nextCell) focusCell(nextCell[0], nextCell[1]);
  }

  function revealActive() {
    if (!active) return;
    const filled = {};
    getClueCells(active).forEach(([r, c]) => { filled[crosswordCellKey(r, c)] = puzzle.cells[r][c]; });
    setAnswers((current) => ({ ...current, ...filled }));
    setRevealed((current) => [...new Set([...current, active.key])]);
  }

  if (!puzzle.clues.length) {
    return (
      <GameShell icon="✏️" title={t('Crucigrama')} onBack={onBack}>
        <p className="text-sm text-slate-300">{t('No se pudo armar un crucigrama con estas palabras. Prueba con otras o añade más a tu bóveda.')}</p>
      </GameShell>
    );
  }

  return (
    <GameShell icon="✏️" title={t('Crucigrama')} subtitle={t('{solved}/{total} resueltas', { solved: solved.length, total: puzzle.clues.length })} onBack={onBack} onRestart={onNewGame}>
      {active && !done && (
        <div className="sticky top-0 z-10 rounded-xl border border-amber-400/40 bg-slate-900/95 p-3 text-sm backdrop-blur">
          <span className="font-black text-amber-300">{active.number} {active.direction === 'across' ? '→' : '↓'}</span>{' '}
          <span className="text-slate-100">{active.clue}</span>{' '}
          <span className="text-slate-500">({active.length})</span>
        </div>
      )}
      {/* La cuadrícula se ajusta al ancho de la pantalla (casillas de hasta 2.5rem). */}
      {/* shrink-0: sin él, la columna flexible la aplastaba a una sola fila. */}
      <div className="shrink-0 overflow-x-auto pb-1">
        <div
          className="mx-auto grid gap-[2px]"
          style={{
            gridTemplateColumns: `repeat(${puzzle.cols}, minmax(1.25rem, 1fr))`,
            width: `min(100%, ${puzzle.cols * 2.5}rem)`,
            minWidth: `${puzzle.cols * 1.35}rem`
          }}
        >
          {puzzle.cells.map((row, r) => row.map((solution, c) => {
            const key = crosswordCellKey(r, c);
            if (!solution) return <div key={key} className="aspect-square" />;
            const value = answers[key] || '';
            const wrong = checked && value && value !== solution;
            return (
              <div key={key} className="relative aspect-square">
                {numbers.has(key) && (
                  <span className="pointer-events-none absolute left-0.5 top-0 text-[8px] font-bold text-slate-500">{numbers.get(key)}</span>
                )}
                <input
                  ref={(element) => { inputsRef.current[key] = element; }}
                  value={value}
                  onFocus={() => selectCell(r, c)}
                  onMouseDown={(event) => { event.currentTarget.dataset.wasFocused = String(document.activeElement === event.currentTarget); }}
                  onClick={(event) => { if (event.currentTarget.dataset.wasFocused === 'true') toggleDirection(r, c); }}
                  onChange={(event) => typeLetter(r, c, event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Backspace' && !value && active) {
                      const cells = getClueCells(active);
                      const position = cells.findIndex(([rr, cc]) => rr === r && cc === c);
                      if (position > 0) focusCell(cells[position - 1][0], cells[position - 1][1]);
                    }
                  }}
                  aria-label={t('Casilla {row}, {col}', { row: r + 1, col: c + 1 })}
                  autoCapitalize="characters"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className={`h-full w-full rounded border p-0 text-center text-[clamp(0.75rem,3.6cqw,1.05rem)] font-black uppercase caret-transparent outline-none ${
                    wrong ? 'border-rose-500 bg-rose-500/20 text-rose-200'
                      : activeCells.has(key) ? 'border-amber-400 bg-amber-400/15 text-white'
                        : 'border-slate-600 bg-slate-100 text-slate-900'
                  }`}
                />
              </div>
            );
          }))}
        </div>
      </div>

      {done ? (
        <GameOver
          title={t('¡Crucigrama resuelto!')}
          detail={revealed.length ? t('{count} de {total} sin ayuda.', { count: puzzle.clues.length - revealed.length, total: puzzle.clues.length }) : t('Todas sin ayuda. 💪')}
          onRestart={onNewGame}
          onBack={onBack}
        />
      ) : (
        <>
          <div className="flex gap-2">
            <button type="button" onClick={() => setChecked(true)} className={`${gameButton} flex-1`}>{t('Comprobar')}</button>
            <button type="button" onClick={revealActive} className={gameSecondaryButton}>{t('Revelar palabra')}</button>
          </div>
          {['across', 'down'].map((direction) => (
            <section key={direction} className="flex flex-col gap-1.5 rounded-2xl border border-slate-800 bg-slate-900 p-3">
              <h3 className="text-xs font-black uppercase tracking-wide text-slate-400">{direction === 'across' ? t('Horizontales →') : t('Verticales ↓')}</h3>
              {puzzle.clues.map((clue, index) => (clue.direction !== direction ? null : (
                <button
                  key={`${clue.number}-${direction}`}
                  type="button"
                  onClick={() => {
                    setActiveIndex(index);
                    focusCell(clue.row, clue.col);
                  }}
                  className={`rounded-lg px-2 py-1.5 text-left text-xs ${
                    solved.includes(clue) ? 'text-emerald-300 line-through' : index === activeIndex ? 'bg-amber-400/15 text-white' : 'text-slate-300'
                  }`}
                >
                  <strong>{clue.number}.</strong> {clue.clue} <span className="text-slate-500">({clue.length})</span>
                </button>
              )))}
            </section>
          ))}
        </>
      )}
    </GameShell>
  );
}
