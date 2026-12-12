import { useEffect, useMemo, useRef, useState } from 'react';
import YouTube from 'react-youtube';
import { fetchFeaturedSongs, fetchLineTranslations, fetchMusicArtists, fetchSongsForYou, fetchSongLyrics, isSongUnplayable, reportUnplayableSong, searchSongs } from '../../services/apiClient.js';
import { useSubtitleTranslationToggle } from '../../hooks/useSubtitleTranslation.js';
import { chunkLines, createVaultMatcher, findActiveLyricIndex, findVaultWordsInLyrics } from '../../utils/music.js';
import { t, tk } from '../../i18n/index.js';
import { ArtistsSection, ForYouSections, SongCarousel } from './MusicSections.jsx';
import { countryName } from './musicLabels.js';

// Lingua Music: canciones de YouTube con la letra sincronizada. Aquí manda la canción (no la
// palabra): se busca por artista o título, se guarda en el repertorio del idioma y, mientras
// suena, la letra avanza sola; las palabras de la bóveda salen resaltadas y cualquier palabra de
// la línea actual abre el diccionario.

const TIME_POLL_MS = 250;
// Tras desplazar la letra a mano, el auto-scroll espera este tiempo antes de volver a seguirla.
const MANUAL_SCROLL_PAUSE_MS = 4000;
// Errores del reproductor insertado: 101/150 = el dueño no permite reproducirlo fuera de YouTube;
// 100 = video eliminado o privado.
const UNPLAYABLE_ERRORS = new Set([100, 101, 150]);
const SOURCE_LABELS = { youtube: 'YouTube', lrclib: 'LRCLIB', 'lyrics.ovh': 'lyrics.ovh' };
// Ajuste de sincronía de cada canción (letras de LRCLIB: los tiempos son del audio de estudio y
// el video puede tener una intro). { videoId: segundos }.
const OFFSETS_KEY = 'clipLex_music_offsets';
const OFFSET_STEP = 0.5;

function readOffset(videoId) {
  try {
    const value = JSON.parse(localStorage.getItem(OFFSETS_KEY) || '{}')[videoId];
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function saveOffset(videoId, value) {
  try {
    const saved = JSON.parse(localStorage.getItem(OFFSETS_KEY) || '{}');
    if (value) saved[videoId] = value;
    else delete saved[videoId];
    localStorage.setItem(OFFSETS_KEY, JSON.stringify(saved));
  } catch {
    // Sin almacenamiento: el ajuste vale mientras suena la canción.
  }
}

function hideYouTubeCaptions(player) {
  try {
    player.unloadModule?.('captions');
    player.unloadModule?.('cc');
  } catch {
    // El reproductor aún no admite la llamada: se reintenta en el siguiente evento.
  }
}

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

// Etiqueta de las recomendadas.
const REASON_LABELS = { trending: tk('🔥 Tendencia'), popular: tk('⭐ De las más escuchadas') };

function reasonLabel(song) {
  if (song.reason === 'artist') return t('🌎 Artista de {country}', { country: countryName(song.country) });
  return REASON_LABELS[song.reason] ? t(REASON_LABELS[song.reason]) : '';
}

function SongRow({ song, isCurrent, inLibrary, onPlay, onAdd, onRemove }) {
  const unavailable = isSongUnplayable(song.videoId);
  return (
    <li className={`flex items-center gap-3 rounded-xl p-2 transition-colors ${isCurrent ? 'bg-emerald-500/10' : 'hover:bg-slate-900'} ${unavailable ? 'opacity-50' : ''}`}>
      <button type="button" disabled={unavailable} onClick={() => onPlay(song)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <img src={song.thumbnail} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
        <span className="flex min-w-0 flex-col">
          <span className={`truncate text-sm font-bold ${isCurrent ? 'text-emerald-300' : 'text-white'}`}>
            {isCurrent ? '🔊 ' : ''}{song.title}
          </span>
          <span className="truncate text-xs text-slate-400">{unavailable ? t('No se puede reproducir en la app') : song.artist}</span>
          {song.reason && !unavailable && <span className="truncate text-[10px] font-bold text-emerald-300/80">{reasonLabel(song)}</span>}
        </span>
      </button>
      {inLibrary ? (
        onRemove && (
          <button
            type="button"
            onClick={() => onRemove(song.videoId)}
            aria-label={t('Quitar «{title}» del repertorio', { title: song.title })}
            className="shrink-0 rounded-full px-2 py-1 text-xs font-bold text-slate-500 hover:bg-slate-800 hover:text-rose-300"
          >
            ✕
          </button>
        )
      ) : (
        <button
          type="button"
          onClick={() => onAdd(song)}
          aria-label={t('Añadir «{title}» al repertorio', { title: song.title })}
          className="shrink-0 rounded-full border border-slate-700 px-2.5 py-1 text-xs font-black text-emerald-300 hover:border-emerald-400"
        >
          ＋
        </button>
      )}
    </li>
  );
}

function Browse({ lang, languageName, songs, history, currentSong, onPlay, onAdd, onRemove }) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState({ query: '', title: '', status: 'idle', songs: [], error: '' });
  const [featured, setFeatured] = useState({ lang: null, songs: [] });
  const [artists, setArtists] = useState({ lang: null, list: [] });
  const [forYou, setForYou] = useState({ key: null, status: 'idle', sections: [] });
  const scrollRef = useRef(null);
  const libraryIds = new Set(songs.map((song) => song.videoId));
  const language = languageName || lang;
  // «Para ti» se basa en las 3 últimas escuchadas.
  const seeds = history.slice(0, 3).map((song) => song.videoId);
  const seedsKey = `${lang}:${seeds.join(',')}`;

  useEffect(() => {
    let cancelled = false;
    fetchFeaturedSongs({ lang })
      .then((list) => !cancelled && setFeatured({ lang, songs: list }))
      .catch(() => !cancelled && setFeatured({ lang, songs: [] }));
    fetchMusicArtists({ lang })
      .then((list) => !cancelled && setArtists({ lang, list }))
      .catch(() => !cancelled && setArtists({ lang, list: [] }));
    return () => {
      cancelled = true;
    };
  }, [lang]);

  useEffect(() => {
    const ids = seedsKey.split(':')[1].split(',').filter(Boolean);
    if (!ids.length) return undefined;
    let cancelled = false;
    fetchSongsForYou({ lang, seeds: ids })
      .then((sections) => !cancelled && setForYou({ key: seedsKey, status: 'ready', sections }))
      .catch(() => !cancelled && setForYou({ key: seedsKey, status: 'error', sections: [] }));
    return () => {
      cancelled = true;
    };
  }, [lang, seedsKey]);

  async function runSearch(text, title) {
    setSearch({ query: text, title, status: 'loading', songs: [], error: '' });
    try {
      const results = await searchSongs({ query: text, lang });
      setSearch({ query: text, title, status: 'ready', songs: results, error: '' });
    } catch (error) {
      setSearch({
        query: text,
        title,
        status: 'error',
        songs: [],
        error: error.status === 429 ? t('Has buscado muchas canciones seguidas. Espera un poco y vuelve a intentarlo.') : t('No se pudo buscar. Revisa tu conexión e inténtalo otra vez.')
      });
    }
  }

  function submit(event) {
    event.preventDefault();
    const text = query.trim();
    if (text.length < 2) return;
    runSearch(text, t('Resultados para «{query}»', { query: text }));
  }

  function openArtist(artist) {
    setQuery(artist.name);
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    runSearch(artist.name, t('Canciones de {artist}', { artist: artist.name }));
  }

  const row = (song, { removable = false } = {}) => (
    <SongRow
      key={song.videoId}
      song={song}
      isCurrent={currentSong?.videoId === song.videoId}
      inLibrary={libraryIds.has(song.videoId)}
      onPlay={onPlay}
      onAdd={onAdd}
      onRemove={removable ? onRemove : null}
    />
  );
  const carouselProps = { libraryIds, currentSong, onPlay, onAdd };
  const featuredSongs = featured.lang === lang
    ? featured.songs.filter((song) => !isSongUnplayable(song.videoId))
    : [];
  // Mientras llegan las nuevas, siguen las anteriores del mismo idioma.
  const sameLanguage = Boolean(forYou.key?.startsWith(`${lang}:`));
  const forYouSections = sameLanguage ? forYou.sections : [];
  const forYouStatus = forYou.key === seedsKey ? forYou.status : (forYouSections.length ? 'ready' : 'loading');

  return (
    <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overflow-x-hidden p-4">
      <header>
        <h2 className="text-lg font-black text-white">🎵 Lingua Music</h2>
        <p className="text-xs text-slate-400">{t('Aprende {language} con canciones: la letra avanza mientras suena.', { language })}</p>
      </header>

      <form onSubmit={submit} role="search" className="flex gap-2">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('Busca por artista o canción')}
          aria-label={t('Busca por artista o canción')}
          maxLength={100}
          className="min-w-0 flex-1 rounded-full border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={query.trim().length < 2 || search.status === 'loading'}
          className="shrink-0 rounded-full bg-emerald-500 px-4 text-sm font-black text-slate-950 disabled:opacity-50"
        >
          🔍
        </button>
      </form>

      {search.status !== 'idle' && (
        <section className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="truncate text-sm font-black text-white">{search.title}</h3>
            <button
              type="button"
              onClick={() => setSearch({ query: '', title: '', status: 'idle', songs: [], error: '' })}
              aria-label={t('Cerrar resultados')}
              className="shrink-0 rounded-full px-2 py-0.5 text-xs font-bold text-slate-500 hover:bg-slate-800 hover:text-white"
            >
              ✕
            </button>
          </div>
          {search.status === 'loading' && <p className="py-3 text-xs text-slate-400">{t('Buscando canciones…')}</p>}
          {search.status === 'error' && <p role="alert" className="py-3 text-xs text-rose-300">{search.error}</p>}
          {search.status === 'ready' && !search.songs.length && <p className="py-3 text-xs text-slate-400">{t('No encontramos canciones. Prueba con otro nombre.')}</p>}
          <ul className="flex flex-col">{search.songs.filter((song) => !isSongUnplayable(song.videoId)).map((song) => row(song))}</ul>
        </section>
      )}

      <SongCarousel title={t('Escuchadas recientemente')} songs={history.slice(0, 12)} {...carouselProps} />

      <ForYouSections status={forYouStatus} sections={forYouSections} languageName={language} hasHistory={seeds.length > 0} {...carouselProps} />

      {featuredSongs.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="text-sm font-black text-white">{t('Recomendadas para empezar')}</h3>
          <ul className="flex flex-col">{featuredSongs.map((song) => row(song))}</ul>
        </section>
      )}

      <ArtistsSection artists={artists.lang === lang ? artists.list : []} languageName={language} onOpenArtist={openArtist} />

      <section className="flex flex-col gap-1">
        <h3 className="text-sm font-black text-white">{t('Tu repertorio')} · {language}</h3>
        {songs.length
          ? <ul className="flex flex-col">{songs.map((song) => row(song, { removable: true }))}</ul>
          : <p className="py-2 text-xs text-slate-400">{t('Aún no tienes canciones. Búscalas y pulsa ＋ para añadirlas.')}</p>}
      </section>

      <p className="text-[11px] text-slate-500">
        {t('Solo salen canciones que se pueden reproducir aquí. La letra se busca en los subtítulos de YouTube en {language}, luego en LRCLIB y en lyrics.ovh.', { language })}
      </p>
    </div>
  );
}

function LyricLine({ line, index, isActive, isPast, translation, matcher, onSeek, onWordTap, lineRef, synced = true }) {
  const pieces = line.text.split(/(\s+)/);
  if (!synced) {
    // Letra sin tiempos: se lee fija; cualquier palabra abre el diccionario.
    return (
      <div ref={lineRef} className="px-2 py-1 text-lg font-bold leading-snug text-slate-200">
        <p>
          {pieces.map((piece, pieceIndex) => (/^\s+$/.test(piece) ? piece : (
            <button
              type="button"
              key={pieceIndex}
              onClick={() => onWordTap(piece, line.text)}
              className={`rounded px-0.5 transition-colors ${matcher(piece) ? 'bg-amber-400 px-1 text-black' : 'hover:bg-white/20'}`}
            >
              {piece}
            </button>
          )))}
        </p>
        {translation && <p className="mt-0.5 text-sm font-normal text-slate-400">{translation}</p>}
      </div>
    );
  }
  return (
    <div
      ref={lineRef}
      role="button"
      tabIndex={0}
      onClick={() => onSeek(line)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSeek(line);
        }
      }}
      aria-current={isActive ? 'true' : undefined}
      aria-label={isActive ? undefined : t('Saltar a {time}: {text}', { time: formatTime(line.startSec), text: line.text })}
      className={`cursor-pointer rounded-xl px-2 py-1.5 transition-all duration-300 ${
        isActive ? 'scale-[1.02] text-[1.35rem] font-black leading-snug text-white' : `text-lg font-bold leading-snug ${isPast ? 'text-slate-600' : 'text-slate-400'} hover:text-slate-200`
      }`}
      data-index={index}
    >
      <p>
        {pieces.map((piece, pieceIndex) => {
          if (/^\s+$/.test(piece)) return piece;
          const vaultWord = matcher(piece);
          const highlight = vaultWord ? 'rounded bg-amber-400 px-1 text-black' : '';
          if (!isActive) return <span key={pieceIndex} className={highlight}>{piece}</span>;
          return (
            <button
              type="button"
              key={pieceIndex}
              onClick={(event) => {
                event.stopPropagation();
                onWordTap(piece, line.text);
              }}
              className={`rounded px-0.5 transition-colors ${highlight || 'hover:bg-white/20'}`}
            >
              {piece}
            </button>
          );
        })}
      </p>
      {translation && <p className={`mt-0.5 text-sm font-normal ${isActive ? 'text-slate-300' : 'text-slate-600'}`}>{translation}</p>}
    </div>
  );
}

function SongPlayer({ song, lang, uiLang, expanded, inLibrary, vaultWords, onExpand, onCollapse, onClose, onAdd, onRemove, onSelectWord, onUnplayable }) {
  const playerRef = useRef(null);
  const [time, setTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playerError, setPlayerError] = useState(false);
  const [lyrics, setLyrics] = useState({ videoId: null, status: 'loading', lines: [], synced: true, source: null });
  const [offset, setOffset] = useState(() => readOffset(song.videoId));
  const [translateSubtitles, setTranslateSubtitles] = useSubtitleTranslationToggle();
  const [translations, setTranslations] = useState({ key: null, lines: [] });
  const lineRefs = useRef([]);
  const lastManualScrollRef = useRef(0);

  const lines = useMemo(() => (lyrics.videoId === song.videoId ? lyrics.lines : []), [lyrics, song.videoId]);
  const lyricsStatus = lyrics.videoId === song.videoId ? lyrics.status : 'loading';
  const synced = lyrics.videoId === song.videoId && lyrics.synced;
  const lyricsSource = lyrics.videoId === song.videoId ? lyrics.source : null;
  // Letras externas sincronizadas: el usuario puede adelantarlas o retrasarlas.
  const canAdjustSync = synced && lyricsSource && lyricsSource !== 'youtube';
  const lyricTime = time - (canAdjustSync ? offset : 0);
  const matcher = useMemo(() => createVaultMatcher(vaultWords), [vaultWords]);
  const vaultHits = useMemo(() => findVaultWordsInLyrics(lines, matcher), [lines, matcher]);
  const activeIndex = synced ? findActiveLyricIndex(lines, lyricTime) : -1;
  const canTranslate = lang !== uiLang;
  const translationKey = `${song.videoId}:${lang}:${uiLang}`;
  const lineTranslations = translateSubtitles && canTranslate && translations.key === translationKey ? translations.lines : [];

  // Letra sincronizada de la canción.
  useEffect(() => {
    let cancelled = false;
    fetchSongLyrics({ videoId: song.videoId, lang })
      .then((result) => !cancelled && setLyrics({
        videoId: song.videoId,
        status: result.lines.length ? 'ready' : 'empty',
        lines: result.lines,
        synced: result.synced,
        source: result.source
      }))
      .catch(() => !cancelled && setLyrics({ videoId: song.videoId, status: 'error', lines: [], synced: false, source: null }));
    return () => {
      cancelled = true;
    };
  }, [lang, song.videoId]);

  // Traducción de la letra por bloques (solo si el usuario la activó).
  useEffect(() => {
    if (!translateSubtitles || !canTranslate || !lines.length) return undefined;
    let cancelled = false;
    (async () => {
      const result = [];
      for (const chunk of chunkLines(lines)) {
        try {
          result.push(...await fetchLineTranslations({ lines: chunk.map((line) => line.text), from: lang, to: uiLang }));
        } catch {
          result.push(...chunk.map(() => ''));
        }
        if (cancelled) return;
        setTranslations({ key: translationKey, lines: [...result] });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canTranslate, lang, lines, translateSubtitles, translationKey, uiLang]);

  // Tiempo de reproducción (para saber qué línea suena).
  useEffect(() => {
    if (!isPlaying) return undefined;
    const interval = setInterval(() => {
      try {
        const current = playerRef.current?.getCurrentTime?.();
        if (Number.isFinite(current)) setTime(current);
      } catch {
        // El reproductor aún no está listo.
      }
    }, TIME_POLL_MS);
    return () => clearInterval(interval);
  }, [isPlaying]);

  // La línea actual se mantiene centrada, salvo que el usuario esté moviendo la letra.
  useEffect(() => {
    if (!expanded || activeIndex < 0) return;
    if (Date.now() - lastManualScrollRef.current < MANUAL_SCROLL_PAUSE_MS) return;
    lineRefs.current[activeIndex]?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [activeIndex, expanded]);

  const opts = useMemo(() => ({
    width: '100%',
    height: '100%',
    playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1, cc_load_policy: 0, iv_load_policy: 3 }
  }), []);

  function changeOffset(delta) {
    const next = Math.round((offset + delta) * 10) / 10;
    setOffset(next);
    saveOffset(song.videoId, next);
  }

  function seek(line) {
    if (!Number.isFinite(line?.startSec)) return;
    const target = Math.max(0, line.startSec + (canAdjustSync ? offset : 0));
    try {
      playerRef.current?.seekTo?.(target, true);
      playerRef.current?.playVideo?.();
      setTime(target);
      lastManualScrollRef.current = 0;
    } catch {
      // El reproductor aún no está listo.
    }
  }

  function togglePlay() {
    try {
      if (isPlaying) playerRef.current?.pauseVideo?.();
      else playerRef.current?.playVideo?.();
    } catch {
      // El reproductor aún no está listo.
    }
  }

  function seekToWord(word) {
    const index = lines.findIndex((line) => line.text.split(/\s+/).some((piece) => matcher(piece) === word));
    if (index >= 0) seek(lines[index]);
  }

  const youtubeUrl = `https://www.youtube.com/watch?v=${song.videoId}`;

  return (
    <section className={expanded
      ? 'flex min-h-0 flex-1 flex-col'
      : 'flex shrink-0 items-center gap-2 border-t border-slate-800 bg-slate-900/95 p-2 backdrop-blur'}
    >
      {expanded && (
        <div className="flex shrink-0 items-center gap-2 px-3 py-2">
          <button type="button" onClick={onCollapse} aria-label={t('Volver a la lista de canciones')} className="rounded-full bg-slate-800 px-3 py-1.5 text-sm font-black text-slate-200">⌄</button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-black text-white">{song.title}</p>
            <p className="truncate text-xs text-slate-400">{song.artist}</p>
          </div>
          <button
            type="button"
            onClick={() => (inLibrary ? onRemove(song.videoId) : onAdd(song))}
            className={`shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-black ${inLibrary ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300' : 'border-slate-700 text-slate-200 hover:border-emerald-400'}`}
          >
            {inLibrary ? `✓ ${t('En tu repertorio')}` : `＋ ${t('Repertorio')}`}
          </button>
        </div>
      )}

      <div className={expanded ? 'aspect-video w-full shrink-0 bg-black' : 'h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-black'}>
        {playerError ? (
          <a href={youtubeUrl} target="_blank" rel="noreferrer" className="flex h-full w-full items-center justify-center p-2 text-center text-[11px] font-bold text-amber-300">
            {t('No se puede reproducir aquí. Ábrela en YouTube.')}
          </a>
        ) : (
          <YouTube
            videoId={song.videoId}
            opts={opts}
            className="h-full w-full"
            iframeClassName="h-full w-full"
            title={song.title}
            onReady={(event) => {
              playerRef.current = event.target;
              hideYouTubeCaptions(event.target);
            }}
            onStateChange={(event) => {
              setIsPlaying(event.data === 1);
              if (event.data === 1 || event.data === 3) hideYouTubeCaptions(event.target);
            }}
            onError={(event) => {
              setPlayerError(true);
              // No se puede reproducir fuera de YouTube: deja de ofrecerse (también a otros usuarios).
              if (UNPLAYABLE_ERRORS.has(event.data)) {
                reportUnplayableSong(song.videoId);
                onUnplayable?.(song.videoId);
              }
            }}
          />
        )}
      </div>

      {expanded ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 py-2">
            {canTranslate && (
              <button
                type="button"
                onClick={() => setTranslateSubtitles(!translateSubtitles)}
                aria-pressed={translateSubtitles}
                className={`rounded-full border px-3 py-1 text-[11px] font-bold ${translateSubtitles ? 'border-indigo-400 bg-indigo-500/20 text-indigo-200' : 'border-slate-700 text-slate-300'}`}
              >
                🌐 {t(translateSubtitles ? 'Ocultar traducción' : 'Traducir letra')}
              </button>
            )}
            {lyricsSource && (
              <span className="text-[10px] text-slate-500">
                {t('Letra: {source}', { source: SOURCE_LABELS[lyricsSource] || lyricsSource })}
                {!synced ? ` · ${t('sin sincronizar')}` : ''}
              </span>
            )}
            {canAdjustSync && (
              <span className="flex items-center gap-1 text-[10px] text-slate-400">
                {t('Sincronía')}
                <button type="button" onClick={() => changeOffset(-OFFSET_STEP)} aria-label={t('Letra antes')} className="rounded bg-slate-800 px-1.5 py-0.5 font-black text-slate-200">−</button>
                <span className="w-10 text-center tabular-nums">{offset > 0 ? '+' : ''}{offset.toFixed(1)} s</span>
                <button type="button" onClick={() => changeOffset(OFFSET_STEP)} aria-label={t('Letra después')} className="rounded bg-slate-800 px-1.5 py-0.5 font-black text-slate-200">+</button>
              </span>
            )}
            {vaultHits.length > 0 && (
              <span className="flex flex-wrap items-center gap-1 text-[11px] text-slate-400">
                🎯 {t('De tu bóveda:')}
                {vaultHits.map((word) => (
                  <button key={word} type="button" onClick={() => seekToWord(word)} className="rounded bg-amber-400 px-1.5 font-black text-black">
                    {word}
                  </button>
                ))}
              </span>
            )}
          </div>
          <div
            className="min-h-0 flex-1 overflow-y-auto px-3 pb-24 pt-2"
            onWheel={() => { lastManualScrollRef.current = Date.now(); }}
            onTouchMove={() => { lastManualScrollRef.current = Date.now(); }}
          >
            {lyricsStatus === 'loading' && <p className="py-8 text-center text-sm text-slate-400">{t('Cargando letra…')}</p>}
            {lyricsStatus === 'empty' && (
              <p className="py-8 text-center text-sm text-slate-400">
                {t('No encontramos la letra de esta canción (ni en YouTube, ni en LRCLIB, ni en lyrics.ovh). Puedes escucharla igual o buscar otra versión.')}
              </p>
            )}
            {lyricsStatus === 'error' && (
              <p role="alert" className="py-8 text-center text-sm text-rose-300">{t('No se pudo cargar la letra. Inténtalo más tarde.')}</p>
            )}
            {lyricsStatus === 'ready' && (
              <div className="flex flex-col gap-1">
                {lines.map((line, index) => (
                  <LyricLine
                    key={`${line.startSec}-${index}`}
                    line={line}
                    index={index}
                    isActive={index === activeIndex}
                    isPast={activeIndex >= 0 ? index < activeIndex : line.endSec < lyricTime}
                    translation={lineTranslations[index]}
                    matcher={matcher}
                    synced={synced}
                    onSeek={seek}
                    onWordTap={(word, sentenceContext) => onSelectWord({ word: word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), sentenceContext })}
                    lineRef={(element) => { lineRefs.current[index] = element; }}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          <button type="button" onClick={onExpand} className="flex min-w-0 flex-1 flex-col text-left">
            <span className="truncate text-sm font-bold text-white">{song.title}</span>
            <span className="truncate text-xs text-slate-400">
              {song.artist}
              {activeIndex >= 0 && lines[activeIndex] ? ` · ${lines[activeIndex].text}` : ''}
            </span>
          </button>
          <button type="button" onClick={togglePlay} aria-label={t(isPlaying ? 'Pausar' : 'Reproducir')} className="shrink-0 rounded-full bg-white px-3 py-2 text-sm font-black text-black">
            {isPlaying ? '❚❚' : '▶'}
          </button>
          <button type="button" onClick={onClose} aria-label={t('Cerrar la canción')} className="shrink-0 px-1 text-sm font-bold text-slate-500 hover:text-slate-200">✕</button>
        </>
      )}
    </section>
  );
}

/**
 * Pestaña de inmersión en modo Lingua Music. `songs`: repertorio del idioma. `currentSong` vive
 * en App para que la canción elegida se recuerde al cambiar de pestaña.
 */
export default function MusicView({
  lang,
  languageName,
  uiLang,
  songs,
  history,
  currentSong,
  vaultWords,
  onPlaySong,
  onAddSong,
  onRemoveSong,
  onSelectWord
}) {
  const [expanded, setExpanded] = useState(true);
  // Cambia al detectar una canción no reproducible: vuelve a pintar las listas sin ella.
  const [, setUnplayableCount] = useState(0);
  const inLibrary = Boolean(currentSong && songs.some((song) => song.videoId === currentSong.videoId));

  function play(song) {
    onPlaySong(song);
    setExpanded(true);
  }

  return (
    <div className="app-view flex h-full w-full flex-col overflow-hidden bg-slate-950">
      {(!currentSong || !expanded) && (
        <Browse
          lang={lang}
          languageName={languageName}
          songs={songs}
          history={history}
          currentSong={currentSong}
          onPlay={play}
          onAdd={onAddSong}
          onRemove={onRemoveSong}
        />
      )}
      {currentSong && (
        <SongPlayer
          key={`${lang}:${currentSong.videoId}`}
          song={currentSong}
          lang={lang}
          uiLang={uiLang}
          expanded={expanded}
          inLibrary={inLibrary}
          vaultWords={vaultWords}
          onExpand={() => setExpanded(true)}
          onCollapse={() => setExpanded(false)}
          onClose={() => onPlaySong(null)}
          onAdd={onAddSong}
          onRemove={onRemoveSong}
          onSelectWord={onSelectWord}
          onUnplayable={() => setUnplayableCount((value) => value + 1)}
        />
      )}
    </div>
  );
}
