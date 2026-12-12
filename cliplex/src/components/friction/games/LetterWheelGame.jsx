import { useMemo, useRef, useState } from 'react';
import GameShell, { GameOver, gameButton, gameSecondaryButton } from './GameShell.jsx';
import { createRandom, getClue } from '../../../utils/games/gameWords.js';
import { buildLetterTiles, getTilePositions, gradeBuiltWord, toBuilderLetters } from '../../../utils/games/wordBuilder.js';
import { t } from '../../../i18n/index.js';

const ROUNDS = 5;
// Zona sensible de cada letra (% del lado del círculo). Al deslizar es pequeña (el centro de la
// ficha) para no coger las letras que quedan cerca del camino; al tocar, más generosa.
const DRAG_HIT_RADIUS = 5.5;
const TAP_HIT_RADIUS = 10;

/**
 * Une las letras: las letras de la palabra (y alguna de más) en un círculo. Se forma la palabra
 * deslizando el dedo de letra en letra (o tocándolas una a una); volver a la anterior deshace.
 */
export default function LetterWheelGame({ entries, lang, onResult, onBack, onPlayWord }) {
  const [seed, setSeed] = useState(() => Date.now());
  const rounds = useMemo(() => entries.slice(0, ROUNDS), [entries]);
  const [round, setRound] = useState(0);
  const [path, setPath] = useState([]);
  const [pointer, setPointer] = useState(null); // posición del dedo en % mientras arrastra
  const [attempts, setAttempts] = useState(0);
  const [feedback, setFeedback] = useState(null); // 'wrong' | 'solved' | 'revealed'
  const [solved, setSolved] = useState(0);
  const boardRef = useRef(null);
  const pathRef = useRef([]);
  const draggingRef = useRef(false);
  const entry = rounds[round];
  const finished = round >= rounds.length;

  const tiles = useMemo(() => (entry ? buildLetterTiles(entry.word, lang, createRandom(seed + round)) : []), [entry, lang, round, seed]);
  const positions = useMemo(() => getTilePositions(tiles.length), [tiles.length]);
  const target = entry ? toBuilderLetters(entry.word) : [];
  const clue = entry ? getClue(entry) : '';
  const done = feedback === 'solved' || feedback === 'revealed';

  function updatePath(next) {
    pathRef.current = next;
    setPath(next);
  }

  function toPercent(event) {
    const rect = boardRef.current.getBoundingClientRect();
    return { x: ((event.clientX - rect.left) / rect.width) * 100, y: ((event.clientY - rect.top) / rect.height) * 100 };
  }

  function hitTile(point, radius = DRAG_HIT_RADIUS) {
    let best = null;
    positions.forEach((position, index) => {
      const distance = Math.hypot(position.x - point.x, position.y - point.y);
      if (distance <= radius && (!best || distance < best.distance)) best = { id: tiles[index].id, distance };
    });
    return best?.id ?? null;
  }

  function addTile(id) {
    const current = pathRef.current;
    if (id === null || current.length >= target.length) return;
    if (current[current.length - 2] === id) {
      // Volver a la letra anterior deshace la última.
      updatePath(current.slice(0, -1));
      return;
    }
    if (!current.includes(id)) updatePath([...current, id]);
  }

  function check(currentPath) {
    if (currentPath.length !== target.length) return;
    if (gradeBuiltWord(tiles, currentPath, entry.word) === 'exact') {
      setFeedback('solved');
      setSolved((value) => value + 1);
      onResult?.(entry.key, attempts === 0);
      onPlayWord?.(entry.word);
      return;
    }
    setAttempts((value) => value + 1);
    setFeedback('wrong');
    setTimeout(() => {
      updatePath([]);
      setFeedback((value) => (value === 'wrong' ? null : value));
    }, 650);
  }

  function handlePointerDown(event) {
    if (done || feedback === 'wrong') return;
    const id = hitTile(toPercent(event), TAP_HIT_RADIUS);
    if (id === null) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    draggingRef.current = true;
    addTile(id);
    setPointer(toPercent(event));
  }

  function handlePointerMove(event) {
    if (!draggingRef.current) return;
    const point = toPercent(event);
    setPointer(point);
    addTile(hitTile(point));
  }

  function handlePointerUp() {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setPointer(null);
    check(pathRef.current);
  }

  function reveal() {
    setFeedback('revealed');
    onResult?.(entry.key, false);
    onPlayWord?.(entry.word);
  }

  function next() {
    setRound((value) => value + 1);
    updatePath([]);
    setAttempts(0);
    setFeedback(null);
  }

  function restart() {
    setSeed((value) => value + 7919);
    setRound(0);
    updatePath([]);
    setAttempts(0);
    setFeedback(null);
    setSolved(0);
  }

  const builtLetters = path.map((id) => tiles.find((tile) => tile.id === id)?.letter);
  const slotLetters = done ? target : builtLetters;
  const linePoints = path.map((id) => positions[tiles.findIndex((tile) => tile.id === id)]);
  if (pointer && linePoints.length) linePoints.push(pointer);

  return (
    <GameShell icon="🔗" title={t('Une las letras')} subtitle={finished ? t('Partida terminada') : t('Palabra {n} de {total}', { n: round + 1, total: rounds.length })} onBack={onBack} onRestart={restart}>
      {finished ? (
        <GameOver title={t('{score} de {total} palabras', { score: solved, total: rounds.length })} onRestart={restart} onBack={onBack} />
      ) : (
        <section className="flex flex-col items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4">
          {clue && <p className="w-full text-sm text-slate-200"><span className="text-[10px] font-black uppercase tracking-wide text-indigo-300">{t('Pista')} · </span>{clue}</p>}

          <div className={`flex flex-wrap justify-center gap-1 ${feedback === 'wrong' ? 'animate-[shake_0.4s]' : ''}`}>
            {target.map((_, index) => {
              const letter = slotLetters[index];
              const hinted = !letter && attempts >= 2 && index === 0;
              return (
                <span
                  key={index}
                  className={`flex h-10 w-9 items-center justify-center rounded-lg border-2 text-lg font-black ${
                    feedback === 'wrong' ? 'border-rose-400 bg-rose-500/15 text-rose-200'
                      : done ? (feedback === 'solved' ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200' : 'border-slate-500 bg-slate-800 text-slate-200')
                        : letter ? 'border-amber-400 bg-amber-500/10 text-amber-100' : 'border-slate-700 bg-slate-950 text-slate-600'
                  }`}
                >
                  {letter || (hinted ? target[0] : '')}
                </span>
              );
            })}
          </div>

          <div
            ref={boardRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="relative aspect-square w-full max-w-[300px] select-none rounded-full border border-slate-700 bg-slate-950"
            style={{ touchAction: 'none' }}
          >
            <svg viewBox="0 0 100 100" className="pointer-events-none absolute inset-0 h-full w-full">
              {linePoints.length > 1 && (
                <polyline
                  points={linePoints.map((point) => `${point.x},${point.y}`).join(' ')}
                  fill="none"
                  stroke={feedback === 'wrong' ? '#fb7185' : '#fbbf24'}
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.85"
                />
              )}
            </svg>
            {tiles.map((tile, index) => {
              const selected = path.includes(tile.id);
              return (
                <span
                  key={tile.id}
                  className={`pointer-events-none absolute flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-xl font-black transition-colors ${
                    selected ? 'bg-amber-400 text-black' : 'bg-slate-800 text-white'
                  }`}
                  style={{ left: `${positions[index].x}%`, top: `${positions[index].y}%` }}
                >
                  {tile.letter}
                </span>
              );
            })}
          </div>

          {done ? (
            <>
              <p className={`text-sm font-bold ${feedback === 'solved' ? 'text-emerald-300' : 'text-slate-300'}`}>
                {feedback === 'solved' ? `✅ ${t('¡Muy bien!')}` : t('La palabra era')} <span className="text-white">{entry.word}</span>
              </p>
              <button type="button" onClick={next} className={`${gameButton} w-full`}>
                {round + 1 < rounds.length ? t('Siguiente →') : t('Ver resultado')}
              </button>
            </>
          ) : (
            <div className="flex w-full gap-2">
              <button type="button" onClick={() => updatePath(pathRef.current.slice(0, -1))} disabled={!path.length} className={gameSecondaryButton}>⌫</button>
              {attempts >= 1 && onPlayWord && (
                <button type="button" onClick={() => onPlayWord(entry.word)} className={gameSecondaryButton}>🔊 {t('Escuchar')}</button>
              )}
              <span className="flex-1" />
              {attempts >= 3 && <button type="button" onClick={reveal} className={gameSecondaryButton}>{t('Ver solución')}</button>}
            </div>
          )}
          {!done && <p className="text-[11px] text-slate-500">{t('Desliza el dedo de letra en letra (o tócalas). Vuelve a la anterior para deshacer.')}</p>}
        </section>
      )}
    </GameShell>
  );
}
