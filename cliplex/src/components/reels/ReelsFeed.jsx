import { useState, useEffect, useMemo, useRef } from 'react';
import ReelCard from './ReelCard';
import ChallengeCard from './ChallengeCard.jsx';
import { buildFeedItems } from '../../utils/feedMix.js';
import { shouldSaveData } from '../../utils/dataSaver.js';
import { getReelClipKey } from '../../utils/reelClipKey.js';
import { t } from '../../i18n/index.js';

// Reproductores de YouTube: el de la tarjeta activa y, precargado, el de la siguiente (así al
// deslizar el video arranca al instante). Se crean cuando el scroll se detiene en una tarjeta:
// al pasar rápido por varias no se crea ningún iframe. Con ahorro de datos no se precarga.
const PLAYER_MOUNT_DELAY_MS = 200;
// Tarjetas completas (miniatura, letra) alrededor de la activa; el resto son huecos vacíos.
const RENDER_WINDOW = 2;
// Cuando quedan estos clips o menos por delante, se piden más palabras.
const NEAR_END_THRESHOLD = 3;
// Tiempo en pantalla para dar un video por mostrado (al deslizar rápido no cuenta).
const CLIP_SHOWN_MS = 1000;

export default function ReelsFeed({
  word,
  clip,
  feedClips,
  activeProfileId,
  isLoading,
  uiLang,
  targetLang,
  hideTranslation,
  isSaved,
  playbackSpeed,
  onSetPlaybackSpeed,
  onToggleVault,
  onToggleTranslation,
  onSelectWord,
  onActiveIndexChange,
  onNearEnd,
  onRemoveClip,
  onReportSubtitles,
  // Aprendizaje activo: retos cada `challengeEvery` videos (0 = sin retos) y palabra oculta.
  vaultWords,
  challengeEvery = 0,
  hideKeyword = false,
  onChallengeAnswered,
  onPlayWordAudio,
  // Frase de un reto (dictado o traducción): (frase, idioma, velocidad).
  onPlaySentenceAudio,
  // Colores de la evaluación semanal (las palabras verdes van en nivel difícil).
  wordStatuses,
  onClipWatched,
  // El video estuvo un momento en pantalla, aunque no llegara a reproducirse.
  onClipShown,
  onGoToVault,
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [playerIndex, setPlayerIndex] = useState(0);
  const containerRef = useRef(null);
  const wordClips = word?.clips;

  const sourceClips = useMemo(() => (
    Array.isArray(feedClips)
      ? feedClips
      : Array.isArray(wordClips)
        ? wordClips
        : clip
          ? [clip]
          : []
  ), [feedClips, wordClips, clip]);
  const clips = sourceClips;
  // Solo el feed de la bóveda (varias palabras) lleva retos.
  const canListen = typeof window !== 'undefined' && ('speechSynthesis' in window || Boolean(onPlayWordAudio));
  const items = useMemo(() => (
    Array.isArray(feedClips) && challengeEvery
      ? buildFeedItems(clips, { every: challengeEvery, vaultWords, canListen, uiLang, statuses: wordStatuses })
      : clips.map((clip, clipIndex) => ({ kind: 'clip', clip, clipIndex }))
  ), [canListen, challengeEvery, clips, feedClips, uiLang, vaultWords, wordStatuses]);
  const [challengeAnswers, setChallengeAnswers] = useState({});

  const keyword = word?.word || '';

  useEffect(() => {
    if (containerRef.current) containerRef.current.scrollTop = 0;
  }, [word?.word, activeProfileId]);

  const [preloadNext] = useState(() => !shouldSaveData());
  // Clip activo que ya se está viendo: la precarga del siguiente espera a que arranque, para no
  // competir con él por la red justo cuando más la necesita.
  const [startedClipKey, setStartedClipKey] = useState(null);

  // Carga diferida: el reproductor se monta cuando la tarjeta lleva un momento activa.
  useEffect(() => {
    const timer = setTimeout(() => setPlayerIndex(activeIndex), PLAYER_MOUNT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [activeIndex]);

  // Pasar de largo un video conocido también cuenta para ordenar: si no, volvería a salir el primero.
  const activeClipKey = getReelClipKey(items[activeIndex]?.clip);
  useEffect(() => {
    if (!activeClipKey) return undefined;
    const timer = setTimeout(() => onClipShown?.(activeClipKey), CLIP_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [activeClipKey, onClipShown]);

  // Más clips conforme el usuario se acerca al final del feed.
  useEffect(() => {
    if (items.length && items.length - activeIndex - 1 <= NEAR_END_THRESHOLD) onNearEnd?.();
  }, [activeIndex, items.length, onNearEnd]);

  function scrollToItem(index) {
    const container = containerRef.current;
    if (!container) return;
    container.scrollTo({ top: index * container.clientHeight, behavior: 'smooth' });
  }

  function handlePlaybackStarted(clipKey) {
    setStartedClipKey(clipKey);
    onClipWatched?.(clipKey);
  }

  useEffect(() => {
    const container = containerRef.current;
    if (!container || clips.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const nextIndex = Number(entry.target.dataset.index);
            setActiveIndex(nextIndex);
            // El resto de la app cuenta en clips (sin los retos intercalados).
            onActiveIndexChange?.(Number(entry.target.dataset.clipIndex));
          }
        });
      },
      { root: container, threshold: 0.7 }
    );

    const cards = container.querySelectorAll('[data-reel-card]');
    cards.forEach((card) => observer.observe(card));

    return () => observer.disconnect();
  }, [items, onActiveIndexChange, word?.word]);

  if (isLoading && clips.length === 0) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-black text-amber-300 text-sm font-semibold">
        {t('Buscando videos reales en YouTube…')}
      </div>
    );
  }

  if (clips.length === 0) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-3 bg-black text-slate-400 p-6 text-center">
        <span className="text-4xl">🎬</span>
        <p className="text-sm font-semibold text-slate-200">{t('Todavía no hay videos en tu feed')}</p>
        <p className="max-w-xs text-xs">{t('Añade palabras a tu bóveda: sus videos aparecerán aquí para ver cómo las usan los nativos.')}</p>
        {onGoToVault && (
          <button type="button" onClick={onGoToVault} className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-black text-black">
            📦 {t('Ir a la bóveda')}
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="w-full h-full overflow-y-scroll snap-y snap-mandatory scrollbar-none bg-black"
    >
      {items.map((entry, index) => (
        <div
          key={entry.kind === 'challenge' ? entry.id : entry.clip.id || `${entry.clip.videoId}:${entry.clip.startSec || 0}:${index}`}
          data-reel-card
          data-index={index}
          data-clip-index={entry.clipIndex}
          className="w-full h-full snap-start shrink-0 relative"
        >
          {Math.abs(index - activeIndex) <= RENDER_WINDOW && entry.kind === 'challenge' && (
            <ChallengeCard
              challenge={entry.challenge}
              isActive={index === activeIndex}
              answer={challengeAnswers[entry.id]}
              onPlayWord={onPlayWordAudio}
              onPlaySentence={onPlaySentenceAudio}
              onAnswer={(result) => {
                if (challengeAnswers[entry.id]) return;
                setChallengeAnswers((current) => ({ ...current, [entry.id]: result }));
                onChallengeAnswered?.(entry.challenge, result.correct, entry.clipIndex);
              }}
              onContinue={() => scrollToItem(index + 1)}
            />
          )}
          {Math.abs(index - activeIndex) <= RENDER_WINDOW && entry.kind === 'clip' && (
          <ReelCard
            clip={entry.clip}
            keyword={entry.clip.keyword || keyword}
            isActive={index === activeIndex}
            // Activa: cuando el scroll se detiene en ella (o si es la siguiente, que ya estaba
            // precargada: sigue montada y arranca sin recrearse). Siguiente: precargada cuando la
            // activa ya se ve.
            shouldMountPlayer={
              (index === activeIndex && (index === playerIndex || index === playerIndex + 1))
              || (preloadNext && index === playerIndex + 1
                && startedClipKey === getReelClipKey(items[playerIndex]?.clip))
            }
            onPlaybackStarted={handlePlaybackStarted}
            uiLang={uiLang}
            sourceLang={entry.clip.feedLang || targetLang}
            hideTranslation={hideTranslation}
            hideKeyword={hideKeyword}
            isSaved={isSaved}
            playbackSpeed={playbackSpeed}
            onSetPlaybackSpeed={onSetPlaybackSpeed}
            onToggleTranslation={onToggleTranslation}
            onSaveVault={onToggleVault}
            onRemove={onRemoveClip ? () => onRemoveClip(entry.clip, entry.clip.keyword || keyword) : undefined}
            onReportSubtitles={onReportSubtitles ? () => onReportSubtitles(entry.clip, entry.clip.keyword || keyword) : undefined}
            onWordTap={(cleanWord, sentenceContext) =>
              onSelectWord?.({ word: cleanWord, sentenceContext })
            }
          />
          )}
        </div>
      ))}
    </div>
  );
}