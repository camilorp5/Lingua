import { useState } from 'react';
import { t } from '../../../i18n/index.js';

// Se acepta como acierto si se completan todas las parejas con como mucho 1 error.
const PAIRS_MAX_MISTAKES = 1;

/**
 * Unir parejas: a la izquierda la palabra (o su pronunciación 🔊, variante 'audio') y a la
 * derecha los significados. Se toca un lado y luego el otro; las parejas correctas quedan fijas.
 * Al completar todas llama a onSubmit({ correct, mistakes }).
 */
export default function PairsChallenge({ challenge, result, onSubmit, onPlayWord }) {
  const answered = Boolean(result);
  const [matched, setMatched] = useState(() => (answered ? challenge.pairs.map((pair) => pair.id) : []));
  const [left, setLeft] = useState(null);
  const [right, setRight] = useState(null);
  const [wrong, setWrong] = useState(null); // [izquierda, derecha] del último error
  const [mistakes, setMistakes] = useState(0);
  const audio = challenge.variant === 'audio';
  const byId = new Map(challenge.pairs.map((pair) => [pair.id, pair]));

  function tryMatch(leftId, rightId) {
    if (leftId === rightId) {
      const next = [...matched, leftId];
      setMatched(next);
      setLeft(null);
      setRight(null);
      setWrong(null);
      if (next.length === challenge.pairs.length) onSubmit({ correct: mistakes <= PAIRS_MAX_MISTAKES, mistakes });
    } else {
      setMistakes(mistakes + 1);
      setWrong([leftId, rightId]);
      setLeft(null);
      setRight(null);
    }
  }

  function pickLeft(id) {
    if (answered || matched.includes(id)) return;
    if (audio) onPlayWord?.(byId.get(id).word, challenge.lang);
    setWrong(null);
    if (right) tryMatch(id, right);
    else setLeft(id === left ? null : id);
  }

  function pickRight(id) {
    if (answered || matched.includes(id)) return;
    setWrong(null);
    if (left) tryMatch(left, id);
    else setRight(id === right ? null : id);
  }

  const style = (id, selected, isWrong) => {
    if (matched.includes(id)) return 'border-emerald-500/60 bg-emerald-500/10 text-emerald-200';
    if (isWrong) return 'border-rose-500 bg-rose-500/15 text-rose-200';
    if (selected) return 'border-indigo-400 bg-indigo-500/20 text-white';
    return 'border-slate-700 bg-slate-950 text-slate-100 hover:border-indigo-400';
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.6fr)] gap-2">
        <div className="flex flex-col gap-2">
          {challenge.pairs.map((pair, index) => (
            <button
              key={pair.id}
              type="button"
              onClick={() => pickLeft(pair.id)}
              aria-pressed={left === pair.id}
              aria-label={audio && !matched.includes(pair.id) ? t('Escuchar la palabra {n}', { n: index + 1 }) : pair.word}
              className={`flex min-h-[3.5rem] items-center justify-center rounded-xl border px-2 py-2 text-center text-sm font-black transition-colors ${style(pair.id, left === pair.id, wrong?.[0] === pair.id)}`}
            >
              {audio && !matched.includes(pair.id) ? `🔊 ${index + 1}` : pair.word}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2">
          {/* Al terminar, cada significado se alinea con su palabra para repasar las parejas. */}
          {(matched.length === challenge.pairs.length ? challenge.pairs.map((pair) => pair.id) : challenge.rightOrder).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => pickRight(id)}
              aria-pressed={right === id}
              className={`flex min-h-[3.5rem] items-center rounded-xl border px-2.5 py-2 text-left text-xs font-semibold leading-snug transition-colors ${style(id, right === id, wrong?.[1] === id)}`}
            >
              {byId.get(id).meaning}
            </button>
          ))}
        </div>
      </div>
      {!answered && (
        <p className="text-center text-[11px] text-slate-500" aria-live="polite">
          {t('{matched} de {total} parejas · {mistakes} errores', { matched: matched.length, total: challenge.pairs.length, mistakes })}
        </p>
      )}
    </div>
  );
}
