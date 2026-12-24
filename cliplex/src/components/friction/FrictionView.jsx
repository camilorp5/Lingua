import { useCallback, useRef, useState } from 'react';
import GameShell from './games/GameShell.jsx';
import useGameHistory from '../../hooks/useGameHistory.js';
import { isRecentlyPlayed } from '../../utils/games/gameHistory.js';
import WordSearchGame from './games/WordSearchGame.jsx';
import CrosswordGame from './games/CrosswordGame.jsx';
import HangmanGame from './games/HangmanGame.jsx';
import WordDecodeGame from './games/WordDecodeGame.jsx';
import MemoryGame from './games/MemoryGame.jsx';
import DictationGame from './games/DictationGame.jsx';
import SentenceGame from './games/SentenceGame.jsx';
import VerbsView from './verbs/VerbsView.jsx';
import StoryGame from './games/StoryGame.jsx';
import GuessWordGame from './games/GuessWordGame.jsx';
import LetterWheelGame from './games/LetterWheelGame.jsx';
import SentenceWriteGame from './games/SentenceWriteGame.jsx';
import { isBuilderWord } from '../../utils/games/wordBuilder.js';
import { enrichEntriesWithClues, hasClue, isSingleWord, pickGameEntries } from '../../utils/games/gameWords.js';
import { fetchWordClues } from '../../services/apiClient.js';
import { isGoodSentence } from '../../utils/games/miniGames.js';
import { isDecodeWord } from '../../utils/games/wordDecode.js';
import { t, tk } from '../../i18n/index.js';

// Juegos de Fricción. Todos usan las palabras de la bóveda del idioma (rojas y amarillas
// primero) y obligan a PRODUCIR o RECUPERAR la palabra, no solo a reconocerla.
// `min`: palabras aptas necesarias; `filter`: qué palabras sirven; `count`: cuántas se usan;
// `reportsShown`: el juego avisa de qué palabras han salido (no usa todas las que recibe);
// `needsClue`: el juego se basa en una pista de significado (se descartan palabras sin pista).
const GAMES = [
  {
    id: 'story', icon: '📖', title: tk('Completa la historia'), skill: tk('Contexto · escritura'),
    description: tk('Historias cortas con tus palabras: escribe las que faltan.'),
    min: 2, count: Infinity, filter: () => true, reportsShown: true, component: StoryGame
  },
  {
    id: 'guess', icon: '🕵️', title: tk('Adivina la palabra'), skill: tk('Recuperación · escritura'),
    description: tk('Pistas de difíciles a fáciles: cuantas menos uses, más puntos.'),
    min: 1, count: 5, filter: () => true, component: GuessWordGame
  },
  {
    id: 'wheel', icon: '🔗', title: tk('Une las letras'), skill: tk('Ortografía'),
    description: tk('Desliza el dedo por las letras para formar la palabra.'),
    min: 1, count: 5, filter: (item) => isBuilderWord(item.word), needsClue: true, component: LetterWheelGame
  },
  {
    id: 'write', icon: '✍️', title: tk('Tu frase'), skill: tk('Producción · IA'),
    description: tk('Escribe o dicta una frase con la palabra y la IA te dice si suena natural.'),
    min: 1, count: 5, filter: () => true, component: SentenceWriteGame
  },
  {
    id: 'crossword', icon: '✏️', title: tk('Crucigrama'), skill: tk('Escritura · memoria'),
    description: tk('Las pistas son los significados: escribe la palabra letra a letra.'),
    min: 3, count: 12, filter: (item) => isSingleWord(item.word) && [...item.word].length >= 3, needsClue: true, reportsShown: true, component: CrosswordGame
  },
  {
    id: 'wordsearch', icon: '🔤', title: tk('Sopa de letras'), skill: tk('Reconocimiento · ortografía'),
    description: tk('Encuentra cada palabra a partir de su significado.'),
    min: 3, count: 8, filter: (item) => isSingleWord(item.word) && [...item.word].length >= 3, needsClue: true, component: WordSearchGame
  },
  {
    id: 'decode', icon: '🧩', title: tk('Descifra la palabra'), skill: tk('Lógica · ortografía'),
    description: tk('Adivina tu palabra en 5 intentos: verde si la letra está en su sitio, amarilla si está en otra posición.'),
    min: 1, count: 5, filter: (item) => isDecodeWord(item.word), component: WordDecodeGame
  },
  {
    id: 'hangman', icon: '🪢', title: tk('Ahorcado'), skill: tk('Recuperación · ortografía'),
    description: tk('Adivina la palabra letra a letra con su significado como pista.'),
    min: 1, count: 5, filter: (item) => isSingleWord(item.word) && [...item.word].length >= 3, needsClue: true, component: HangmanGame
  },
  {
    id: 'memory', icon: '🃏', title: tk('Memorama'), skill: tk('Significado'),
    description: tk('Empareja cada palabra con su significado.'),
    min: 3, count: 6, filter: (item) => Boolean(item.meaning), needsClue: true, component: MemoryGame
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
 * `statuses`: colores de la evaluación semanal: lo que más cuesta vuelve antes.
 * Las palabras rotan entre partidas y juegos (useGameHistory) para no repetir siempre las mismas.
 */
export default function FrictionView({
  profileId,
  vaultWords = [],
  lang,
  uiLang = 'es',
  statuses = {},
  onPlayWordAudio,
  onPlaySentenceAudio,
  onGameResult,
  onAddWord,
  onGoToVault
}) {
  const [activeGame, setActiveGame] = useState(null); // { id, lang, entries, skipped, round, ... }
  // Cada partida nueva lleva otro número: el juego se monta de cero. Volver también lo cambia,
  // para descartar una partida que aún se estuviera preparando.
  const roundRef = useRef(0);
  const recordedRoundRef = useRef(0);
  const [showVerbs, setShowVerbs] = useState(false);
  const { getHistory, record } = useGameHistory(profileId);
  const [preparingId, setPreparingId] = useState(null);
  const back = () => {
    roundRef.current += 1;
    setPreparingId(null);
    setActiveGame(null);
  };
  // Juegos con `reportsShown`: se apuntan las palabras (e historias) que han salido, una vez por partida.
  const handleShown = useCallback((keys, storyIds) => {
    if (!activeGame || recordedRoundRef.current === activeGame.round) return;
    recordedRoundRef.current = activeGame.round;
    record(activeGame.lang, [...keys, ...activeGame.skipped], storyIds);
  }, [activeGame, record]);

  const game = GAMES.find((item) => item.id === activeGame?.id);
  if (showVerbs) {
    return (
      <VerbsView
        key={`${profileId}:${lang}`}
        profileId={profileId}
        lang={lang}
        vaultWords={vaultWords}
        onAddWord={onAddWord}
        onBack={() => setShowVerbs(false)}
        onResult={(verb, correct) => onGameResult?.(verb, correct, 'verbs')}
        onPlaySentence={onPlaySentenceAudio}
      />
    );
  }
  if (game && preparingId) {
    return (
      <GameShell icon={game.icon} title={t(game.title)} onBack={back}>
        <p role="status" className="p-6 text-center text-sm text-slate-300">{t('Preparando pistas…')}</p>
      </GameShell>
    );
  }
  if (game) {
    const Game = game.component;
    return (
      <Game
        key={activeGame.round}
        entries={activeGame.entries}
        statuses={statuses}
        lang={lang}
        uiLang={uiLang}
        recentKeys={activeGame.recentKeys}
        recentStoryIds={activeGame.recentStoryIds}
        onShown={game.reportsShown ? handleShown : undefined}
        onBack={back}
        // «Nueva» y «Jugar otra vez»: otra partida con otras palabras.
        onNewGame={() => start(game)}
        onResult={(key, correct) => onGameResult?.(key, correct, game.id)}
        onPlayWord={onPlayWordAudio}
        onPlaySentence={onPlaySentenceAudio}
      />
    );
  }

  // Palabras de la partida. En los juegos de pista, las palabras sin significado ni ejemplo
  // se completan con las pistas de IA; las que siguen sin pista útil se cambian por otras.
  // `skipped`: palabras descartadas por no tener pista; también rotan, para no reintentarlas siempre.
  async function prepareEntries(item, history) {
    const ordered = pickGameEntries(vaultWords, { count: Infinity, statuses, history, filter: item.filter, uiLang });
    const chosen = ordered.slice(0, item.count);
    if (!item.needsClue) return { entries: chosen, skipped: [] };
    const enriched = await enrichEntriesWithClues(chosen, { lang, fetchClues: fetchWordClues });
    const withClue = enriched.filter(hasClue);
    const spare = ordered.slice(item.count).filter(hasClue);
    const result = [...withClue, ...spare].slice(0, item.count);
    if (result.length < item.min) return { entries: enriched, skipped: [] };
    return { entries: result, skipped: enriched.filter((entry) => !hasClue(entry)).map((entry) => entry.key) };
  }

  async function start(item) {
    if (preparingId) return;
    setPreparingId(item.id);
    roundRef.current += 1;
    const round = roundRef.current;
    const history = getHistory(lang);
    try {
      const { entries, skipped } = await prepareEntries(item, history);
      if (roundRef.current !== round) return;
      if (!item.reportsShown) record(lang, [...entries.map((entry) => entry.key), ...skipped]);
      setActiveGame({
        id: item.id,
        lang,
        entries,
        skipped,
        round,
        recentKeys: entries.filter((entry) => isRecentlyPlayed(history, entry.key)).map((entry) => entry.key),
        recentStoryIds: history.stories
      });
    } finally {
      if (roundRef.current === round) setPreparingId(null);
    }
  }

  return (
    <div className="app-view w-full h-full p-4 overflow-y-auto flex flex-col gap-4 bg-slate-950">
      <header className="rounded-2xl border border-amber-500/20 bg-gradient-to-r from-amber-500/10 via-purple-500/10 to-indigo-500/10 p-4">
        <h2 className="text-lg font-black text-white">⚡ {t('Fricción')}</h2>
        <p className="mt-1 text-xs text-slate-300">
          {t('Juega con tus palabras. Aquí no basta con reconocerlas: hay que recordarlas, escribirlas y usarlas. Van rotando para que siempre veas distintas, y las que más te cuestan vuelven antes.')}
        </p>
      </header>

      {vaultWords.length === 0 && (
        <section className="flex flex-col items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900 p-4 text-center">
          <p className="text-sm text-slate-300">{t('Añade palabras a tu bóveda para empezar a jugar.')}</p>
          {onGoToVault && <button type="button" onClick={onGoToVault} className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-black text-black">📦 {t('Ir a la bóveda')}</button>}
        </section>
      )}

      {/* Aparte de los juegos: también sirve con la bóveda vacía (se pueden añadir verbos). */}
      <button
        type="button"
        disabled={Boolean(preparingId)}
        onClick={() => setShowVerbs(true)}
        className="flex items-center gap-3 rounded-2xl border border-indigo-500/40 bg-indigo-500/10 p-4 text-left transition-colors hover:border-amber-400 disabled:opacity-50"
      >
        <span className="text-3xl">🔁</span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-black text-white">{t('Verbos')}</span>
          <span className="text-[10px] font-bold uppercase tracking-wide text-indigo-300">{t('Conjugación · repaso espaciado')}</span>
          <span className="text-[11px] leading-snug text-slate-400">{t('Tus verbos en presente, pasado, futuro y los tiempos que más se usan.')}</span>
        </span>
        <span aria-hidden="true" className="text-slate-400">→</span>
      </button>

      <div className="grid grid-cols-2 gap-3">
        {GAMES.map((item) => {
          const available = pickGameEntries(vaultWords, { count: Infinity, filter: item.filter }).length;
          const enabled = available >= item.min;
          return (
            <button
              key={item.id}
              type="button"
              disabled={!enabled || Boolean(preparingId)}
              onClick={() => start(item)}
              className="flex flex-col gap-1.5 rounded-2xl border border-slate-800 bg-slate-900 p-3 text-left transition-colors hover:border-amber-400 disabled:opacity-50"
            >
              <span className="text-3xl">{item.icon}</span>
              <span className="text-sm font-black text-white">{t(item.title)}</span>
              <span className="text-[10px] font-bold uppercase tracking-wide text-indigo-300">{t(item.skill)}</span>
              <span className="text-[11px] leading-snug text-slate-400">
                {preparingId === item.id ? t('Preparando pistas…') : enabled ? t(item.description) : t(item.min === 1 ? 'Necesitas {min} palabra apta (tienes {available}).' : 'Necesitas {min} palabras aptas (tienes {available}).', { min: item.min, available })}
              </span>
            </button>
          );
        })}
      </div>

    </div>
  );
}

