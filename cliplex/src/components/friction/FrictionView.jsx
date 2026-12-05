export default function FrictionView({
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
  if (!word) return null;

  return (
    <div className="app-view w-full h-full p-4 overflow-y-auto flex flex-col gap-4 bg-slate-950">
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
