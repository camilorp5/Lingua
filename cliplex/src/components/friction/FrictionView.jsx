import { useState } from 'react';
import WordSearchGame from './games/WordSearchGame.jsx';
import CrosswordGame from './games/CrosswordGame.jsx';
import HangmanGame from './games/HangmanGame.jsx';
import MemoryGame from './games/MemoryGame.jsx';
import DictationGame from './games/DictationGame.jsx';
import SentenceGame from './games/SentenceGame.jsx';
import { isSingleWord, pickGameEntries } from '../../utils/games/gameWords.js';
import { isGoodSentence } from '../../utils/games/miniGames.js';

// Juegos de Fricción. Todos usan las palabras de la bóveda del idioma (rojas y amarillas
// primero) y obligan a PRODUCIR o RECUPERAR la palabra, no solo a reconocerla.
// `min`: palabras aptas necesarias; `filter`: qué palabras sirven; `count`: cuántas se usan.
const GAMES = [
  {
    id: 'crossword', icon: '✏️', title: 'Crucigrama', skill: 'Escritura · memoria',
    description: 'Las pistas son los significados: escribe la palabra letra a letra.',
    min: 3, count: 12, filter: (item) => isSingleWord(item.word) && [...item.word].length >= 3, component: CrosswordGame
  },
  {
    id: 'wordsearch', icon: '🔤', title: 'Sopa de letras', skill: 'Reconocimiento · ortografía',
    description: 'Encuentra cada palabra a partir de su significado.',
    min: 3, count: 8, filter: (item) => isSingleWord(item.word) && [...item.word].length >= 3, component: WordSearchGame
  },
  {
    id: 'hangman', icon: '🪢', title: 'Ahorcado', skill: 'Recuperación · ortografía',
    description: 'Adivina la palabra letra a letra con su significado como pista.',
    min: 1, count: 5, filter: (item) => isSingleWord(item.word) && [...item.word].length >= 3, component: HangmanGame
  },
  {
    id: 'memory', icon: '🃏', title: 'Memorama', skill: 'Significado',
    description: 'Empareja cada palabra con su significado.',
    min: 3, count: 6, filter: (item) => Boolean(item.meaning), component: MemoryGame
  },
  {
    id: 'dictation', icon: '🎧', title: 'Dictado', skill: 'Oído · ortografía',
    description: 'Escucha la palabra y escríbela sin errores.',
    min: 1, count: 8, filter: () => true, component: DictationGame
  },
  {
    id: 'sentence', icon: '🧱', title: 'Ordena la frase', skill: 'Gramática · contexto',
    description: 'Reconstruye frases reales con tus palabras.',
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
  statuses = {},
  onPlayWordAudio,
  onPlaySentenceAudio,
  onGameResult,
  onGoToVault,
  ...guidedProps
}) {
  const [activeGame, setActiveGame] = useState(null); // { id, entries, round }
  // Cada partida nueva lleva otro número: el juego se monta de cero.
  const [round, setRound] = useState(0);
  const back = () => setActiveGame(null);

  if (activeGame?.id === 'guided') return <GuidedPractice {...guidedProps} onBack={back} />;
  const game = GAMES.find((item) => item.id === activeGame?.id);
  if (game) {
    const Game = game.component;
    return (
      <Game
        key={activeGame.round}
        entries={activeGame.entries}
        lang={lang}
        onBack={back}
        onResult={onGameResult}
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
        <h2 className="text-lg font-black text-white">⚡ Fricción</h2>
        <p className="mt-1 text-xs text-slate-300">
          Juega con tus palabras. Aquí no basta con reconocerlas: hay que recordarlas, escribirlas y usarlas.
          Las que más te cuestan salen primero.
        </p>
      </header>

      {vaultWords.length === 0 && (
        <section className="flex flex-col items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900 p-4 text-center">
          <p className="text-sm text-slate-300">Añade palabras a tu bóveda para empezar a jugar.</p>
          {onGoToVault && <button type="button" onClick={onGoToVault} className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-black text-black">📦 Ir a la bóveda</button>}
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
              <span className="text-sm font-black text-white">{item.title}</span>
              <span className="text-[10px] font-bold uppercase tracking-wide text-indigo-300">{item.skill}</span>
              <span className="text-[11px] leading-snug text-slate-400">
                {enabled ? item.description : `Necesitas ${item.min} ${item.min === 1 ? 'palabra apta' : 'palabras aptas'} (tienes ${available}).`}
              </span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => setActiveGame({ id: 'guided' })}
        className="flex items-center gap-3 rounded-2xl border border-purple-500/30 bg-slate-900 p-4 text-left hover:border-purple-400"
      >
        <span className="text-3xl">🎙️</span>
        <span>
          <span className="block text-sm font-black text-white">Práctica guiada</span>
          <span className="block text-[11px] text-slate-400">Escucha un ejemplo, pronuncia la palabra y escribe tu propia frase corregida con IA.</span>
        </span>
      </button>
    </div>
  );
}

function GuidedPractice({
  onBack,
  word,
  wordOptions,
  exampleSentence,
  onWordChange,
  onPlaySentence,
  onPlayWord,
  translations,
  clozeInput,
  clozeFeedback,
  onVoiceInput,
  isListeningSpeech,
  userSentence,
  onUserSentence,
  onEvaluate,
  isEvaluating,
  evaluation,
  speechError,
  evaluationError
}) {
  if (!word) {
    return (
      <div className="app-view w-full h-full p-4 flex flex-col gap-4 bg-slate-950">
        <button type="button" onClick={onBack} className="self-start rounded-full bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200">← Fricción</button>
        <p className="text-sm text-slate-400">Añade palabras a tu bóveda para practicarlas.</p>
      </div>
    );
  }

  return (
    <div className="app-view w-full h-full p-4 overflow-y-auto flex flex-col gap-4 bg-slate-950">
      <button type="button" onClick={onBack} className="self-start rounded-full bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200">← Fricción</button>
      <header className="bg-gradient-to-r from-amber-500/10 via-purple-500/10 to-indigo-500/10 border border-amber-500/20 rounded-2xl p-4">
        <span className="text-[10px] font-bold tracking-widest text-amber-400 uppercase bg-amber-950 px-2.5 py-0.5 rounded-full border border-amber-500/30">
          {translations.step2Tag}
        </span>
        <label className="mt-3 flex flex-col gap-1.5 text-xs font-semibold text-slate-300">
          Palabra para practicar
          <select
            value={word.word}
            onChange={(event) => onWordChange(event.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white"
          >
            {wordOptions.map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        </label>
      </header>

      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-slate-200">1. Ejemplo en contexto</h2>
          <button
            type="button"
            onClick={onPlaySentence}
            aria-label="Escuchar frase completa"
            className="shrink-0 rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950"
          >
            ▶ Escuchar frase
          </button>
        </div>
        <p className="rounded-xl border border-slate-800 bg-slate-950 p-4 text-center text-sm font-medium leading-relaxed text-white">
          “{exampleSentence}”
        </p>
      </section>

      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col items-center gap-3 text-center">
        <h2 className="self-start text-sm font-bold text-slate-200">2. Practica la pronunciación</h2>
        <button
          type="button"
          onClick={onPlayWord}
          aria-label={`Escuchar pronunciación de ${word.word}`}
          className="my-1 min-h-20 max-w-full break-words px-4 text-4xl font-black text-amber-300"
        >
          {word.word}
        </button>
        <button
          type="button"
          onClick={onVoiceInput}
          aria-pressed={isListeningSpeech}
          className={`rounded-xl border px-4 py-2.5 text-xs font-bold ${
            isListeningSpeech
              ? 'border-red-500 bg-red-500/20 text-red-300'
              : 'border-slate-700 bg-slate-800 text-slate-100'
          }`}
        >
          {isListeningSpeech ? '🎙️ Escuchando…' : '🎙️ Pronunciar palabra'}
        </button>
        {clozeInput && <p className="text-xs text-slate-400">Detectado: “{clozeInput}”</p>}
        {clozeFeedback && (
          <div className={`w-full rounded-xl border p-3 text-xs font-bold ${
            clozeFeedback === 'correct'
              ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-300'
              : 'border-rose-500/40 bg-rose-950/60 text-rose-300'
          }`}>
            {clozeFeedback === 'correct' ? `✅ ${translations.correct}` : `❌ ${translations.tryAgain}`}
          </div>
        )}
        {speechError && <p role="alert" className="text-xs text-rose-300">{speechError}</p>}
      </section>

      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3">
        <h2 className="text-sm font-bold text-slate-200">3. Escribe una frase con “{word.word}”</h2>
        <textarea
          value={userSentence}
          onChange={(event) => onUserSentence(event.target.value)}
          placeholder={translations.sentencePlaceholder}
          rows={3}
          className="w-full resize-y rounded-xl border border-slate-800 bg-slate-950 p-3 text-sm text-white"
        />
        <button
          type="button"
          onClick={onEvaluate}
          disabled={isEvaluating || !userSentence.trim()}
          className="w-full rounded-xl bg-gradient-to-r from-purple-500 to-indigo-600 py-2.5 text-xs font-bold text-white disabled:opacity-50"
        >
          {isEvaluating ? '⏳ Corrigiendo…' : '✨ Corregir frase'}
        </button>
        {evaluationError && <p role="alert" className="text-xs text-rose-300">{evaluationError}</p>}
        {evaluation && (
          <div className="flex flex-col gap-2 rounded-xl border border-purple-500/30 bg-slate-950 p-3 text-xs">
            <p className="font-bold text-purple-300">{translations.aiScore}: {evaluation.score}%</p>
            <p className="text-slate-300"><strong>{translations.aiFeedback}</strong> {evaluation.feedback}</p>
            <p className="text-slate-300"><strong>{translations.aiAlternative}</strong> <em className="text-amber-300">“{evaluation.alternative}”</em></p>
          </div>
        )}
      </section>
    </div>
  );
}
