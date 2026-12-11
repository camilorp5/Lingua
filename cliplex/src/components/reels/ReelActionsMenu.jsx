import { useEffect, useRef, useState } from 'react';
import { hasReportedSubtitles, rememberReportedSubtitles } from '../../utils/reportedSubtitles.js';
import { t } from '../../i18n/index.js';

const FEEDBACK_MS = 3500;

const itemClass = 'flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-semibold text-slate-100 transition-colors hover:bg-white/10 disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent';

// Botón ⋮ del reel con una lista compacta hacia abajo: abrir en YouTube, reportar subtítulos y
// eliminar el video. Tocar fuera solo cierra el menú (no pausa el video ni abre palabras).
export default function ReelActionsMenu({ videoId, youtubeUrl, isActive, canReport, onOpenYoutube, onReportSubtitles, onRemove }) {
  const [isOpen, setIsOpen] = useState(false);
  // Al pasar a otro reel, el menú se cierra (y no reaparece abierto al volver).
  const [wasActive, setWasActive] = useState(isActive);
  if (wasActive !== isActive) {
    setWasActive(isActive);
    if (!isActive) setIsOpen(false);
  }
  const [reportState, setReportState] = useState(() => (hasReportedSubtitles(videoId) ? 'sent' : 'idle'));
  const [feedback, setFeedback] = useState(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleOutsideClick = (event) => {
      if (menuRef.current?.contains(event.target)) return;
      // Fase de captura en document: el clic no llega a React (ni pausa ni abre palabras).
      event.stopPropagation();
      event.preventDefault();
      setIsOpen(false);
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('click', handleOutsideClick, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('click', handleOutsideClick, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!feedback) return undefined;
    const timer = setTimeout(() => setFeedback(null), FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [feedback]);

  async function handleReport() {
    setIsOpen(false);
    setReportState('sending');
    try {
      await onReportSubtitles();
      rememberReportedSubtitles(videoId);
      setReportState('sent');
      setFeedback({ type: 'ok', text: t('Gracias. Revisaremos los subtítulos de este video.') });
    } catch (error) {
      console.error('Could not report subtitles:', error);
      setReportState('idle');
      setFeedback({ type: 'error', text: t('No se pudo enviar el reporte. Inténtalo de nuevo.') });
    }
  }

  return (
    <div ref={menuRef} className="relative flex flex-col items-end">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-label={t('Más opciones del video')}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        title={t('Más opciones')}
        className={`flex h-[clamp(1.75rem,5cqh,2.25rem)] w-[clamp(1.75rem,5cqh,2.25rem)] items-center justify-center rounded-full border border-white/10 text-white backdrop-blur-md transition-colors ${
          isOpen ? 'bg-amber-400 text-black' : 'bg-black/70 hover:bg-black/90'
        }`}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 fill-current">
          <circle cx="12" cy="5" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="12" cy="19" r="2" />
        </svg>
      </button>

      {isOpen && (
        <div
          role="menu"
          className="absolute right-0 top-full z-30 mt-1.5 w-max min-w-[11rem] overflow-hidden rounded-xl border border-white/10 bg-black/85 py-1 shadow-xl backdrop-blur-md"
        >
          <a
            role="menuitem"
            href={youtubeUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              setIsOpen(false);
              onOpenYoutube?.();
            }}
            className={itemClass}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0 fill-red-500">
              <path d="M21.6 7.2a2.5 2.5 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4A2.5 2.5 0 0 0 2.4 7.2 26 26 0 0 0 2 12a26 26 0 0 0 .4 4.8 2.5 2.5 0 0 0 1.8 1.8C5.8 19 12 19 12 19s6.2 0 7.8-.4a2.5 2.5 0 0 0 1.8-1.8A26 26 0 0 0 22 12a26 26 0 0 0-.4-4.8ZM10 15V9l5.2 3L10 15Z" />
            </svg>
            {t('Abrir en YouTube')}
          </a>

          {onReportSubtitles && canReport && (
            <button
              type="button"
              role="menuitem"
              onClick={handleReport}
              disabled={reportState !== 'idle'}
              className={itemClass}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0 fill-none stroke-amber-300" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <path d="M7 11h4M13 11h4M7 15h6" />
              </svg>
              {reportState === 'sent' ? t('Subtítulos reportados ✓') : reportState === 'sending' ? t('Enviando…') : t('Reportar subtítulos')}
            </button>
          )}

          {onRemove && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setIsOpen(false);
                onRemove();
              }}
              className={`${itemClass} text-rose-300`}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0 fill-none stroke-current" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
              </svg>
              {t('Eliminar video')}
            </button>
          )}
        </div>
      )}

      {feedback && !isOpen && (
        <p
          role="status"
          className={`mt-1.5 max-w-[12rem] rounded-lg border border-white/10 bg-black/80 px-2.5 py-1.5 text-right text-[11px] font-semibold backdrop-blur-md ${
            feedback.type === 'error' ? 'text-rose-300' : 'text-emerald-300'
          }`}
        >
          {feedback.text}
        </p>
      )}
    </div>
  );
}
