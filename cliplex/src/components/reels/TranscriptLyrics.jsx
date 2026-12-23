import { useState } from 'react';
import { tokenMatchesForm } from '../../../shared/hangul.js';
import { t } from '../../i18n/index.js';

function normalizeWord(value) {
  return (value || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .normalize('NFC')
    .toLocaleLowerCase();
}

// Coincide con la palabra buscada o con sus variantes flexivas (p. ej. "acuar" → "acuou").
function isKeywordMatch(word, forms) {
  const left = normalizeWord(word);
  if (!left) return false;
  return forms.some((form) => tokenMatchesForm(left, normalizeWord(form)));
}

function stripPunctuation(word) {
  return word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Subtítulo sincronizado: muestra solo la frase que se está diciendo.
 * - Cada palabra abre el diccionario y el chip de tiempo repite la frase.
 * - Antes de que empiece la primera frase se muestra atenuada; tocarla salta a ella.
 */
export default function TranscriptLyrics({
  lines,
  keyword,
  keywordForms,
  activeIndex,
  translation,
  hideTranslation,
  // Modo reto: la palabra buscada se tapa hasta tocarla (se intenta adivinar por el audio).
  hideKeyword = false,
  // Traducción línea por línea (botón "Traducir"): lineTranslations[i] corresponde a lines[i].
  lineTranslations,
  lineTranslationStatus = 'idle',
  // Distancia (px) desde arriba del reel a la que va el subtítulo; sin ella, va abajo del todo.
  topOffset,
  onSeekLine,
  onWordTap,
}) {
  // Línea en la que el usuario ya destapó la palabra.
  const [revealedLine, setRevealedLine] = useState(null);
  const sentenceContext = lines.map((line) => line.text).join(' ');
  const highlightForms = Array.isArray(keywordForms) && keywordForms.length
    ? keywordForms
    : [keyword].filter(Boolean);
  const isCurrent = activeIndex >= 0 && activeIndex < lines.length;
  const lineIndex = isCurrent ? activeIndex : 0;
  const line = lines[lineIndex];
  if (!line) return null;
  const words = line.text.split(/(\s+)/);
  const lineKey = `${line.startSec}-${lineIndex}`;
  const keywordHidden = hideKeyword && revealedLine !== lineKey;

  return (
    // El hueco de arriba coloca el recuadro: ocupa todo el alto libre (recuadro abajo del todo) o,
    // con `topOffset`, solo hasta ahí. Se encoge si el recuadro no cabe, para que no se salga.
    <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center pb-3">
      <div aria-hidden="true" className="min-h-0" style={{ flex: topOffset == null ? '1 1 0' : `0 1 ${topOffset}px` }} />
      <div
        data-no-playback-toggle
        // 10 % más ancho que antes (márgenes de 0.75rem y máximo 42rem), sin salirse del reel.
        className="pointer-events-auto w-[min(calc((100%_-_1.5rem)*1.1),calc(100%_-_0.5rem),46.2rem)] shrink-0 rounded-2xl border border-slate-800 bg-slate-950/85 backdrop-blur-md"
      >
        <div
          key={`${line.startSec}-${lineIndex}`}
          role={isCurrent ? undefined : 'button'}
          tabIndex={isCurrent ? undefined : 0}
          aria-live="polite"
          aria-label={isCurrent ? undefined : t('Saltar a {time}: {text}', { time: formatTime(line.startSec), text: line.text })}
          onClick={isCurrent ? undefined : () => onSeekLine(line, lineIndex)}
          onKeyDown={isCurrent ? undefined : (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onSeekLine(line, lineIndex);
            }
          }}
          // Letra 10 % mayor, igual que el recuadro (antes 1rem / 0.625rem / 0.75rem).
          className={`px-3 py-2.5 text-center text-[1.1rem] leading-snug transition-colors duration-300 ${
            isCurrent ? 'font-bold text-white' : 'cursor-pointer font-semibold text-white/50 hover:text-white/80'
          }`}
        >
          {isCurrent && (
            <button
              type="button"
              onClick={() => onSeekLine(line, lineIndex)}
              title="Repetir esta frase"
              className="mr-1.5 inline-block rounded-full bg-white/10 px-1.5 py-0.5 align-middle text-[0.6875rem] font-bold tabular-nums text-amber-300 hover:bg-amber-400 hover:text-black"
            >
              ↺ {formatTime(line.startSec)}
            </button>
          )}
          {words.map((piece, wordIndex) => {
            if (/^\s+$/.test(piece)) return piece;
            const word = stripPunctuation(piece);
            const isTarget = isKeywordMatch(word, highlightForms);
            const highlight = isTarget ? 'rounded bg-amber-400 px-1 font-black text-black' : '';

            if (isTarget && keywordHidden) {
              // Tapada: se ve un hueco del largo de la palabra; al tocarlo se destapa.
              const blank = '＿'.repeat(Math.min(Math.max(word.length, 3), 8));
              return (
                <button
                  type="button"
                  key={wordIndex}
                  onClick={(event) => {
                    event.stopPropagation();
                    setRevealedLine(lineKey);
                  }}
                  title={t('Toca para ver la palabra')}
                  className="rounded bg-amber-400/20 px-1 font-black tracking-tighter text-amber-300 ring-1 ring-amber-400/60"
                >
                  {blank}
                </button>
              );
            }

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
        {/* Traducción de la línea actual: más pequeña y con menos grosor que el original. */}
        {lineTranslationStatus !== 'idle' && (
          <p
            aria-live="polite"
            className={`border-t border-slate-800/60 px-3 py-1.5 text-center text-[0.9rem] font-normal leading-snug ${
              lineTranslations?.[lineIndex] ? 'text-slate-200' : 'text-slate-500'
            }`}
          >
            {lineTranslations?.[lineIndex]
              || (lineTranslationStatus === 'loading' ? t('Traduciendo…') : t('No se pudo traducir este subtítulo.'))}
          </p>
        )}
        {!hideTranslation && translation && (
          <p className="border-t border-slate-800/60 px-3 py-1.5 text-center text-[0.825rem] italic text-slate-300">
            {translation}
          </p>
        )}
      </div>
    </div>
  );
}
