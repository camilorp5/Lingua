import { useCallback, useEffect, useState } from 'react';
import { getCardContent, getWordKey } from '../../utils/flashcards.js';
import useWordImage from '../../hooks/useWordImage.js';
import { resizeImageFile } from '../../utils/imageResize.js';
import {
  canReadClipboardSilently,
  checkImageAddress,
  googleImagesUrl,
  readClipboardImage,
  readPasteEvent
} from '../../utils/clipboardImage.js';
import { t } from '../../i18n/index.js';

const SMALL_BUTTON = 'rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:border-amber-400 disabled:opacity-40';

// Imagen de la tarjeta: la de la app (public/word-images) por defecto. El usuario puede subir
// una, buscarla en Google y pegarla (botón, Ctrl/Cmd+V o automáticamente al volver), o quitarla.
// Lo que añade el usuario se guarda solo en este dispositivo.
function CardImagePicker({ wordEntry, lang, onSetImage }) {
  const chosen = wordEntry.image;
  const { image, hasDefault } = useWordImage(wordEntry.word, lang, chosen);
  const [message, setMessage] = useState(null); // { tone: 'error' | 'info', text }
  const [busy, setBusy] = useState(false);
  const [awaitingPaste, setAwaitingPaste] = useState(false);
  const custom = chosen?.dataUrl || chosen?.url || chosen?.hidden;

  const applyClipboard = useCallback(async (content, { quiet = false } = {}) => {
    if (!content) {
      if (!quiet) setMessage({ tone: 'error', text: t('No hay ninguna imagen copiada. En Google, mantén pulsada la imagen y elige «Copiar imagen».') });
      return false;
    }
    setBusy(true);
    setMessage(null);
    try {
      if (content.blob) {
        onSetImage({ dataUrl: await resizeImageFile(content.blob) });
      } else if (await checkImageAddress(content.url)) {
        onSetImage({ url: content.url });
      } else {
        setMessage({ tone: 'error', text: t('Esa dirección no es una imagen. Copia la imagen en sí («Copiar imagen»).') });
        return false;
      }
      setAwaitingPaste(false);
      setMessage({ tone: 'info', text: `✓ ${t('Imagen añadida')}` });
      return true;
    } catch (error) {
      setMessage({ tone: 'error', text: error.message || t('No se pudo usar la imagen.') });
      return false;
    } finally {
      setBusy(false);
    }
  }, [onSetImage]);

  async function pasteFromButton() {
    try {
      await applyClipboard(await readClipboardImage());
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error.code === 'unsupported'
          ? t('Tu navegador no deja leer el portapapeles con un botón: pega con Ctrl/Cmd+V o mantén pulsado y «Pegar».')
          : t('Permite el acceso al portapapeles para pegar la imagen.')
      });
    }
  }

  function openGoogle() {
    setAwaitingPaste(true);
    setMessage({ tone: 'info', text: t('Mantén pulsada la imagen que te guste, elige «Copiar imagen» y vuelve: se pegará aquí.') });
    window.open(googleImagesUrl(wordEntry.word), '_blank', 'noopener');
  }

  // Pegar con Ctrl/Cmd+V o el «Pegar» del sistema mientras se edita la tarjeta.
  useEffect(() => {
    function handlePaste(event) {
      const content = readPasteEvent(event);
      if (!content) return;
      event.preventDefault();
      applyClipboard(content);
    }
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [applyClipboard]);

  // Al volver de Google: si el navegador ya dio permiso, se pega sola; si no, queda el botón.
  useEffect(() => {
    if (!awaitingPaste) return undefined;
    async function handleReturn() {
      if (document.visibilityState !== 'visible' || !(await canReadClipboardSilently())) return;
      try {
        await applyClipboard(await readClipboardImage(), { quiet: true });
      } catch {
        // Sin permiso: el usuario usará el botón «Pegar».
      }
    }
    document.addEventListener('visibilitychange', handleReturn);
    window.addEventListener('focus', handleReturn);
    return () => {
      document.removeEventListener('visibilitychange', handleReturn);
      window.removeEventListener('focus', handleReturn);
    };
  }, [applyClipboard, awaitingPaste]);

  async function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) await applyClipboard({ blob: file });
  }

  return (
    <div className="flex items-start gap-3">
      <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-700 bg-slate-950">
        {image ? (
          <img src={image.src} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
        ) : (
          <span className="px-1 text-center text-[10px] text-slate-500">{busy ? t('Añadiendo…') : chosen?.hidden ? t('Sin imagen') : t('Aún no tiene imagen')}</span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-300">{t('Imagen de referencia')}</span>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={openGoogle} className={SMALL_BUTTON}>🔎 Google</button>
          <button
            type="button"
            onClick={pasteFromButton}
            disabled={busy}
            className={awaitingPaste ? 'animate-pulse rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-black text-black' : SMALL_BUTTON}
          >
            📋 {t('Pegar')}
          </button>
          <label className={`${SMALL_BUTTON} cursor-pointer`}>
            📷 {t('Subir')}
            <input type="file" accept="image/*" onChange={upload} className="hidden" />
          </label>
          {custom && (hasDefault || !chosen?.hidden) && (
            <button type="button" onClick={() => onSetImage(null)} className={SMALL_BUTTON}>
              {hasDefault ? `↺ ${t('La de Lingua')}` : `🚫 ${t('Quitar')}`}
            </button>
          )}
          {!custom && image && (
            <button type="button" onClick={() => onSetImage({ hidden: true })} className={SMALL_BUTTON}>🚫 {t('Quitar')}</button>
          )}
        </div>
        {message && (
          <span className={`text-[10px] leading-snug ${message.tone === 'error' ? 'text-rose-300' : 'text-emerald-300'}`}>{message.text}</span>
        )}
      </div>
    </div>
  );
}

function RowThumb({ wordEntry, lang }) {
  const { image } = useWordImage(wordEntry.word, lang, wordEntry.image);
  return image ? <img src={image.src} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-10 w-10 shrink-0 rounded-lg object-cover" /> : null;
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
          {t('Cara frontal · palabra')}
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
          {t('Cara trasera · significado')}
        </label>
        <textarea
          id={`${id}-meaning`}
          value={draft.meaning}
          onChange={update('meaning')}
          rows={2}
          maxLength={300}
          placeholder={t('¿Qué significa?')}
          className={`${FIELD_CLASS} resize-none`}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-example`} className="text-[11px] font-bold uppercase tracking-wider text-indigo-300">
          {t('Cara trasera · frase de ejemplo')}
        </label>
        <textarea
          id={`${id}-example`}
          value={draft.example}
          onChange={update('example')}
          rows={2}
          maxLength={300}
          placeholder={t('Una frase usando «{word}»', { word: wordEntry.word })}
          className={`${FIELD_CLASS} resize-none`}
        />
      </div>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 hover:bg-slate-800"
        >
          {t('Cancelar')}
        </button>
        <button
          type="submit"
          className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-black text-black hover:bg-amber-300"
        >
          {t('Guardar')}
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
    <ul className="flex flex-col gap-2" aria-label={t('Tarjetas de la bóveda')}>
      {words.map((wordEntry) => {
        const key = getWordKey(wordEntry);
        const content = getCardContent(wordEntry);
        const isGenerating = getCardStatus(wordEntry.word) === 'generating';
        const isEditing = editingKey === key;

        return (
          <li key={key} className="rounded-2xl border border-slate-800 bg-slate-900 p-3">
            <div className="flex items-start gap-3">
              <RowThumb wordEntry={wordEntry} lang={lang} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-white">{content.front}</p>
                <p className={`truncate text-xs ${content.meaning ? 'text-slate-400' : 'italic text-slate-600'}`}>
                  {content.meaning || (isGenerating ? `✨ ${t('Generando significado…')}` : t('Sin significado'))}
                </p>
                <p className={`truncate text-xs italic ${content.example ? 'text-slate-500' : 'text-slate-600'}`}>
                  {content.example ? `“${content.example}”` : isGenerating ? t('Generando ejemplo…') : t('Sin frase de ejemplo')}
                </p>
              </div>
              {savedKey === key && (
                <span role="status" className="shrink-0 self-center text-[11px] font-bold text-emerald-400">
                  ✓ {t('Guardado')}
                </span>
              )}
              {!isEditing && (
                <button
                  type="button"
                  onClick={() => onEditingKeyChange(key)}
                  aria-label={t('Editar la tarjeta de {word}', { word: wordEntry.word })}
                  className="shrink-0 rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:border-amber-400 hover:text-amber-300"
                >
                  ✏️ {t('Editar')}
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
