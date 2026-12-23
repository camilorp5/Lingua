import { useMemo, useState } from 'react';
import useAvailableWords from '../../hooks/useAvailableWords.js';
import { getUiLocale, t, tk } from '../../i18n/index.js';

// Color de la última evaluación semanal. Un verde solo es «dominada» tras meses de racha.
const STATUS_BADGES = {
  mastered: { label: tk('🟢 Dominada'), title: tk('La recuerdas y la usas desde hace meses. Sigue repasándose de vez en cuando.'), className: 'bg-emerald-500/15 text-emerald-300' },
  green: { label: tk('🟢 En consolidación'), title: tk('La acertaste; falta comprobar que la sigues recordando con los meses. Sale algo menos en el feed.'), className: 'bg-emerald-500/10 text-emerald-300' },
  yellow: { label: tk('🟡 Casi'), title: tk('Aparece menos en el feed'), className: 'bg-amber-500/15 text-amber-300' },
  red: { label: tk('🔴 Repasar'), title: tk('Aparece más en el feed'), className: 'bg-rose-500/15 text-rose-300' }
};

/**
 * Bóveda: las palabras que el usuario quiere aprender. Todas entran solas en el feed (las verdes,
 * con menos clips). Debajo, las palabras disponibles (con videos ya guardados): se eligen y se añaden
 * a la bóveda con un botón.
 */
export default function VaultView({
  words,
  language,
  targetLang,
  uiLang,
  translations,
  onAdd,
  onRemove,
  onGoToFeed,
  // Ver todos los videos de una palabra (guardada o disponible).
  onWatchWord,
  wordStatuses = {},
  wordLevels = {}
}) {
  const [newWord, setNewWord] = useState('');
  const [selected, setSelected] = useState([]); // palabras disponibles elegidas
  const [justAdded, setJustAdded] = useState(0);
  // Palabras con videos ya guardados en el servidor que aún no están en la bóveda.
  const { words: cachedWords, isLoading: isLoadingAvailable, error: availableError } = useAvailableWords(targetLang);
  const availableWords = useMemo(() => {
    const saved = new Set(words.map((word) => word.word.toLowerCase()));
    return cachedWords.filter((item) => !saved.has(item.word.toLowerCase()));
  }, [cachedWords, words]);
  // Solo cuentan las elegidas que siguen disponibles (no las que ya se añadieron).
  const selectedAvailable = availableWords.filter((item) => selected.includes(item.word.toLowerCase()));
  const allSelected = availableWords.length > 0 && selectedAvailable.length === availableWords.length;
  const restingCount = words.filter((word) => wordStatuses[word.word.toLocaleLowerCase()] === 'green').length;

  function addWord(event) {
    event.preventDefault();
    const word = newWord.trim();
    if (!word) return;
    onAdd({ word, phonetic: '', dictionaryMeaning: {} }, targetLang);
    setNewWord('');
    setJustAdded(1);
  }

  function toggle(word) {
    const key = word.toLowerCase();
    setSelected((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]));
  }

  function toggleAll() {
    setSelected(allSelected ? [] : availableWords.map((item) => item.word.toLowerCase()));
  }

  function addSelected() {
    selectedAvailable.forEach((item) => onAdd({ word: item.word, phonetic: '', dictionaryMeaning: {} }, targetLang));
    setJustAdded(selectedAvailable.length);
    setSelected([]);
  }

  return (
    <div className="app-view w-full h-full p-4 overflow-y-auto flex flex-col gap-4 bg-slate-950">
      <header className="flex justify-between items-center border-b border-slate-800 pb-3">
        <div>
          <h2 className="text-lg font-black text-white">{translations.vault}</h2>
          <p className="text-xs text-slate-400">
            {t(words.length === 1 ? '{count} palabra · todas salen en tu feed' : '{count} palabras · todas salen en tu feed', { count: words.length })}
            {restingCount > 0 ? ` (🟢 ${t('{count} en verde', { count: restingCount })})` : ''}
          </p>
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
          placeholder={t('Añadir una palabra')}
          aria-label={t('Nueva palabra')}
          className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white placeholder:text-slate-500"
        />
        <button
          type="submit"
          disabled={!newWord.trim()}
          className="rounded-xl bg-amber-400 px-3 py-2 text-xs font-bold text-black disabled:opacity-50"
        >
          {t('Añadir')}
        </button>
      </form>

      {justAdded > 0 && (
        <div role="status" className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2">
          <p className="flex-1 text-xs text-emerald-200">
            ✓ {t(justAdded === 1 ? 'Añadida a tu bóveda. Sus videos ya entran en tu feed.' : '{count} añadidas a tu bóveda. Sus videos ya entran en tu feed.', { count: justAdded })}
          </p>
          {onGoToFeed && (
            <button type="button" onClick={onGoToFeed} className="shrink-0 rounded-lg bg-purple-500 px-2.5 py-1 text-[11px] font-black text-white">
              ▶ {t('Ver videos')}
            </button>
          )}
          <button type="button" onClick={() => setJustAdded(0)} aria-label={t('Cerrar')} className="shrink-0 px-1 text-emerald-300">✕</button>
        </div>
      )}

      {words.length === 0 ? (
        <div className="text-center py-8 text-slate-500 text-xs flex flex-col items-center gap-2">
          <span className="text-3xl">📦</span>
          <p className="max-w-[240px]">{t('Tu bóveda está vacía. Elige abajo entre las palabras disponibles o toca cualquier palabra en los videos.')}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {words.map((word) => {
            const wordKey = word.word.toLocaleLowerCase();
            const status = wordStatuses[wordKey];
            const badge = STATUS_BADGES[status === 'green' && wordLevels?.[wordKey] === 'mastered' ? 'mastered' : status];
            return (
              <article key={`${word.word}-${word.savedAt}`} className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex justify-between items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-amber-300">{word.word}</h3>
                    {badge && (
                      <span title={t(badge.title)} className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${badge.className}`}>
                        {t(badge.label)}
                      </span>
                    )}
                    <span className="text-xs font-mono text-slate-400">{word.phonetic}</span>
                  </div>
                  <p className="text-xs text-slate-300 mt-1">
                    {word.dictionaryMeaning?.[uiLang] || word.dictionaryMeaning?.es || word.slangContext}
                  </p>
                  {word.nextReviewDate && (
                    <p className="text-[10px] text-slate-500 mt-1">
                      {t('Próximo repaso:')} {new Date(word.nextReviewDate).toLocaleDateString(getUiLocale())}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onWatchWord(word.word)}
                  aria-label={t('Ver videos de {word}', { word: word.word })}
                  className="shrink-0 rounded-xl bg-purple-500 px-3 py-2 text-xs font-black text-white hover:bg-purple-400"
                >
                  ▶ {t('Ver videos')}
                </button>
                <button
                  type="button"
                  onClick={() => onRemove(word)}
                  aria-label={t('Quitar {word} de la bóveda', { word: word.word })}
                  className="shrink-0 px-2 text-slate-400"
                >
                  ✕
                </button>
              </article>
            );
          })}
        </div>
      )}

      {/* Palabras con videos ya guardados que aún no están en la bóveda: se eligen y se añaden. */}
      <section className="flex flex-col gap-3 border-t border-slate-800 pt-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-white">{t('Palabras disponibles')}</h3>
            <p className="text-xs text-slate-400">
              {isLoadingAvailable
                ? t('Cargando…')
                : t('Elige las que quieras aprender y añádelas a tu bóveda.')}
            </p>
          </div>
          {availableWords.length > 1 && (
            <button
              type="button"
              onClick={toggleAll}
              aria-pressed={allSelected}
              className="shrink-0 rounded-xl border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-200 transition-colors hover:border-amber-400 hover:text-amber-300"
            >
              {allSelected ? `✕ ${t('Ninguna')}` : `☑️ ${t('Todas')}`}
            </button>
          )}
        </div>
        {availableError && <p className="text-xs text-rose-300">{availableError}</p>}
        {!isLoadingAvailable && !availableError && availableWords.length === 0 && (
          <p className="text-xs text-slate-500">
            {cachedWords.length > 0
              ? t('Todas las palabras disponibles ya están en tu bóveda.')
              : t('Todavía no hay palabras con videos guardados en este idioma.')}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {availableWords.map((item) => {
            const isOn = selected.includes(item.word.toLowerCase());
            return (
              <div
                key={item.word}
                className={`flex items-stretch overflow-hidden rounded-full border text-sm font-bold transition-colors ${
                  isOn
                    ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                    : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggle(item.word)}
                  aria-pressed={isOn}
                  className="flex items-center gap-1.5 py-1.5 pl-3 pr-2"
                >
                  <span>{isOn ? '✓' : '＋'}</span>
                  <span>{item.word}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onWatchWord(item.word)}
                  aria-label={t('Ver videos de {word}', { word: item.word })}
                  title={t('Ver videos de {word}', { word: item.word })}
                  className="border-l border-slate-700 py-1.5 pl-2 pr-3 text-[11px] text-purple-300 hover:bg-purple-500/20"
                >
                  ▶ {item.clips}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {selectedAvailable.length > 0 && (
        <button
          type="button"
          onClick={addSelected}
          className="sticky bottom-0 rounded-2xl bg-amber-400 py-3 text-sm font-black text-black shadow-lg"
        >
          ➕ {t('Añadir {count} a mi bóveda', { count: selectedAvailable.length })}
        </button>
      )}
    </div>
  );
}
