import { useState, useEffect, useMemo, useRef } from 'react';
import ReelCard from './ReelCard';

export default function ReelsFeed({
  word,
  clip,
  feedClips,
  activeProfileId,
  isLoading,
  uiLang,
  hideTranslation,
  isSaved,
  playbackSpeed,
  onSetPlaybackSpeed,
  onToggleVault,
  onToggleTranslation,
  onSelectWord,
  onActiveIndexChange,
  onRemoveClip,
}) {
  const [activeIndex, setActiveIndex] = useState(0);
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
          <ReelCard
            clip={item}
            keyword={item.keyword || keyword}
            isActive={index === activeIndex}
            shouldMountPlayer={Math.abs(index - activeIndex) <= 1}
            uiLang={uiLang}
            hideTranslation={hideTranslation}
            isSaved={isSaved}
            playbackSpeed={playbackSpeed}
            onSetPlaybackSpeed={onSetPlaybackSpeed}
            onToggleTranslation={onToggleTranslation}
            onSaveVault={onToggleVault}
            onRemove={onRemoveClip ? () => onRemoveClip(item, item.keyword || keyword) : undefined}
            onWordTap={(cleanWord, sentenceContext) =>
              onSelectWord?.({ word: cleanWord, sentenceContext })
            }
          />
        </div>
      ))}
    </div>
  );
}