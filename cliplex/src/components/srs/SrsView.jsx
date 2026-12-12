import { useState } from 'react';
import FlashcardEditor from './FlashcardEditor.jsx';
import useWordImage from '../../hooks/useWordImage.js';
import { getCardContent, getWordKey } from '../../utils/flashcards.js';
import { t } from '../../i18n/index.js';

// Las palabras en verde siguen saliendo, pero con menos peso que las demás (repaso de
// mantenimiento): así no se olvidan con los meses.
const LESS_FREQUENT_WEIGHT = 0.35;

function pickRandomKey(words, excludeKey, lessFrequentKeys) {
  const candidates = words.length > 1
    ? words.filter((word) => getWordKey(word) !== excludeKey)
    : words;
  if (!candidates.length) return null;
  const weights = candidates.map((word) => (lessFrequentKeys?.has(getWordKey(word)) ? LESS_FREQUENT_WEIGHT : 1));
  let roll = Math.random() * weights.reduce((sum, weight) => sum + weight, 0);
  for (let index = 0; index < candidates.length; index += 1) {
    roll -= weights[index];
    if (roll <= 0) return getWordKey(candidates[index]);
  }
  return getWordKey(candidates[candidates.length - 1]);
}

// Imagen de referencia de la palabra: se ve en las dos caras para ayudar a recordarla.
function CardImage({ image, borderClass }) {
  if (!image) return null;
  return (
    <img
      src={image.src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={(event) => { event.currentTarget.style.display = 'none'; }}
      className={`aspect-square h-[clamp(2.5rem,18cqh,8rem)] shrink-0 rounded-xl border object-cover ${borderClass}`}
    />
  );
}

function Flashcard({ content, status, flipped, onFlip, onSpeak, onRetry, image }) {
  const faceClass = 'srs-face absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-3xl border p-6 text-center [backface-visibility:hidden]';

  // Alto +30 % respecto al original (8.5rem, 38cqh, 20rem); el ancho no cambia.
  return (
    <div className="relative h-[clamp(11.05rem,49.4cqh,26rem)] w-full shrink-0 [perspective:1200px]">
      <button
        type="button"
        onClick={onFlip}
        aria-label={flipped ? t('Ver la palabra') : t('Dar la vuelta a la tarjeta')}
        aria-pressed={flipped}
        className={`relative h-full w-full rounded-3xl transition-transform duration-500 [transform-style:preserve-3d] focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
          flipped ? '[transform:rotateY(180deg)]' : ''
        }`}
      >
        <div className={`${faceClass} border-amber-500/30 bg-gradient-to-br from-slate-900 to-slate-950`}>
          <CardImage image={image} borderClass="border-amber-500/30" />
          <span className="text-[10px] font-bold uppercase tracking-widest text-amber-400">{t('Palabra')}</span>
          <p className="break-words text-[clamp(1.5rem,5cqh,1.875rem)] font-black text-white">{content.front}</p>
          <span className="text-[11px] text-slate-500">{t('Toca para ver el significado')}</span>
        </div>
        <div className={`${faceClass} border-indigo-500/30 bg-gradient-to-br from-indigo-950 to-slate-950 [transform:rotateY(180deg)]`}>
          <CardImage image={image} borderClass="border-indigo-500/30" />
          <span className="text-[10px] font-bold uppercase tracking-widest text-indigo-300">{t('Significado')}</span>
          <p className={`break-words text-lg font-bold ${content.meaning ? 'text-white' : 'italic text-slate-500'}`}>
            {content.meaning || {
              generating: `✨ ${t('Generando significado…')}`,
              unknown: t('La IA no conoce esta palabra: edita la tarjeta para escribir su significado')
            }[status] || t('Sin significado todavía')}
          </p>
          <div className="w-full border-t border-indigo-500/20 pt-3">
            <span className="text-[10px] font-bold uppercase tracking-widest text-indigo-300">{t('Ejemplo')}</span>
            <p className={`mt-1 break-words text-sm italic ${content.example ? 'text-slate-200' : 'text-slate-500'}`}>
              {content.example ? `“${content.example}”` : status === 'generating' ? t('Generando ejemplo…') : t('Sin frase de ejemplo')}
            </p>
          </div>
        </div>
      </button>
      {flipped && status === 'failed' && !content.meaning && (
        <button
          type="button"
          onClick={onRetry}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-indigo-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-indigo-500"
        >
          ✨ {t('Reintentar generar')}
        </button>
      )}
      {!flipped && (
        <button
          type="button"
          onClick={onSpeak}
          aria-label={t('Escuchar {word}', { word: content.front })}
          className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-base hover:bg-white/20"
        >
          🔊
        </button>
      )}
    </div>
  );
}

export default function SrsView({ words, lang, languageName, translations, getCardStatus, onRetryCard, onSaveCard, onSetImage, onSpeak, onGoToVault, lessFrequentWordKeys }) {
  // Todas las palabras salen en la práctica; las verdes, con menos frecuencia.
  const practiceWords = words;
  const greenCount = lessFrequentWordKeys?.size ? words.filter((word) => lessFrequentWordKeys.has(getWordKey(word))).length : 0;
  const [mode, setMode] = useState('practice');
  const [practiceKey, setPracticeKey] = useState(() => pickRandomKey(practiceWords, null, lessFrequentWordKeys));
  const [flipped, setFlipped] = useState(false);
  const [editingKey, setEditingKey] = useState(null);

  // Si la palabra en práctica ya no está en la bóveda, se usa la primera disponible.
  const practiceWord = practiceWords.find((word) => getWordKey(word) === practiceKey) || practiceWords[0];
  const practiceContent = practiceWord ? getCardContent(practiceWord) : null;
  // Imagen de referencia (la de la app o la que subió el usuario).
  const { image: practiceImage } = useWordImage(practiceWord?.word, lang, practiceWord?.image);
  const incompleteCount = words.filter((word) => {
    const content = getCardContent(word);
    return !content.meaning || !content.example;
  }).length;

  function nextCard() {
    setFlipped(false);
    setPracticeKey(pickRandomKey(practiceWords, practiceWord ? getWordKey(practiceWord) : null, lessFrequentWordKeys));
  }

  function editPracticeCard() {
    setEditingKey(getWordKey(practiceWord));
    setMode('edit');
  }

  return (
    <div className="srs-view app-view w-full h-full p-4 overflow-y-auto flex flex-col gap-4 bg-slate-950">
      <header className="srs-header bg-slate-900 border border-slate-800 rounded-2xl p-4 text-center">
        <h2 className="text-lg font-black text-white">{translations.srsTitle}</h2>
        <p className="text-xs text-slate-400 mt-1">
          {translations.srsSubtitle}
          {languageName ? ` · ${languageName}` : ''}
        </p>
      </header>

      {words.length === 0 ? (
        <section className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-slate-700 p-6 text-center">
          <span className="text-3xl">🗂️</span>
          <p className="text-sm text-slate-300">{t('Aún no hay palabras en tu bóveda para este idioma.')}</p>
          <button
            type="button"
            onClick={onGoToVault}
            className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-black text-black"
          >
            {t('Ir a la bóveda')}
          </button>
        </section>
      ) : (
        <>
          <div role="tablist" aria-label={t('Modo de repaso')} className="grid grid-cols-2 rounded-xl border border-slate-800 bg-slate-900 p-1">
            {[
              ['practice', `🎴 ${t('Práctica')}`],
              ['edit', `✏️ ${t('Editar tarjetas')}${incompleteCount ? ` (${incompleteCount})` : ''}`]
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={mode === id}
                onClick={() => setMode(id)}
                className={`rounded-lg py-2 text-xs font-bold transition-colors ${
                  mode === id ? 'bg-amber-400 text-black' : 'text-slate-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === 'practice' && practiceContent && (
            <section className="flex flex-col gap-3" aria-label={t('Práctica')}>
              <Flashcard
                key={getWordKey(practiceWord)}
                content={practiceContent}
                status={getCardStatus(practiceWord.word)}
                flipped={flipped}
                onFlip={() => setFlipped((current) => !current)}
                onSpeak={() => onSpeak(practiceWord.word, practiceContent.front)}
                onRetry={() => onRetryCard(practiceWord.word)}
                image={practiceImage}
              />
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={editPracticeCard}
                  className="rounded-xl border border-slate-700 py-2.5 text-xs font-bold text-slate-200 hover:bg-slate-800"
                >
                  ✏️ {t('Editar esta tarjeta')}
                </button>
                <button
                  type="button"
                  onClick={nextCard}
                  disabled={practiceWords.length < 2}
                  className="rounded-xl bg-indigo-600 py-2.5 text-xs font-black text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  🔀 {t('Otra palabra')}
                </button>
              </div>
              <p className="srs-count text-center text-[11px] text-slate-500">
                {t(practiceWords.length === 1 ? '{count} tarjeta en práctica' : '{count} tarjetas en práctica', { count: practiceWords.length })}
                {greenCount > 0 ? ` · 🟢 ${t('{count} en verde salen menos', { count: greenCount })}` : ''}
              </p>
            </section>
          )}

          {mode === 'edit' && (
            <FlashcardEditor
              words={words}
              getCardStatus={getCardStatus}
              editingKey={editingKey}
              onEditingKeyChange={setEditingKey}
              onSaveCard={onSaveCard}
              lang={lang}
              onSetImage={onSetImage}
            />
          )}
        </>
      )}
    </div>
  );
}
