import { useState } from 'react';
import WordSearchGame from './games/WordSearchGame.jsx';
import CrosswordGame from './games/CrosswordGame.jsx';
import HangmanGame from './games/HangmanGame.jsx';
import WordDecodeGame from './games/WordDecodeGame.jsx';
import MemoryGame from './games/MemoryGame.jsx';
import DictationGame from './games/DictationGame.jsx';
import SentenceGame from './games/SentenceGame.jsx';
import StoryGame from './games/StoryGame.jsx';
import GuessWordGame from './games/GuessWordGame.jsx';
import LetterWheelGame from './games/LetterWheelGame.jsx';
import SentenceWriteGame from './games/SentenceWriteGame.jsx';
import { isBuilderWord } from '../../utils/games/wordBuilder.js';
import { isSingleWord, pickGameEntries } from '../../utils/games/gameWords.js';
import { isGoodSentence } from '../../utils/games/miniGames.js';
import { isDecodeWord } from '../../utils/games/wordDecode.js';
import { t, tk } from '../../i18n/index.js';

// Juegos de Fricción. Todos usan las palabras de la bóveda del idioma (rojas y amarillas
// primero) y obligan a PRODUCIR o RECUPERAR la palabra, no solo a reconocerla.
// `min`: palabras aptas necesarias; `filter`: qué palabras sirven; `count`: cuántas se usan.
const GAMES = [
  {
    id: 'story', icon: '📖', title: tk('Completa la historia'), skill: tk('Contexto · escritura'),
    description: tk('Historias cortas con tus palabras: escribe las que faltan.'),
    min: 2, count: Infinity, filter: () => true, component: StoryGame
  },
  {
    id: 'guess', icon: '🕵️', title: tk('Adivina la palabra'), skill: tk('Recuperación · escritura'),
    description: tk('Pistas de difíciles a fáciles: cuantas menos uses, más puntos.'),
    min: 1, count: 5, filter: () => true, component: GuessWordGame
  },
  {
    id: 'wheel', icon: '🔗', title: tk('Une las letras'), skill: tk('Ortografía'),
    description: tk('Desliza el dedo por las letras para formar la palabra.'),
    min: 1, count: 5, filter: (item) => isBuilderWord(item.word), component: LetterWheelGame
  },
  {
    id: 'write', icon: '✍️', title: tk('Tu frase'), skill: tk('Producción · IA'),
    description: tk('Escribe o dicta una frase con la palabra y la IA te dice si suena natural.'),
    min: 1, count: 5, filter: () => true, component: SentenceWriteGame
  },
  {
    id: 'crossword', icon: '✏️', title: tk('Crucigrama'), skill: tk('Escritura · memoria'),
    description: tk('Las pistas son los significados: escribe la palabra letra a letra.'),
    min: 3, count: 12, filter: (item) => isSingleWord(item.word) && [...item.word].length >= 3, component: CrosswordGame
  },
  {
    id: 'wordsearch', icon: '🔤', title: tk('Sopa de letras'), skill: tk('Reconocimiento · ortografía'),
    description: tk('Encuentra cada palabra a partir de su significado.'),
    min: 3, count: 8, filter: (item) => isSingleWord(item.word) && [...item.word].length >= 3, component: WordSearchGame
  },
  {
    id: 'decode', icon: '🧩', title: tk('Descifra la palabra'), skill: tk('Lógica · ortografía'),
    description: tk('Adivina tu palabra en 5 intentos: verde si la letra está en su sitio, amarilla si está en otra posición.'),
    min: 1, count: 5, filter: (item) => isDecodeWord(item.word), component: WordDecodeGame
  },
  {
    id: 'hangman', icon: '🪢', title: tk('Ahorcado'), skill: tk('Recuperación · ortografía'),
    description: tk('Adivina la palabra letra a letra con su significado como pista.'),
    min: 1, count: 5, filter: (item) => isSingleWord(item.word) && [...item.word].length >= 3, component: HangmanGame
  },
  {
    id: 'memory', icon: '🃏', title: tk('Memorama'), skill: tk('Significado'),
    description: tk('Empareja cada palabra con su significado.'),
    min: 3, count: 6, filter: (item) => Boolean(item.meaning), component: MemoryGame
  },
  {
    id: 'dictation', icon: '🎧', title: tk('Dictado'), skill: tk('Oído · ortografía'),
    description: tk('Escucha la palabra y escríbela sin errores.'),
    min: 1, count: 8, filter: () => true, component: DictationGame
  },
  {
    id: 'sentence', icon: '🧱', title: tk('Ordena la frase'), skill: tk('Gramática · contexto'),
    description: tk('Reconstruye frases reales con tus palabras.'),
    min: 1, count: 5, filter: (item) => isGoodSentence(item.example), component: SentenceGame
  }
];

/**
 * Fricción: juegos para usar el vocabulario de verdad (y la práctica guiada de siempre).
 * `statuses`: colores de la evaluación semanal, para priorizar lo que más cuesta.
 */
export default function FrictionView({
  vaultWords = [],
  lang,
  uiLang = 'es',
  statuses = {},
  onPlayWordAudio,
  onPlaySentenceAudio,
  onGameResult,
  onGoToVault
}) {
  const [activeGame, setActiveGame] = useState(null); // { id, entries, round }
  // Cada partida nueva lleva otro número: el juego se monta de cero.
  const [round, setRound] = useState(0);
  const back = () => setActiveGame(null);

  const game = GAMES.find((item) => item.id === activeGame?.id);
  if (game) {
    const Game = game.component;
    return (
      <Game
        key={activeGame.round}
        entries={activeGame.entries}
        statuses={statuses}
        lang={lang}
        uiLang={uiLang}
        onBack={back}
        onResult={(key, correct) => onGameResult?.(key, correct, game.id)}
        onPlayWord={onPlayWordAudio}
        onPlaySentence={onPlaySentenceAudio}
      />
    );
  }

  function start(item) {
    const entries = pickGameEntries(vaultWords, { count: item.count, statuses, filter: item.filter });
    setRound((value) => value + 1);
    setActiveGame({ id: item.id, entries, round: round + 1 });
  }

  return (
    <div className="app-view w-full h-full p-4 overflow-y-auto flex flex-col gap-4 bg-slate-950">
      <header className="rounded-2xl border border-amber-500/20 bg-gradient-to-r from-amber-500/10 via-purple-500/10 to-indigo-500/10 p-4">
        <h2 className="text-lg font-black text-white">⚡ {t('Fricción')}</h2>
        <p className="mt-1 text-xs text-slate-300">
          {t('Juega con tus palabras. Aquí no basta con reconocerlas: hay que recordarlas, escribirlas y usarlas. Las que más te cuestan salen primero.')}
        </p>
      </header>

      {vaultWords.length === 0 && (
        <section className="flex flex-col items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900 p-4 text-center">
          <p className="text-sm text-slate-300">{t('Añade palabras a tu bóveda para empezar a jugar.')}</p>
          {onGoToVault && <button type="button" onClick={onGoToVault} className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-black text-black">📦 {t('Ir a la bóveda')}</button>}
        </section>
      )}

      <div className="grid grid-cols-2 gap-3">
        {GAMES.map((item) => {
          const available = pickGameEntries(vaultWords, { count: Infinity, filter: item.filter }).length;
          const enabled = available >= item.min;
          return (
            <button
              key={item.id}
              type="button"
              disabled={!enabled}
              onClick={() => start(item)}
              className="flex flex-col gap-1.5 rounded-2xl border border-slate-800 bg-slate-900 p-3 text-left transition-colors hover:border-amber-400 disabled:opacity-50"
            >
              <span className="text-3xl">{item.icon}</span>
              <span className="text-sm font-black text-white">{t(item.title)}</span>
              <span className="text-[10px] font-bold uppercase tracking-wide text-indigo-300">{t(item.skill)}</span>
              <span className="text-[11px] leading-snug text-slate-400">
                {enabled ? t(item.description) : t(item.min === 1 ? 'Necesitas {min} palabra apta (tienes {available}).' : 'Necesitas {min} palabras aptas (tienes {available}).', { min: item.min, available })}
              </span>
            </button>
          );
        })}
      </div>

    </div>
  );
}

