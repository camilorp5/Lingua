import { useEffect, useState } from 'react';
import { getCardContent, getWordKey } from '../../utils/flashcards.js';

const FIELD_CLASS = 'w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-amber-400 focus:outline-none';

function CardForm({ wordEntry, onSave, onCancel }) {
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

export default function FlashcardEditor({ words, getCardStatus, editingKey, onEditingKeyChange, onSaveCard }) {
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
