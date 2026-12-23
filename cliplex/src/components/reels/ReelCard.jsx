import { useEffect, useMemo, useRef, useState } from 'react';
import YouTube from 'react-youtube';
import ReelActionsMenu from './ReelActionsMenu.jsx';
import TranscriptLyrics from './TranscriptLyrics.jsx';
import useFitMode from '../../hooks/useFitMode.js';
import { useLineTranslations, useSubtitleTranslationToggle } from '../../hooks/useSubtitleTranslation.js';
import { shouldSaveData } from '../../utils/dataSaver.js';
import { getReelClipKey } from '../../utils/reelClipKey.js';
import { t } from '../../i18n/index.js';

// Margen para resaltar la línea un poco antes de que se escuche (el reloj del iframe llega con retraso).
const LINE_LEAD_SEC = 0.2;
const LINE_SYNC_INTERVAL_MS = 200;
// Encuadre "Ancho": separación entre el borde inferior del video y el subtítulo.
const SUBTITLE_GAP_PX = 8;
// Encuadre "Alto": ampliación máxima del video 16:9. En reels altos se queda en este valor
// (aspecto original); en reels bajos o anchos se usa la escala exacta que cubre el alto.
const MAX_HEIGHT_FIT_SCALE = 1.85;

// Escala que hace que un video 16:9 (encajado dentro del iframe) cubra todo el contenedor.
function getHeightFitScale(width, height) {
  if (!width || !height) return MAX_HEIGHT_FIT_SCALE;
  const coverScale = Math.max((height * 16) / (width * 9), (width * 9) / (height * 16));
  return Math.round(Math.min(MAX_HEIGHT_FIT_SCALE, Math.max(1, coverScale)) * 100) / 100;
}

// Encuadre "Ancho": el mayor tamaño 16:9 que cabe completo (sin recortes) dentro del reel.
function getWidthFitSize(width, height) {
  if (!width || !height) return null;
  const fittedWidth = Math.min(width, (height * 16) / 9);
  return { width: Math.round(fittedWidth), height: Math.round((fittedWidth * 9) / 16) };
}

// Calidad: YouTube elige la resolución según el tamaño del iframe en píxeles CSS (medido: la
// densidad de pantalla NO cuenta) y el ancho de banda; setPlaybackQuality/vq ya no hacen nada.
// Medido con un video HD en un móvil emulado (densidad 3):
//   iframe de 220–360 px de alto → 480p · 480–900 px → 720p · 1080 px → 1080p.
// En un reel el video mide ~220–400 px CSS, así que YouTube se quedaba en 480p y se veía
// borroso en pantallas de alta densidad. Por eso el iframe se renderiza con tantos píxeles CSS
// como píxeles físicos ocupa el video (entre 480 y 1080) y se reduce con transform: scale;
// dentro del iframe solo cuenta su tamaño sin transformar.
// No retrasa el arranque: YouTube siempre empieza en ~480p y sube a HD a los 2–3 s, y baja
// solo si la red no da (medido sin cortes incluso a 2 Mbps).
const MIN_IFRAME_HEIGHT = 480; // → 720p
const MAX_IFRAME_HEIGHT = 1080; // → 1080p
const DATA_SAVER_MAX_IFRAME_HEIGHT = 720; // → 720p con ahorro de datos
// La precarga del siguiente video empieza cuando el activo lleva este tiempo reproduciéndose.
const PRELOAD_AFTER_PLAYING_MS = 1500;

// Rectángulo 16:9 que ocupa el video en el reel (centrado; lo que sobra se recorta).
function getVideoRect(fitMode, cardWidth, cardHeight) {
  if (!cardWidth || !cardHeight) return null;
  if (fitMode === 'width') return getWidthFitSize(cardWidth, cardHeight);
  // "Alto": mismo encuadre de siempre, un 16:9 encajado en el reel ampliado por la escala.
  const scale = getHeightFitScale(cardWidth, cardHeight);
  const boxWidth = cardWidth * scale;
  const boxHeight = cardHeight * scale;
  const width = Math.min(boxWidth, (boxHeight * 16) / 9);
  return { width: Math.round(width), height: Math.round((width * 9) / 16) };
}

// Cuánto más grande se renderiza el iframe respecto a lo que se ve: su alto en px CSS pasa a
// ser el alto del video en píxeles físicos, acotado a [480, 1080].
function getRenderScale(videoHeight) {
  if (!videoHeight) return 1;
  const pixelRatio = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const maxHeight = shouldSaveData() ? DATA_SAVER_MAX_IFRAME_HEIGHT : MAX_IFRAME_HEIGHT;
  const targetHeight = Math.min(maxHeight, Math.max(MIN_IFRAME_HEIGHT, videoHeight * pixelRatio));
  return Math.max(1, Math.round((targetHeight / videoHeight) * 100) / 100);
}

function findActiveLineIndex(lines, currentTime) {
  let activeIndex = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].startSec <= currentTime + LINE_LEAD_SEC) activeIndex = index;
    else break;
  }
  return activeIndex;
}

function getMountedPlayer(player, isReady) {
  if (!player || !isReady) return null;
  try {
    return player.getIframe?.()?.isConnected ? player : null;
  } catch {
    return null;
  }
}

// Oculta los subtítulos propios de YouTube (los que se dibujan sobre el video): la app ya
// muestra los suyos. YouTube los activa según las preferencias de la cuenta del usuario, y su
// módulo puede cargarse tarde, así que se llama al estar listo, al reproducir y en onApiChange.
function hideYouTubeCaptions(player) {
  try {
    player.unloadModule?.('captions');
    player.unloadModule?.('cc');
  } catch {
    // El reproductor aún no admite la llamada: se reintenta en el siguiente evento.
  }
}

export default function ReelCard({
  clip,
  keyword,
  isActive,
  // Con reproductor pero sin estar activa = precarga (la tarjeta siguiente): el video se carga
  // en silencio y queda pausado en el inicio del clip, para arrancar al instante al llegar.
  shouldMountPlayer = true,
  hideTranslation = false,
  // Modo reto: la palabra buscada sale tapada en el subtítulo hasta que se toca.
  hideKeyword = false,
  // Idioma del clip y de la interfaz: la traducción de subtítulos va del primero al segundo.
  sourceLang,
  uiLang,
  onWordTap,
  onRemove,
  onReportSubtitles,
  // Aviso al feed cuando el video activo ya se ve (con la clave del clip).
  onPlaybackStarted,
}) {
  const playerRef = useRef(null);
  const cardRef = useRef(null);
  const isPlayerReadyRef = useRef(false);
  const isActiveRef = useRef(isActive);
  // Precarga: 'idle' → 'priming' (reproduciendo en silencio para llenar el búfer) → 'primed'.
  const primeStateRef = useRef('idle');
  useEffect(() => {
    isActiveRef.current = isActive;
  }, [isActive]);

  const [isPlayerReady, setIsPlayerReady] = useState(false);
  // El iframe se muestra solo cuando ya reproduce: hasta entonces se ve la miniatura.
  const [hasStartedPlaying, setHasStartedPlaying] = useState(false);
  const [playerReadyVersion, setPlayerReadyVersion] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  // 'height' = llena el alto y recorta horizontales | 'width' = ajusta al ancho sin recortar.
  // Compartido por todos los reels: el encuadre elegido se mantiene de un video a otro.
  const [fitMode, setFitMode] = useFitMode();
  const [cardSize, setCardSize] = useState({ width: 0, height: 0 });
  const videoRect = getVideoRect(fitMode, cardSize.width, cardSize.height);
  const renderScale = videoRect ? getRenderScale(videoRect.height) : 1;

  // Recalcula el encuadre cuando cambia el tamaño del reel (ventana, rotación, marco).
  useEffect(() => {
    const card = cardRef.current;
    if (!card || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      setCardSize((current) => (
        current.width === width && current.height === height ? current : { width, height }
      ));
    });
    observer.observe(card);
    return () => observer.disconnect();
  }, []);
  const [activeLineIndex, setActiveLineIndex] = useState(-1);

  const clipLines = clip?.lines;
  const clipSentence = clip?.targetSentence;
  const clipStartSec = clip?.startSec || 0;
  const clipEndSec = clip?.endSec || 0;
  const lines = useMemo(() => (
    Array.isArray(clipLines) && clipLines.length
      ? clipLines
      : clipSentence
        ? [{ text: clipSentence, startSec: clipStartSec, endSec: clipEndSec }]
        : []
  ), [clipEndSec, clipLines, clipSentence, clipStartSec]);

  // Traducción de los subtítulos (botón de arriba): se pide solo para el video que se está viendo.
  const [translateSubtitles, setTranslateSubtitles] = useSubtitleTranslationToggle();
  const canTranslate = Boolean(sourceLang && uiLang && sourceLang !== uiLang);
  const lineTranslation = useLineTranslations({
    active: translateSubtitles && isActive && canTranslate,
    lines,
    from: sourceLang,
    to: uiLang
  });

  // Sincroniza la línea resaltada con el tiempo del reproductor.
  useEffect(() => {
    if (!isActive || !lines.length) return undefined;

    const interval = setInterval(() => {
      const player = getMountedPlayer(playerRef.current, isPlayerReadyRef.current);
      if (!player) return;
      try {
        const nextIndex = findActiveLineIndex(lines, player.getCurrentTime());
        setActiveLineIndex((current) => (current === nextIndex ? current : nextIndex));
      } catch {
        // Ignora errores transitorios del widget de YouTube
      }
    }, LINE_SYNC_INTERVAL_MS);

    return () => clearInterval(interval);
  }, [isActive, lines, shouldMountPlayer]);

  // Respaldo por si se pierde el evento PLAYING (p. ej. si ya reproducía al registrarse el
  // listener): en cuanto el reproductor avanza, se muestra el video y se oculta la miniatura.
  useEffect(() => {
    if (!shouldMountPlayer || !isPlayerReady || hasStartedPlaying) return undefined;
    const interval = setInterval(() => {
      const player = getMountedPlayer(playerRef.current, isPlayerReadyRef.current);
      if (!player) return;
      try {
        if (player.getPlayerState() === 1) setHasStartedPlaying(true);
      } catch {
        // Ignora errores transitorios del widget de YouTube
      }
    }, 250);
    return () => clearInterval(interval);
  }, [hasStartedPlaying, isPlayerReady, shouldMountPlayer]);

  useEffect(() => {
    if (!shouldMountPlayer || !isPlayerReady || !clip?.videoId) return undefined;

    let frameId;
    let attempts = 0;
    const syncPlayer = () => {
      const player = getMountedPlayer(playerRef.current, isPlayerReadyRef.current);
      if (!player) {
        attempts += 1;
        if (attempts < 60) frameId = requestAnimationFrame(syncPlayer);
        return;
      }

      try {
        player.setPlaybackRate(playbackRate);
        // El inicio ya va en playerVars.start: un seekTo extra obligaría a volver a cargar.
        if (isActive) {
          // Si venía precargado, estaba en silencio.
          primeStateRef.current = 'primed';
          player.unMute();
          player.playVideo();
        } else if (primeStateRef.current === 'idle') {
          // Precarga: reproducir en silencio hasta que arranque (ver onStateChange), así el
          // búfer y el decodificador quedan listos. Arrancar después tarda ~0,1–0,3 s en vez
          // de 1,5–3 s (medido en móvil emulado, 4G y 2 Mbps).
          primeStateRef.current = 'priming';
          player.mute();
          player.playVideo();
        } else if (primeStateRef.current === 'primed') {
          player.pauseVideo();
        }
      } catch {
        // El iframe puede desmontarse entre la comprobación y el comando.
      }
    };

    frameId = requestAnimationFrame(syncPlayer);
    return () => cancelAnimationFrame(frameId);
  }, [clip?.videoId, isActive, isPlayerReady, playerReadyVersion, playbackRate, shouldMountPlayer]);

  // Se avisa unos segundos después de arrancar: para entonces YouTube ya midió la red y subió
  // a HD, y la precarga del siguiente se hace en esa calidad (si se precarga antes, se queda
  // con ~20 s de búfer en 480p y al deslizar se ve en baja calidad hasta agotarlo).
  const clipKey = getReelClipKey(clip);
  useEffect(() => {
    if (!isActive || !hasStartedPlaying) return undefined;
    const timer = setTimeout(() => onPlaybackStarted?.(clipKey), PRELOAD_AFTER_PLAYING_MS);
    return () => clearTimeout(timer);
  }, [clipKey, hasStartedPlaying, isActive, onPlaybackStarted]);

  // Al desmontar el reproductor (la tarjeta deja de estar activa) se reinicia su estado,
  // para que al volver se vea la miniatura hasta que el nuevo iframe reproduzca.
  const [wasPlayerMounted, setWasPlayerMounted] = useState(shouldMountPlayer);
  if (wasPlayerMounted !== shouldMountPlayer) {
    setWasPlayerMounted(shouldMountPlayer);
    if (!shouldMountPlayer) {
      setIsPlayerReady(false);
      setHasStartedPlaying(false);
    }
  }
  useEffect(() => {
    if (shouldMountPlayer) return;
    playerRef.current = null;
    isPlayerReadyRef.current = false;
    primeStateRef.current = 'idle';
  }, [shouldMountPlayer]);

  useEffect(() => {
    if (!isActive || !clip?.endSec) return;

    const interval = setInterval(() => {
      const player = getMountedPlayer(playerRef.current, isPlayerReadyRef.current);
      if (!player) return;

      try {
        if (typeof player.getCurrentTime === 'function') {
          const current = player.getCurrentTime();
          const start = clip.startSec || 0;
          if (current >= clip.endSec) {
            const wasPlaying = [1, 3].includes(player.getPlayerState());
            player.seekTo(start, true);
            if (wasPlaying) player.playVideo();
          } else if (current < start - 0.5) {
            player.seekTo(start, true);
          }
        }
      } catch {
        // Ignora errores transitorios del widget de YouTube
      }
    }, 300);

    return () => clearInterval(interval);
  }, [isActive, clip?.startSec, clip?.endSec, shouldMountPlayer]);

  const handleSpeedChange = (speed) => {
    setPlaybackRate(speed);
    const player = getMountedPlayer(playerRef.current, isPlayerReadyRef.current);
    if (player && typeof player.setPlaybackRate === 'function') {
      try {
        player.setPlaybackRate(speed);
      } catch {
        // Ignora si el video actual no soporta esa velocidad
      }
    }
  };

  const togglePlayback = () => {
    const player = getMountedPlayer(playerRef.current, isPlayerReadyRef.current);
    if (!player) return;

    try {
      const state = player.getPlayerState();
      if (state === 1 || state === 3) {
        player.pauseVideo();
      } else {
        player.playVideo();
      }
    } catch {
      // Ignora errores transitorios del reproductor
    }
  };

  const pausePlayer = () => {
    const player = getMountedPlayer(playerRef.current, isPlayerReadyRef.current);
    try {
      player?.pauseVideo();
    } catch {
      // Ignora errores transitorios del reproductor
    }
  };

  const handleRemove = () => {
    const confirmed = window.confirm(
      t('¿Eliminar este video para todos? No volverá a aparecer en ningún dispositivo.')
    );
    if (!confirmed) return;
    pausePlayer();
    onRemove?.();
  };

  const youtubeUrl = clip?.videoId
    ? `https://www.youtube.com/watch?v=${clip.videoId}${clip.startSec ? `&t=${Math.floor(clip.startSec)}s` : ''}`
    : null;

  const seekToLine = (line, index) => {
    // No saltar antes del inicio del clip: el bucle lo devolvería al comienzo.
    const target = Math.max(line.startSec, clip?.startSec || 0);
    setActiveLineIndex(index);
    const player = getMountedPlayer(playerRef.current, isPlayerReadyRef.current);
    if (!player) return;
    try {
      player.seekTo(target, true);
      player.playVideo();
    } catch {
      // Ignora errores transitorios del reproductor
    }
  };

  const handleScreenClick = (event) => {
    if (event.target.closest('button, a, input, select, textarea, [data-no-playback-toggle]')) return;
    togglePlayback();
  };

  // Opciones estables: react-youtube destruye y recrea el iframe si cambian. El reproductor
  // solo se monta en la tarjeta activa, así que siempre arranca solo (autoplay).
  const opts = useMemo(() => ({
    width: '100%',
    height: '100%',
    playerVars: {
      // Sin autoplay: lo arranca syncPlayer (con sonido si es la tarjeta activa, en silencio si
      // es una precarga). Cambiar playerVars recrearía el iframe al pasar de precarga a activa.
      autoplay: 0,
      start: Math.floor(clipStartSec),
      ...(clipEndSec ? { end: Math.ceil(clipEndSec) } : {}),
      controls: 0,
      // 0: no forzar los subtítulos de YouTube (ver hideYouTubeCaptions).
      cc_load_policy: 0,
      modestbranding: 1,
      rel: 0,
      playsinline: 1,
      enablejsapi: 1,
      iv_load_policy: 3,
      disablekb: 1,
      ...(typeof window !== 'undefined'
        && !['localhost', '127.0.0.1'].includes(window.location.hostname)
        ? { origin: window.location.origin }
        : {}),
    },
  }), [clipEndSec, clipStartSec]);

  // Capas (de abajo arriba): miniatura z-0 → video z-10 → degradado z-[15] → controles z-20.
  // El marco tiene el tamaño visible del video y va centrado (siempre posicionado, para no
  // quedar debajo de la miniatura). Dentro, el iframe mide `renderScale` veces más y se
  // reduce con transform, para que YouTube sirva más resolución (ver getRenderScale).
  const isVideoVisible = shouldMountPlayer && hasStartedPlaying;
  const frameStyle = videoRect
    ? {
      width: videoRect.width,
      height: videoRect.height,
      left: (cardSize.width - videoRect.width) / 2,
      top: (cardSize.height - videoRect.height) / 2
    }
    : undefined;
  const playerStyle = videoRect
    ? {
      width: videoRect.width * renderScale,
      height: videoRect.height * renderScale,
      transform: `scale(${1 / renderScale})`,
      transformOrigin: '0 0'
    }
    : undefined;
  const thumbnail = clip?.videoId ? (
    <img
      src={`https://i.ytimg.com/vi/${clip.videoId}/hqdefault.jpg`}
      alt={clip.title || keyword}
      decoding="async"
      fetchPriority={isActive ? 'high' : 'low'}
      loading={isActive ? 'eager' : 'lazy'}
      aria-hidden={isVideoVisible}
      className={`absolute inset-0 z-0 w-full h-full pointer-events-none transition-opacity duration-300 ${
        fitMode === 'height' ? 'object-cover scale-110' : 'object-contain'
      } ${isVideoVisible ? 'opacity-0' : 'opacity-80'}`}
    />
  ) : null;

  return (
    <div
      ref={cardRef}
      className="w-full h-full relative bg-black overflow-hidden flex items-center justify-center"
      onClick={handleScreenClick}
    >
      {clip?.videoId ? (
        <>
          {/* Miniatura: se ve al instante y mientras el video carga. */}
          {thumbnail}
          {/* Se espera a medir el reel: así el iframe nace ya con su tamaño final. */}
          {shouldMountPlayer && videoRect && (
          <div
            className={`absolute z-10 overflow-hidden pointer-events-none transition-opacity duration-300 ${
              isVideoVisible ? 'opacity-100' : 'opacity-0'
            }`}
            style={frameStyle}
          >
            <div style={playerStyle}>
            <YouTube
              key={clip.id || clip.videoId}
              videoId={clip.videoId}
              opts={opts}
              className="w-full h-full"
              iframeClassName="w-full h-full"
              onReady={(e) => {
                playerRef.current = e.target;
                hideYouTubeCaptions(e.target);
                try {
                  e.target.addEventListener?.('onApiChange', () => hideYouTubeCaptions(e.target));
                } catch {
                  // Sin onApiChange basta con ocultarlos al reproducir.
                }
                isPlayerReadyRef.current = true;
                setIsPlayerReady(true);
                setPlayerReadyVersion((version) => version + 1);
              }}
              onStateChange={(e) => {
                if (!getMountedPlayer(e.target, isPlayerReadyRef.current)) return;
                if (e.data === 1 || e.data === 3) hideYouTubeCaptions(e.target);
                if (e.data === 1) setHasStartedPlaying(true);
                // Precarga lista: se deja pausado en el inicio del clip (con el primer fotograma).
                if (e.data === 1 && !isActiveRef.current && primeStateRef.current === 'priming') {
                  primeStateRef.current = 'primed';
                  e.target.pauseVideo();
                  e.target.seekTo(clip.startSec || 0, true);
                  return;
                }
                if (e.data === 0 && isActiveRef.current) {
                  e.target.seekTo(clip.startSec || 0, true);
                  e.target.playVideo();
                }
              }}
              onPlaybackQualityChange={(e) => {
                if (import.meta.env.DEV) {
                  console.info(`[Reel] ${clip.videoId}: calidad ${e.data} (iframe ×${renderScale}).`);
                }
              }}
            />
            </div>
          </div>
          )}
        </>
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center bg-slate-950 text-slate-400 px-6 text-center">
          <p className="text-sm font-semibold text-amber-300">
            {t('No se encontró un video real para este clip')}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {t('Prueba con el siguiente video.')}
          </p>
        </div>
      )}

      {/* Gradiente para mejorar contraste de texto */}
      <div className="absolute inset-0 z-[15] bg-gradient-to-b from-black/40 via-transparent via-60% to-black/70 pointer-events-none" />

      {/* Controles superiores: creador a la izquierda; a la derecha encuadre, velocidad y acciones.
          Las acciones van en la misma columna para que nunca se monten sobre los controles
          cuando estos ocupan dos filas en pantallas estrechas. */}
      <div className="absolute top-0 left-0 right-0 z-[25] p-[clamp(0.5rem,1.5cqh,0.75rem)] flex items-start justify-between gap-2">
        <span className="min-w-0 max-w-[40%] shrink truncate text-xs font-bold text-white bg-black/60 px-2.5 py-1 rounded-full backdrop-blur-md">
          {clip?.creator || '@youtube'}
        </span>

        <div className="flex min-w-0 flex-col items-end gap-2">
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {/* Selector de encuadre: Alto (recorte vertical) vs Ancho (completo) */}
            <div className="flex bg-black/70 p-0.5 rounded-lg border border-white/10 backdrop-blur-md">
              <button
                type="button"
                onClick={() => setFitMode('height')}
                className={`text-[10px] font-bold px-2 py-0.5 rounded transition-colors ${
                  fitMode === 'height' ? 'bg-amber-400 text-black' : 'text-slate-300'
                }`}
                title={t('Ajustar al alto (recorta los lados)')}
              >
                {t('Alto')}
              </button>
              <button
                type="button"
                onClick={() => setFitMode('width')}
                className={`text-[10px] font-bold px-2 py-0.5 rounded transition-colors ${
                  fitMode === 'width' ? 'bg-amber-400 text-black' : 'text-slate-300'
                }`}
                title={t('Ajustar al ancho (sin recortar)')}
              >
                {t('Ancho')}
              </button>
            </div>

            {/* Traducción de subtítulos: muestra la traducción bajo el subtítulo original */}
            {canTranslate && (
              <button
                type="button"
                onClick={() => setTranslateSubtitles(!translateSubtitles)}
                aria-pressed={translateSubtitles}
                title={translateSubtitles ? t('Ocultar la traducción de los subtítulos') : t('Mostrar la traducción bajo los subtítulos')}
                className={`rounded-lg border border-white/10 px-2 py-1 text-[10px] font-bold backdrop-blur-md transition-colors ${
                  translateSubtitles ? 'bg-amber-400 text-black' : 'bg-black/70 text-slate-300'
                }`}
              >
                文A {t('Traducir')}
              </button>
            )}

            {/* Velocidad de reproducción */}
            <div className="flex bg-black/70 p-0.5 rounded-lg border border-white/10 backdrop-blur-md">
              {[0.75, 1, 1.25].map((spd) => (
                <button
                  type="button"
                  key={spd}
                  onClick={() => handleSpeedChange(spd)}
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                    playbackRate === spd ? 'bg-amber-400 text-black' : 'text-slate-300'
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>

          {/* Menú ⋮: abrir en YouTube, reportar subtítulos y eliminar. */}
          {clip?.videoId && (
            <ReelActionsMenu
              key={clip.videoId}
              videoId={clip.videoId}
              youtubeUrl={youtubeUrl}
              isActive={isActive}
              canReport={lines.length > 0}
              onOpenYoutube={pausePlayer}
              onReportSubtitles={onReportSubtitles}
              onRemove={onRemove ? handleRemove : undefined}
            />
          )}
        </div>
      </div>

      {/* Letra sincronizada con el video */}
      {lines.length > 0 && (
        <TranscriptLyrics
          lines={lines}
          keyword={keyword}
          keywordForms={clip?.keywordForms}
          activeIndex={activeLineIndex}
          translation={clip?.translation}
          hideTranslation={hideTranslation}
          hideKeyword={hideKeyword}
          lineTranslations={lineTranslation.translations}
          lineTranslationStatus={translateSubtitles && canTranslate ? lineTranslation.status : 'idle'}
          // Ancho: justo debajo del video. Alto: abajo del todo, sobre el video.
          topOffset={fitMode === 'width' && videoRect
            ? (cardSize.height + videoRect.height) / 2 + SUBTITLE_GAP_PX
            : undefined}
          onSeekLine={seekToLine}
          onWordTap={onWordTap}
        />
      )}
    </div>
  );
}