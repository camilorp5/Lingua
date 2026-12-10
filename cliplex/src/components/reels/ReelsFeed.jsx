import { useState, useEffect, useMemo, useRef } from 'react';
import ReelCard from './ReelCard';
import { shouldSaveData } from '../../utils/dataSaver.js';
import { getReelClipKey } from '../../utils/reelClipKey.js';

// Reproductores de YouTube: el de la tarjeta activa y, precargado, el de la siguiente (así al
// deslizar el video arranca al instante). Se crean cuando el scroll se detiene en una tarjeta:
// al pasar rápido por varias no se crea ningún iframe. Con ahorro de datos no se precarga.
const PLAYER_MOUNT_DELAY_MS = 200;
// Tarjetas completas (miniatura, letra) alrededor de la activa; el resto son huecos vacíos.
const RENDER_WINDOW = 2;
// Cuando quedan estos clips o menos por delante, se piden más palabras.
const NEAR_END_THRESHOLD = 3;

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

  // Más clips conforme el usuario se acerca al final del feed.
  useEffect(() => {
    if (clips.length && clips.length - activeIndex - 1 <= NEAR_END_THRESHOLD) onNearEnd?.();
  }, [activeIndex, clips.length, onNearEnd]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || clips.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const nextIndex = Number(entry.target.dataset.index);
            setActiveIndex(nextIndex);
            onActiveIndexChange?.(nextIndex);
          }
        });
      },
      { root: container, threshold: 0.7 }
    );

    const cards = container.querySelectorAll('[data-reel-card]');
    cards.forEach((card) => observer.observe(card));

    return () => observer.disconnect();
  }, [clips, feedClips, onActiveIndexChange, word?.word]);

  if (isLoading && clips.length === 0) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-black text-amber-300 text-sm font-semibold">
        Buscando Reels reales en YouTube...
      </div>
    );
  }

  if (clips.length === 0) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-black text-slate-400 p-6 text-center">
        <p className="text-sm font-semibold">No hay videos disponibles para esta palabra</p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="w-full h-full overflow-y-scroll snap-y snap-mandatory scrollbar-none bg-black"
    >
      {clips.map((item, index) => (
        <div
          key={item.id || index}
          data-reel-card
          data-index={index}
          className="w-full h-full snap-start shrink-0 relative"
        >
          {Math.abs(index - activeIndex) <= RENDER_WINDOW && (
          <ReelCard
            clip={item}
            keyword={item.keyword || keyword}
            isActive={index === activeIndex}
            // Activa: cuando el scroll se detiene en ella (o si es la siguiente, que ya estaba
            // precargada: sigue montada y arranca sin recrearse). Siguiente: precargada cuando la
            // activa ya se ve.
            shouldMountPlayer={
              (index === activeIndex && (index === playerIndex || index === playerIndex + 1))
              || (preloadNext && index === playerIndex + 1
                && startedClipKey === getReelClipKey(clips[playerIndex]))
            }
            onPlaybackStarted={setStartedClipKey}
            uiLang={uiLang}
            sourceLang={item.feedLang || targetLang}
            hideTranslation={hideTranslation}
            isSaved={isSaved}
            playbackSpeed={playbackSpeed}
            onSetPlaybackSpeed={onSetPlaybackSpeed}
            onToggleTranslation={onToggleTranslation}
            onSaveVault={onToggleVault}
            onRemove={onRemoveClip ? () => onRemoveClip(item, item.keyword || keyword) : undefined}
            onReportSubtitles={onReportSubtitles ? () => onReportSubtitles(item, item.keyword || keyword) : undefined}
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