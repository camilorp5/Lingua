import { useEffect, useMemo, useState } from 'react';
import GameShell, { GameOver } from './GameShell.jsx';
import { createRandom } from '../../../utils/games/gameWords.js';
import { buildMemoryDeck } from '../../../utils/games/miniGames.js';
import { t } from '../../../i18n/index.js';

const FLIP_BACK_MS = 1100;

/** Memorama: emparejar cada palabra con su significado dando la vuelta a las cartas. */
export default function MemoryGame({ entries, onResult, onBack, onPlayWord }) {
  const [seed, setSeed] = useState(() => Date.now());
  const deck = useMemo(() => buildMemoryDeck(entries, createRandom(seed)), [entries, seed]);
  const [flipped, setFlipped] = useState([]);
  const [matched, setMatched] = useState([]);
  const [moves, setMoves] = useState(0);
  const [missedPairs, setMissedPairs] = useState([]);
  const done = deck.length > 0 && matched.length === entries.length;

  // Dos cartas distintas a la vista: se vuelven a tapar al rato.
  useEffect(() => {
    if (flipped.length !== 2) return undefined;
    const [first, second] = flipped.map((id) => deck.find((card) => card.id === id));
    if (first.pairKey === second.pairKey) return undefined;
    const timer = setTimeout(() => setFlipped([]), FLIP_BACK_MS);
    return () => clearTimeout(timer);
  }, [deck, flipped]);

  function restart() {
    setSeed((value) => value + 7919);
    setFlipped([]);
    setMatched([]);
    setMoves(0);
    setMissedPairs([]);
  }

  function flip(card) {
    if (matched.includes(card.pairKey) || flipped.includes(card.id) || flipped.length === 2) return;
    if (card.kind === 'word') onPlayWord?.(card.text);
    const next = [...flipped, card.id];
    setFlipped(next);
    if (next.length < 2) return;
    setMoves((value) => value + 1);
    const [first, second] = next.map((id) => deck.find((item) => item.id === id));
    if (first.pairKey === second.pairKey) {
      setMatched((current) => [...current, first.pairKey]);
      setFlipped([]);
      // Acierto "limpio" si esa pareja no se había fallado antes.
      onResult?.(first.pairKey, !missedPairs.includes(first.pairKey));
    } else {
      setMissedPairs((current) => [...new Set([...current, first.pairKey, second.pairKey])]);
    }
  }

  return (
    <GameShell icon="🃏" title={t('Memorama')} subtitle={t('{matched}/{total} parejas · {moves} jugadas', { matched: matched.length, total: entries.length, moves })} onBack={onBack} onRestart={restart}>
      {done && <GameOver title={t('¡Todas las parejas!')} detail={t('En {moves} jugadas (lo mínimo son {min}).', { moves, min: entries.length })} onRestart={restart} onBack={onBack} />}
      <div className="grid grid-cols-3 gap-2">
        {deck.map((card) => {
          const isMatched = matched.includes(card.pairKey);
          const isOpen = isMatched || flipped.includes(card.id);
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => flip(card)}
              aria-label={isOpen ? card.text : t('Carta tapada')}
              className={`flex min-h-24 items-center justify-center rounded-xl border p-2 text-center transition-colors ${
                isMatched ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                  : isOpen ? 'border-amber-400 bg-slate-800 text-white'
                    : 'border-slate-700 bg-gradient-to-br from-indigo-900 to-slate-900 text-2xl'
              }`}
            >
              {isOpen
                ? <span className={card.kind === 'word' ? 'text-base font-black text-amber-300' : 'text-[11px] leading-snug'}>{card.text}</span>
                : '❓'}
            </button>
          );
        })}
      </div>
    </GameShell>
  );
}
