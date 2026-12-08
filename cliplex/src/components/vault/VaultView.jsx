import { useMemo, useState } from 'react';
import useAvailableWords from '../../hooks/useAvailableWords.js';

// Color de la última evaluación semanal.
const STATUS_BADGES = {
  green: { label: '🟢 Dominada', title: 'Descansa: sin videos ni flashcards hasta volver a la prueba', className: 'bg-emerald-500/15 text-emerald-300' },
  yellow: { label: '🟡 Casi', title: 'Aparece menos en el feed', className: 'bg-amber-500/15 text-amber-300' },
  red: { label: '🔴 Repasar', title: 'Aparece más en el feed', className: 'bg-rose-500/15 text-rose-300' }
};

export default function VaultView({
  words,
  language,
  targetLang,
  uiLang,
  translations,
  onAdd,
  onSearchAndMix,
  isSearching,
  onRemove,
  wordStatuses = {}
}) {
  const [newWord, setNewWord] = useState('');
  const [selectedWords, setSelectedWords] = useState([]);
  // Palabras con videos ya guardados en el servidor que aún no están en la bóveda.
  const { words: cachedWords, isLoading: isLoadingAvailable, error: availableError } = useAvailableWords(targetLang);
  const availableWords = useMemo(() => {
    const saved = new Set(words.map((word) => word.word.toLowerCase()));
    return cachedWords.filter((item) => !saved.has(item.word.toLowerCase()));
  }, [cachedWords, words]);

  function addWord(event) {
    event.preventDefault();
    const word = newWord.trim();
    if (!word) return;
    onAdd({ word, phonetic: '', dictionaryMeaning: {} }, targetLang);
    setSelectedWords((current) => (
      current.some((selected) => selected.toLowerCase() === word.toLowerCase())
        ? current
        : [word, ...current]
    ));
    setNewWord('');
  }

  function toggleSelectedWord(word) {
    setSelectedWords((current) => (
      current.some((selected) => selected.toLowerCase() === word.toLowerCase())
        ? current.filter((selected) => selected.toLowerCase() !== word.toLowerCase())
        : [...current, word]
    ));
  }

  const isSelected = (word) => selectedWords.some((selected) => selected.toLowerCase() === word.toLowerCase());
  const allSelected = words.length > 0 && words.every((word) => isSelected(word.word));
  const selectedSavedCount = words.filter((word) => isSelected(word.word)).length;
  const selectedAvailableCount = availableWords.filter((item) => isSelected(item.word)).length;
  const allAvailableSelected = availableWords.length > 0 && selectedAvailableCount === availableWords.length;

  // Selecciona todas las palabras de la bóveda (o quita la selección si ya estaban todas).
  // Solo cambia las palabras de su sección; la selección de la otra se conserva.
  function setSectionSelection(sectionWords, selected) {
    const section = new Set(sectionWords.map((word) => word.toLowerCase()));
    setSelectedWords((current) => {
      const others = current.filter((word) => !section.has(word.toLowerCase()));
      return selected ? [...others, ...sectionWords] : others;
    });
  }

  function toggleSelectAll() {
    setSectionSelection(words.map((word) => word.word), !allSelected);
  }

  function toggleSelectAllAvailable() {
    setSectionSelection(availableWords.map((item) => item.word), !allAvailableSelected);
  }

  return (
    <div className="app-view w-full h-full p-4 overflow-y-auto flex flex-col gap-4 bg-slate-950">
      <header className="flex justify-between items-center border-b border-slate-800 pb-3">
        <div>
          <h2 className="text-lg font-black text-white">{translations.vault}</h2>
          <p className="text-xs text-slate-400">{words.length} palabras guardadas</p>
        </div>
        {/* Idioma de la bóveda: el idioma destino elegido en el menú general de la app. */}
        {language && (
          <span className="shrink-0 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-slate-300">
            {language.flag} {language.name}
          </span>
        )}
      </header>

      <form onSubmit={addWord} className="flex gap-2">
        <input
          value={newWord}
          onChange={(event) => setNewWord(event.target.value)}
          placeholder="Añadir una palabra"
          aria-label="Nueva palabra"
          className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white placeholder:text-slate-500"
        />
        <button
          type="submit"
          disabled={!newWord.trim()}
          className="rounded-xl bg-amber-400 px-3 py-2 text-xs font-bold text-black disabled:opacity-50"
        >
          Añadir
        </button>
      </form>

      {words.length === 0 ? (
        <div className="text-center py-12 text-slate-500 text-xs flex flex-col items-center gap-2">
          <span className="text-3xl">📦</span>
          <p className="max-w-[200px]">{translations.emptyVault}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-400">
              {selectedSavedCount} de {words.length} seleccionadas
            </span>
            <button
              type="button"
              onClick={toggleSelectAll}
              aria-pressed={allSelected}
              className="rounded-xl border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-200 transition-colors hover:border-amber-400 hover:text-amber-300"
            >
              {allSelected ? '✕ Quitar selección' : '☑️ Seleccionar todas'}
            </button>
          </div>
          {words.map((word) => (
            <article key={`${word.word}-${word.savedAt}`} className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-wrap justify-between items-center gap-3">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <input
                  type="checkbox"
                  checked={isSelected(word.word)}
                  onChange={() => toggleSelectedWord(word.word)}
                  aria-label={`Buscar clips para ${word.word}`}
                  className="mt-1 accent-amber-400"
                />
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-amber-300">{word.word}</h3>
                    {STATUS_BADGES[wordStatuses[word.word.toLocaleLowerCase()]] && (
                      <span
                        title={STATUS_BADGES[wordStatuses[word.word.toLocaleLowerCase()]].title}
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${STATUS_BADGES[wordStatuses[word.word.toLocaleLowerCase()]].className}`}
                      >
                        {STATUS_BADGES[wordStatuses[word.word.toLocaleLowerCase()]].label}
                      </span>
                    )}
                    <span className="text-xs font-mono text-slate-400">{word.phonetic}</span>
                  </div>
                  <p className="text-xs text-slate-300 mt-1">
                    {word.dictionaryMeaning?.[uiLang] || word.dictionaryMeaning?.es || word.slangContext}
                  </p>
                  {word.nextReviewDate && (
                    <p className="text-[10px] text-slate-500 mt-1">
                      Próximo repaso: {new Date(word.nextReviewDate).toLocaleDateString()}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedWords((current) => current.filter(
                      (selected) => selected.toLowerCase() !== word.word.toLowerCase()
                    ));
                    onRemove(word);
                  }}
                  aria-label={`Remove ${word.word}`}
                  className="text-slate-400 px-2"
                >
                  ✕
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Palabras con videos ya en caché: se ofrecen sin seleccionar y sin guardarlas en la bóveda. */}
      <section className="flex flex-col gap-3 border-t border-slate-800 pt-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-white">Palabras disponibles</h3>
            <p className="text-xs text-slate-400">
              {isLoadingAvailable
                ? 'Cargando…'
                : `${selectedAvailableCount} de ${availableWords.length} seleccionadas · ya tienen videos`}
            </p>
          </div>
          {availableWords.length > 0 && (
            <button
              type="button"
              onClick={toggleSelectAllAvailable}
              aria-pressed={allAvailableSelected}
              className="shrink-0 rounded-xl border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-200 transition-colors hover:border-amber-400 hover:text-amber-300"
            >
              {allAvailableSelected ? '✕ Quitar selección' : '☑️ Seleccionar todas'}
            </button>
          )}
        </div>
        {availableError && <p className="text-xs text-rose-300">{availableError}</p>}
        {!isLoadingAvailable && !availableError && availableWords.length === 0 && (
          <p className="text-xs text-slate-500">
            {cachedWords.length > 0
              ? 'Todas las palabras con videos ya están en tu bóveda.'
              : 'Todavía no hay palabras con videos guardados en este idioma.'}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {availableWords.map((item) => {
            const selected = isSelected(item.word);
            return (
              <button
                key={item.word}
                type="button"
                onClick={() => toggleSelectedWord(item.word)}
                aria-pressed={selected}
                title={`${item.clips} videos`}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-bold transition-colors ${
                  selected
                    ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                    : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500'
                }`}
              >
                <span>{selected ? '✓' : '＋'}</span>
                <span>{item.word}</span>
                <span className="text-[10px] font-normal text-slate-400">🎬 {item.clips}</span>
              </button>
            );
          })}
        </div>
      </section>
      <button
        type="button"
        onClick={() => onSearchAndMix(targetLang, selectedWords)}
        disabled={isSearching || selectedWords.length === 0}
        className="sticky bottom-0 rounded-2xl bg-purple-500 py-3 text-sm font-black text-white shadow-lg disabled:opacity-50"
      >
        Ver videos ({selectedWords.length})
      </button>
    </div>
  );
}
