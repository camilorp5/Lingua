import { useEffect, useRef } from 'react';

// Tras un scroll manual, el auto-scroll espera este tiempo antes de retomar.
const MANUAL_SCROLL_PAUSE_MS = 3000;

function normalizeWord(value) {
  return (value || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase();
}

// Coincide con la palabra buscada o con sus variantes flexivas (p. ej. "acuar" → "acuou").
function isKeywordMatch(word, forms) {
  const left = normalizeWord(word);
  if (!left) return false;
  return forms.some((form) => {
    const right = normalizeWord(form);
    return Boolean(right) && (left === right || left === `${right}s`);
  });
}

function stripPunctuation(word) {
  return word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Letra sincronizada estilo Spotify.
 * - La línea activa se resalta y se centra con scroll suave.
 * - Tocar una línea inactiva salta a su segundo exacto.
 * - En la línea activa, cada palabra abre el diccionario y el chip de tiempo la repite.
 */
export default function TranscriptLyrics({
  lines,
  keyword,
  keywordForms,
  activeIndex,
  isActive,
  translation,
  hideTranslation,
  onSeekLine,
  onWordTap,
}) {
  const containerRef = useRef(null);
  const lineRefs = useRef([]);
  const manualScrollUntilRef = useRef(0);
  const sentenceContext = lines.map((line) => line.text).join(' ');
  const highlightForms = Array.isArray(keywordForms) && keywordForms.length
    ? keywordForms
    : [keyword].filter(Boolean);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !isActive || Date.now() < manualScrollUntilRef.current) return;

    const line = lineRefs.current[activeIndex];
    // scrollTo sobre el contenedor (no scrollIntoView) para no mover el feed de reels.
    const top = line
      ? line.offsetTop - (container.clientHeight / 2) + (line.clientHeight / 2)
      : 0;
    container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }, [activeIndex, isActive, lines]);

  const pauseAutoScroll = () => {
    manualScrollUntilRef.current = Date.now() + MANUAL_SCROLL_PAUSE_MS;
  };

  return (
    <div
      data-no-playback-toggle
      className="absolute bottom-3 left-3 right-3 z-20 mx-auto max-w-2xl rounded-2xl border border-slate-800 bg-slate-950/85 backdrop-blur-md"
    >
      <div
        ref={containerRef}
        onWheel={pauseAutoScroll}
        onTouchMove={pauseAutoScroll}
        className="relative max-h-[min(11rem,24cqh)] overflow-y-auto overscroll-contain [scrollbar-width:none] px-3 py-3 [mask-image:linear-gradient(to_bottom,transparent,black_18%,black_82%,transparent)]"
      >
        {lines.map((line, index) => {
          const isCurrent = index === activeIndex;
          const words = line.text.split(/(\s+)/);

          return (
            <div
              key={`${line.startSec}-${index}`}
              ref={(element) => { lineRefs.current[index] = element; }}
              role={isCurrent ? undefined : 'button'}
              tabIndex={isCurrent ? undefined : 0}
              aria-label={isCurrent ? undefined : `Saltar a ${formatTime(line.startSec)}: ${line.text}`}
              aria-current={isCurrent ? 'true' : undefined}
              onClick={isCurrent ? undefined : () => onSeekLine(line, index)}
              onKeyDown={isCurrent ? undefined : (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSeekLine(line, index);
                }
              }}
              className={`my-1 rounded-xl px-2 py-1.5 text-center leading-snug transition-all duration-300 ${
                isCurrent
                  ? 'text-base font-bold text-white'
                  : 'cursor-pointer text-sm font-semibold text-white/40 hover:bg-white/5 hover:text-white/70'
              }`}
            >
              {isCurrent && (
                <button
                  type="button"
                  onClick={() => onSeekLine(line, index)}
                  title="Repetir esta línea"
                  className="mr-1.5 inline-block rounded-full bg-white/10 px-1.5 py-0.5 align-middle text-[10px] font-bold tabular-nums text-amber-300 hover:bg-amber-400 hover:text-black"
                >
                  ↺ {formatTime(line.startSec)}
                </button>
              )}
              {words.map((piece, wordIndex) => {
                if (/^\s+$/.test(piece)) return piece;
                const word = stripPunctuation(piece);
                const isTarget = isKeywordMatch(word, highlightForms);
                const highlight = isTarget ? 'rounded bg-amber-400 px-1 font-black text-black' : '';

                if (!isCurrent || !word) {
                  return <span key={wordIndex} className={highlight}>{piece}</span>;
                }
                return (
                  <button
                    type="button"
                    key={wordIndex}
                    onClick={() => onWordTap?.(word, sentenceContext)}
                    className={`rounded px-0.5 transition-colors ${highlight || 'hover:bg-white/20'}`}
                  >
                    {piece}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
      {!hideTranslation && translation && (
        <p className="border-t border-slate-800/60 px-3 py-1.5 text-center text-xs italic text-slate-300">
          {translation}
        </p>
      )}
    </div>
  );
}
