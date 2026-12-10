import { useEffect, useState } from 'react';
import { getCardContent, getWordKey } from '../../utils/flashcards.js';
import useWordImage from '../../hooks/useWordImage.js';
import { resizeImageFile } from '../../utils/imageResize.js';

const SMALL_BUTTON = 'rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:border-amber-400 disabled:opacity-40';

// Imagen de la tarjeta: automática (Wikimedia) por defecto; se puede cambiar, subir o quitar.
function CardImagePicker({ wordEntry, lang, onSetImage }) {
  const chosen = wordEntry.image;
  const { image, candidates, loading } = useWordImage(wordEntry.word, lang, chosen);
  const [error, setError] = useState('');
  const currentIndex = candidates.findIndex((candidate) => candidate.thumb === image?.src);

  function showNext() {
    if (!candidates.length) return;
    const next = candidates[(currentIndex + 1) % candidates.length];
    onSetImage({ thumb: next.thumb, title: next.title, page: next.page });
  }

  async function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    try {
      onSetImage({ dataUrl: await resizeImageFile(file) });
    } catch (uploadError) {
      setError(uploadError.message);
    }
  }

  return (
    <div className="flex items-start gap-3">
      <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-700 bg-slate-950">
        {image ? (
          <img src={image.src} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
        ) : (
          <span className="text-center text-[10px] text-slate-500">{loading ? 'Buscando…' : chosen?.hidden ? 'Sin imagen' : 'No hay imagen'}</span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-300">Imagen de referencia</span>
        <div className="flex flex-wrap gap-1.5">
          {candidates.length > 1 && !chosen?.dataUrl && !chosen?.hidden && (
            <button type="button" onClick={showNext} className={SMALL_BUTTON}>🔄 Otra</button>
          )}
          <label className={`${SMALL_BUTTON} cursor-pointer`}>
            📷 Subir
            <input type="file" accept="image/*" onChange={upload} className="hidden" />
          </label>
          {chosen?.hidden || chosen?.dataUrl ? (
            <button type="button" onClick={() => onSetImage(null)} className={SMALL_BUTTON}>↺ Automática</button>
          ) : (
            <button type="button" onClick={() => onSetImage({ hidden: true })} className={SMALL_BUTTON}>🚫 Quitar</button>
          )}
        </div>
        {image?.page && (
          <a href={image.page} target="_blank" rel="noreferrer" className="truncate text-[10px] text-slate-500 underline">
            Wikimedia Commons · {image.title}
          </a>
        )}
        {error && <span className="text-[10px] text-rose-300">{error}</span>}
      </div>
    </div>
  );
}

const FIELD_CLASS = 'w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-amber-400 focus:outline-none';

function CardForm({ wordEntry, lang, onSave, onCancel, onSetImage }) {
  const [draft, setDraft] = useState(() => {
    const { front, meaning, example } = getCardContent(wordEntry);
    return { front, meaning, example };
  });
  const id = `card-${getWordKey(wordEntry).replace(/[^\p{L}\p{N}]+/gu, '-')}`;

  function handleSubmit(event) {
    event.preventDefault();
    onSave(draft);
  }

  const update = (field) => (event) => setDraft((current) => ({ ...current, [field]: event.target.value }));

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3 border-t border-slate-800 pt-3">
      {onSetImage && <CardImagePicker wordEntry={wordEntry} lang={lang} onSetImage={onSetImage} />}
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-front`} className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
          Cara frontal · palabra
        </label>
        <input
          id={`${id}-front`}
          value={draft.front}
          onChange={update('front')}
          maxLength={80}
          placeholder={wordEntry.word}
          className={FIELD_CLASS}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-meaning`} className="text-[11px] font-bold uppercase tracking-wider text-indigo-300">
          Cara trasera · significado
        </label>
        <textarea
          id={`${id}-meaning`}
          value={draft.meaning}
          onChange={update('meaning')}
          rows={2}
          maxLength={300}
          placeholder="¿Qué significa?"
          className={`${FIELD_CLASS} resize-none`}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-example`} className="text-[11px] font-bold uppercase tracking-wider text-indigo-300">
          Cara trasera · frase de ejemplo
        </label>
        <textarea
          id={`${id}-example`}
          value={draft.example}
          onChange={update('example')}
          rows={2}
          maxLength={300}
          placeholder={`Una frase usando "${wordEntry.word}"`}
          className={`${FIELD_CLASS} resize-none`}
        />
      </div>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 hover:bg-slate-800"
        >
          Cancelar
        </button>
        <button
          type="submit"
          className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-black text-black hover:bg-amber-300"
        >
          Guardar
        </button>
      </div>
    </form>
  );
}

export default function FlashcardEditor({ words, lang, getCardStatus, editingKey, onEditingKeyChange, onSaveCard, onSetImage }) {
  const [savedKey, setSavedKey] = useState(null);

  useEffect(() => {
    if (!savedKey) return undefined;
    const timeout = setTimeout(() => setSavedKey(null), 2000);
    return () => clearTimeout(timeout);
  }, [savedKey]);

  return (
    <ul className="flex flex-col gap-2" aria-label="Tarjetas de la bóveda">
      {words.map((wordEntry) => {
        const key = getWordKey(wordEntry);
        const content = getCardContent(wordEntry);
        const isGenerating = getCardStatus(wordEntry.word) === 'generating';
        const isEditing = editingKey === key;

        return (
          <li key={key} className="rounded-2xl border border-slate-800 bg-slate-900 p-3">
            <div className="flex items-start gap-3">
              {(wordEntry.image?.dataUrl || wordEntry.image?.thumb) && (
                <img src={wordEntry.image.dataUrl || wordEntry.image.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-white">{content.front}</p>
                <p className={`truncate text-xs ${content.meaning ? 'text-slate-400' : 'italic text-slate-600'}`}>
                  {content.meaning || (isGenerating ? '✨ Generando significado…' : 'Sin significado')}
                </p>
                <p className={`truncate text-xs italic ${content.example ? 'text-slate-500' : 'text-slate-600'}`}>
                  {content.example ? `“${content.example}”` : isGenerating ? 'Generando ejemplo…' : 'Sin frase de ejemplo'}
                </p>
              </div>
              {savedKey === key && (
                <span role="status" className="shrink-0 self-center text-[11px] font-bold text-emerald-400">
                  ✓ Guardado
                </span>
              )}
              {!isEditing && (
                <button
                  type="button"
                  onClick={() => onEditingKeyChange(key)}
                  aria-label={`Editar la tarjeta de ${wordEntry.word}`}
                  className="shrink-0 rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:border-amber-400 hover:text-amber-300"
                >
                  ✏️ Editar
                </button>
              )}
            </div>
            {isEditing && (
              <CardForm
                key={wordEntry.card?.updatedAt || wordEntry.aiCard?.generatedAt || key}
                wordEntry={wordEntry}
                lang={lang}
                onSetImage={onSetImage && ((image) => onSetImage(wordEntry, image))}
                onCancel={() => onEditingKeyChange(null)}
                onSave={(draft) => {
                  onSaveCard(wordEntry, draft);
                  onEditingKeyChange(null);
                  setSavedKey(key);
                }}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
