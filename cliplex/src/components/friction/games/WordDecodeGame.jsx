import { useEffect, useMemo, useState } from 'react';
import GameShell, { GameOver, gameButton, gameSecondaryButton } from './GameShell.jsx';
import { getClue, toGridForm } from '../../../utils/games/gameWords.js';
import { ALPHABETS } from '../../../utils/games/miniGames.js';
import {
  DECODE_MAX_ATTEMPTS,
  getDecodeCells,
  getDecodeKeyStates,
  getDecodeKeyboard,
  scoreDecodeGuess
} from '../../../utils/games/wordDecode.js';
import { t, tk } from '../../../i18n/index.js';

const ROUNDS = 5;

const CELL_STYLES = {
  correct: 'border-emerald-400 bg-emerald-500 text-slate-950',
  present: 'border-amber-300 bg-amber-400 text-slate-950',
  absent: 'border-slate-700 bg-slate-800 text-slate-300'
};
const KEY_STYLES = {
  correct: 'bg-emerald-500 text-slate-950',
  present: 'bg-amber-400 text-slate-950'
};
const MARK_LABELS = {
  correct: tk('en su sitio'),
  present: tk('en otra posición'),
  absent: tk('no está')
};

/**
 * Descifra la palabra: hay que adivinar una palabra de la bóveda en 5 intentos. Cada intento es
 * una fila con una casilla por letra; al comprobarlo, verde = letra en su sitio y amarillo =
 * letra de la palabra en otra posición. La pista es su significado: así no es solo lógica,
 * hay que recordar qué palabra de la bóveda expresa esa idea.
 */
export default function WordDecodeGame({ entries, lang, onResult, onBack, onPlayWord }) {
  const words = useMemo(() => entries.slice(0, ROUNDS), [entries]);
  const [round, setRound] = useState(0);
  const [attempts, setAttempts] = useState([]); // { cells, marks }
  const [current, setCurrent] = useState([]);
  const [message, setMessage] = useState('');
  const [score, setScore] = useState(0);

  const entry = words[round];
  const target = useMemo(() => (entry ? getDecodeCells(entry.word) : []), [entry]);
  const keyboard = useMemo(() => getDecodeKeyboard(target, ALPHABETS[lang] || ALPHABETS.en), [lang, target]);
  const keyStates = useMemo(() => getDecodeKeyStates(attempts), [attempts]);
  const won = attempts.some(({ marks }) => marks.every((mark) => mark === 'correct'));
  const lost = !won && attempts.length >= DECODE_MAX_ATTEMPTS;
  const playing = Boolean(entry) && !won && !lost;
  const finished = round >= words.length;

  function restart() {
    setRound(0);
    setAttempts([]);
    setCurrent([]);
    setMessage('');
    setScore(0);
  }

  function type(letter) {
    if (!playing || current.length >= target.length) return;
    setCurrent([...current, letter]);
    setMessage('');
  }

  function erase() {
    if (!playing) return;
    setCurrent(current.slice(0, -1));
    setMessage('');
  }

  function submit() {
    if (!playing) return;
    if (current.length < target.length) {
      setMessage(t('Faltan letras: la palabra tiene {n}.', { n: target.length }));
      return;
    }
    const marks = scoreDecodeGuess(current, target);
    const next = [...attempts, { cells: current, marks }];
    setAttempts(next);
    setCurrent([]);
    const solved = marks.every((mark) => mark === 'correct');
    if (solved || next.length >= DECODE_MAX_ATTEMPTS) {
      if (solved) setScore((value) => value + 1);
      onResult?.(entry.key, solved);
      onPlayWord?.(entry.word);
    }
  }

  function nextRound() {
    setRound((value) => value + 1);
    setAttempts([]);
    setCurrent([]);
    setMessage('');
  }

  // Teclado físico (ordenador o teclado externo): letras, borrar y Enter.
  // Se vuelve a registrar en cada render para usar siempre el estado actual.
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable="true"]')) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        submit();
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        erase();
      } else if (event.key.length === 1) {
        const letter = toGridForm(event.key);
        if (keyboard.includes(letter)) type(letter);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const rows = Array.from({ length: DECODE_MAX_ATTEMPTS }, (_, index) => {
    if (index < attempts.length) return { ...attempts[index], done: true };
    if (index === attempts.length && playing) return { cells: current, marks: [], done: false, active: true };
    return { cells: [], marks: [], done: false };
  });

  return (
    <GameShell
      icon="🧩"
      title={t('Descifra la palabra')}
      subtitle={finished ? t('Partida terminada') : t('Palabra {n} de {total}', { n: round + 1, total: words.length })}
      onBack={onBack}
      onRestart={restart}
    >
      {finished ? (
        <GameOver title={t('{score} de {total} adivinadas', { score, total: words.length })} onRestart={restart} onBack={onBack} />
      ) : (
        <>
          <section className="flex flex-col items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4">
            {getClue(entry) && (
              <p className="w-full text-sm text-slate-200"><span className="text-[10px] font-black uppercase tracking-wide text-indigo-300">{t('Pista')} · </span>{getClue(entry)}</p>
            )}
            <p className="text-center text-xs text-slate-400">
              {t('{n} letras · {attempts} intentos · las tildes no cuentan', { n: target.length, attempts: DECODE_MAX_ATTEMPTS })}
            </p>
            <div className="flex w-full flex-col items-center gap-1.5">
              {rows.map((row, rowIndex) => (
                <div
                  key={rowIndex}
                  role="group"
                  aria-label={row.done
                    ? t('Intento {n}: {detail}', {
                      n: rowIndex + 1,
                      detail: row.cells.map((letter, index) => `${letter} ${t(MARK_LABELS[row.marks[index]])}`).join(', ')
                    })
                    : t('Intento {n}', { n: rowIndex + 1 })}
                  className="grid w-full justify-center gap-1.5"
                  style={{ gridTemplateColumns: `repeat(${target.length}, minmax(0, 3rem))` }}
                >
                  {target.map((_, cellIndex) => {
                    const letter = row.cells[cellIndex];
                    const mark = row.done ? row.marks[cellIndex] : null;
                    return (
                      <span
                        key={cellIndex}
                        className={`flex aspect-square items-center justify-center rounded-lg border-2 text-[clamp(1rem,5vw,1.5rem)] font-black uppercase transition-colors ${
                          mark ? CELL_STYLES[mark] : letter ? 'border-slate-400 bg-slate-950 text-white' : row.active ? 'border-slate-600 bg-slate-950' : 'border-slate-800 bg-slate-950'
                        }`}
                      >
                        {letter || ''}
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap justify-center gap-3 text-[11px] text-slate-400">
              <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm bg-emerald-500" />{t('Letra en su sitio')}</span>
              <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm bg-amber-400" />{t('Letra en otra posición')}</span>
            </div>
            <p aria-live="polite" className="min-h-[1.25rem] text-center text-sm">
              {message && <span className="text-amber-200">{message}</span>}
              {won && <span className="font-bold text-emerald-300">✅ {t('¡La tienes!')} “{entry.word}”</span>}
              {lost && <span className="font-bold text-rose-300">❌ {t('Era')} “{entry.word}”.</span>}
            </p>
            {(won || lost) && (
              <button type="button" onClick={nextRound} className={gameButton}>
                {round + 1 < words.length ? t('Siguiente palabra →') : t('Ver resultado')}
              </button>
            )}
          </section>

          {playing && (
            <div className="flex flex-col gap-1.5">
              <div className="grid grid-cols-7 gap-1.5">
                {keyboard.map((letter) => (
                  <button
                    key={letter}
                    type="button"
                    onClick={() => type(letter)}
                    className={`rounded-lg py-2.5 text-sm font-black ${KEY_STYLES[keyStates[letter]] || 'bg-slate-800 text-white hover:bg-slate-700'}`}
                  >
                    {letter}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button type="button" onClick={erase} className={gameSecondaryButton} aria-label={t('Borrar')}>⌫ {t('Borrar')}</button>
                <button type="button" onClick={submit} className={gameButton}>{t('Comprobar')}</button>
              </div>
            </div>
          )}
        </>
      )}
    </GameShell>
  );
}
