import { useEffect, useMemo, useState } from 'react';
import ReelsFeed from '../reels/ReelsFeed.jsx';
import { fetchWordClips } from '../../services/apiClient.js';
import { getReelClipKey } from '../../utils/reelClipKey.js';
import { orderByNovelty } from '../../utils/recentlyWatched.js';
import { t } from '../../i18n/index.js';

/**
 * Todos los videos disponibles de una sola palabra. A diferencia del feed, no recorta clips según
 * el color de la palabra ni intercala retos u otras palabras. Se monta con `key` por palabra.
 * El resto de props pasan tal cual a ReelsFeed.
 */
export default function WordVideosView({
  word,
  targetLang,
  uiLang,
  activeProfileId,
  isVideoBlocked,
  getWatchHistory,
  onClose,
  ...feedProps
}) {
  const [attempt, setAttempt] = useState(0);
  const [clips, setClips] = useState(null); // null = cargando
  const [error, setError] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchWordClips({
      word, targetLang, uiLang, profileId: activeProfileId, signal: controller.signal, origin: 'boveda-palabra'
    }).then((result) => {
      const playable = result.filter((clip) => /^[\w-]{11}$/.test(clip.videoId || ''));
      // Los menos vistos primero, pero siguen estando todos.
      setClips(orderByNovelty(playable, getWatchHistory(), getReelClipKey));
    }).catch((requestError) => {
      if (requestError.name === 'AbortError') return;
      setError(requestError.message);
      setClips([]);
    });
    return () => controller.abort();
  }, [activeProfileId, attempt, getWatchHistory, targetLang, uiLang, word]);

  const visibleClips = useMemo(
    () => (clips || []).filter((clip) => !isVideoBlocked(clip.videoId)),
    [clips, isVideoBlocked]
  );
  const feedWord = useMemo(() => ({ word, clips: visibleClips }), [visibleClips, word]);

  function retry() {
    setError('');
    setClips(null);
    setAttempt((current) => current + 1);
  }

  return (
    <section aria-label={t('Videos de «{word}»', { word })} className="absolute inset-0 z-30 flex flex-col bg-black">
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-800 bg-slate-950 px-3 py-2">
        <button
          type="button"
          onClick={onClose}
          aria-label={t('Volver a la bóveda')}
          title={t('Volver a la bóveda')}
          className="shrink-0 rounded-xl border border-slate-700 px-3 py-1.5 text-sm font-bold text-slate-200 hover:border-amber-400 hover:text-amber-300"
        >
          ←
        </button>
        <h2 className="min-w-0 flex-1 truncate text-base font-black text-amber-300">{word}</h2>
        {visibleClips.length > 0 && (
          <span className="shrink-0 text-xs font-bold text-slate-400">
            🎬 {Math.min(activeIndex + 1, visibleClips.length)}/{visibleClips.length}
          </span>
        )}
      </header>
      <div className="relative min-h-0 flex-1">
        {clips !== null && visibleClips.length === 0 ? (
          <div role="status" className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center">
            <span className="text-4xl">🎬</span>
            <p className="max-w-xs text-sm text-slate-300">
              {error || t('No hay videos disponibles de «{word}».', { word })}
            </p>
            {error && (
              <button type="button" onClick={retry} className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-black text-black">
                {t('Reintentar')}
              </button>
            )}
          </div>
        ) : (
          <ReelsFeed
            {...feedProps}
            word={feedWord}
            isLoading={clips === null}
            activeProfileId={activeProfileId}
            uiLang={uiLang}
            targetLang={targetLang}
            onActiveIndexChange={setActiveIndex}
          />
        )}
      </div>
    </section>
  );
}
