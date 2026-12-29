import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Header from './components/layout/Header.jsx';
import BottomNav from './components/layout/BottomNav.jsx';
import FrictionView from './components/friction/FrictionView.jsx';
import ImportView from './components/import/ImportView.jsx';
import WordModal from './components/modals/WordModal.jsx';
import ProfileView from './components/profile/ProfileView.jsx';
import ReelsFeed from './components/reels/ReelsFeed.jsx';
import SrsView from './components/srs/SrsView.jsx';
import VaultView from './components/vault/VaultView.jsx';
import WordVideosView from './components/vault/WordVideosView.jsx';
import EvaluationView from './components/evaluation/EvaluationView.jsx';
import MusicView from './components/music/MusicView.jsx';
import TeamBoundary from './components/team/TeamBoundary.jsx';
import useMusicLibrary from './hooks/useMusicLibrary.js';
import { UI_TRANSLATIONS } from './config/translations.js';
import { LANGUAGES } from './config/languages.js';
import useBackgroundRefill from './hooks/useBackgroundRefill.js';
import useBlockedVideos from './hooks/useBlockedVideos.js';
import useVault from './hooks/useVault.js';
import useCardGeneration from './hooks/useCardGeneration.js';
import { needsGeneratedContent } from './utils/flashcards.js';
import useProfileSettings from './hooks/useProfileSettings.js';
import useLastSession, { readLastSession } from './hooks/useLastSession.js';
import { setUiLanguage, t } from './i18n/index.js';
import useWordClips from './hooks/useWordClips.js';
import useWeeklyEvaluation from './hooks/useWeeklyEvaluation.js';
import { limitClipsForStatus, sortByFeedPriority } from './utils/weeklyEvaluation.js';
import { bringWordCloser, interleaveByWord } from './utils/feedMix.js';
import useDailyProgress from './hooks/useDailyProgress.js';
import useRecentlyWatched from './hooks/useRecentlyWatched.js';
import { getReelClipKey } from './utils/reelClipKey.js';
import { getNoveltyRank, orderByNovelty } from './utils/recentlyWatched.js';
import { blockClip, fetchWordClips, importVideo, peekWordClips, prefetchWordClips, reportClipSubtitles } from './services/apiClient.js';
import { playLocalPronunciation, preloadPronunciations, stopPronunciation } from './services/pronunciationAudio.js';

const EMPTY_VAULT = [];
const EMPTY_STATUSES = {};
// Feed de la bóveda: al empezar se cargan estas palabras (una tras otra, la primera se ve en
// cuanto llega); el resto se sigue cargando en segundo plano, de una en una, y se intercala
// por rondas (ver interleaveByWord) para que todas las palabras elegidas salgan pronto.
const FEED_INITIAL_WORDS = 2;
// Los avisos de error del feed se ocultan solos pasado este tiempo.
const NOTICE_TIMEOUT_MS = 8000;
const FEED_RETRY_DELAY_MS = 5 * 60 * 1000;

function getClipKey(clip) {
  return `${clip.videoId}:${clip.startSec || 0}`;
}
function shuffleClips(clips) {
  const shuffled = [...clips];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[randomIndex]] = [shuffled[randomIndex], shuffled[index]];
  }
  return shuffled;
}

export default function App() {
  // Sin inicio de sesión: el dispositivo es el perfil y la app abre directamente en el feed,
  // con los ajustes que el usuario dejó la última vez.
  const {
    profileId: activeProfileId,
    settings: profileSettings,
    storageError: profileStorageError,
    updateSettings: updateProfileSettings
  } = useProfileSettings();
  const [lastSession] = useState(readLastSession);
  const [clipRemovalError, setClipRemovalError] = useState('');
  const [uiLang, setUiLang] = useState(lastSession.uiLang);
  // Idioma de la interfaz: se fija antes de pintar, así todos los textos (t()) salen en él.
  setUiLanguage(uiLang);
  // El idioma de la última vez, si sigue marcado en "Idiomas en aprendizaje".
  const [targetLang, setTargetLang] = useState(() => (
    profileSettings.learningLanguages.includes(lastSession.targetLang)
      ? lastSession.targetLang
      : profileSettings.learningLanguages[0]
  ));
  const [mixedClips, setMixedClips] = useState([]);
  const [isSearchingVault, setIsSearchingVault] = useState(false);
  // Carga en segundo plano del resto de palabras del feed: { loaded, total }.
  const [feedLoadProgress, setFeedLoadProgress] = useState(null);
  const [vaultSearchError, setVaultSearchError] = useState('');
  const [dismissedNotice, setDismissedNotice] = useState('');
  const autoSearchedVaultWords = useRef(new Set());
  // Palabras pendientes del feed mezclado. `generation` cambia al reiniciar el feed (perfil,
  // idioma), para descartar respuestas que lleguen tarde.
  const feedQueueRef = useRef({ generation: 0, language: null, words: [], failed: [], loading: false });
  const activeFeedIndexRef = useRef(0);
  const [activeTab, setActiveTab] = useState('immersion');
  const [activeWordIndex, setActiveWordIndex] = useState(0);
  const [activeClipIndex, setActiveClipIndex] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hideTranslation, setHideTranslation] = useState(lastSession.hideTranslation);
  // Lingua Videos (feed de clips) o Lingua Music (canciones): solo cambia la pestaña de inmersión.
  const [appMode, setAppMode] = useState(lastSession.appMode);
  // Canción que suena en Lingua Music (se recuerda al cambiar de pestaña; se quita al cambiar de idioma).
  const [currentSong, setCurrentSong] = useState(null);
  const [selectedWordModal, setSelectedWordModal] = useState(null);
  // Palabra cuyos videos se están viendo desde la bóveda: { word, lang } (null = lista de palabras).
  const [vaultVideosWord, setVaultVideosWord] = useState(null);
  const [importUrl, setImportUrl] = useState('');
  const [importedLesson, setImportedLesson] = useState(null);
  const [importError, setImportError] = useState('');
  const [isProcessingImport, setIsProcessingImport] = useState(false);
  useLastSession({ targetLang, uiLang, hideTranslation, appMode });
  const musicLibrary = useMusicLibrary(activeProfileId);
  const availableLanguages = LANGUAGES.filter(
    (language) => profileSettings.learningLanguages.includes(language.code)
  );
  // Videos ya vistos: no se descartan, pero salen antes los menos vistos.
  const { getWatchHistory, recordWatched } = useRecentlyWatched(activeProfileId);
  const { wordList, setWordList, isLoading, error: clipsError, loadWordClips } = useWordClips(
    targetLang,
    uiLang,
    activeProfileId,
    getWatchHistory
  );
  const {
    vaults,
    seedStarterWords,
    toggleVault,
    addWord,
    removeWord,
    isWordInVault,
    updateWordCard,
    setWordImage,
    setGeneratedCard,
    storageError
  } = useVault(activeProfileId);
  const { requestCard, getCardStatus } = useCardGeneration(setGeneratedCard, activeProfileId);
  const { isVideoBlocked, blockVideo } = useBlockedVideos(activeProfileId);
  // Evaluación semanal: colores por palabra (rojo sale más; amarillo y verde, menos, pero nunca
  // desaparecen: verlas en contexto es lo que las mantiene a largo plazo).
  // Al cerrar una prueba, el feed se rearma con los colores nuevos (rojas antes, verdes al final).
  const resetMixedFeedRef = useRef(null);
  const handleEvaluationFinished = useCallback(() => resetMixedFeedRef.current?.(), []);
  const evaluation = useWeeklyEvaluation(activeProfileId, { onFinished: handleEvaluationFinished });
  const statusesByLanguageRef = useRef(evaluation.statusesByLanguage);
  useEffect(() => {
    statusesByLanguageRef.current = evaluation.statusesByLanguage;
  }, [evaluation.statusesByLanguage]);
  // La bóveda que se muestra es siempre la del idioma destino elegido en el menú general.
  const vaultLanguage = targetLang;
  const vaultWords = vaults[vaultLanguage] || EMPTY_VAULT;
  useBackgroundRefill({ profileId: activeProfileId, targetLang: vaultLanguage, words: vaultWords });
  const wordStatuses = evaluation.statusesByLanguage[vaultLanguage] || EMPTY_STATUSES;
  const greenWordKeys = useMemo(() => new Set(
    Object.keys(wordStatuses).filter((key) => wordStatuses[key] === 'green')
  ), [wordStatuses]);
  const translations = UI_TRANSLATIONS[uiLang] || UI_TRANSLATIONS.es;
  const learningSettings = profileSettings.learning;
  const progress = useDailyProgress(activeProfileId, learningSettings.dailyGoal);
  const recordClipWatched = progress.recordClipWatched;
  const handleClipWatched = useCallback((clipKey) => {
    recordClipWatched(clipKey, targetLang);
  }, [recordClipWatched, targetLang]);

  const resetDeck = () => {
    setActiveWordIndex(0);
    setActiveClipIndex(0);
    activeFeedIndexRef.current = 0;
  };

  const currentWord = wordList[activeWordIndex];
  const currentWordRawClips = currentWord?.clips;
  const currentWordClips = useMemo(
    () => (currentWordRawClips || []).filter((clip) => !isVideoBlocked(clip.videoId)),
    [currentWordRawClips, isVideoBlocked]
  );
  const visibleMixedClips = useMemo(
    () => mixedClips.filter((clip) => !isVideoBlocked(clip.videoId)),
    [isVideoBlocked, mixedClips]
  );
  const currentClip = currentWordClips[activeClipIndex] || currentWordClips[0];
  const reportActiveFeedIndex = useCallback((index) => {
    activeFeedIndexRef.current = index;
  }, []);

  useEffect(() => {
    if (!currentWord?.word || vaultWords.length > 0) return undefined;
    const controller = new AbortController();
    loadWordClips(currentWord.word, controller.signal);
    return () => controller.abort();
  }, [currentWord?.word, loadWordClips, vaultWords.length]);

  // Palabras básicas iniciales del dispositivo (solo la primera vez por idioma; ver useVault).
  useEffect(() => {
    seedStarterWords(activeProfileId);
  }, [activeProfileId, seedStarterWords]);

  // Flashcards: al añadir una palabra se genera (con Groq) su significado y un ejemplo en el
  // idioma de la palabra. El guardado no espera a la IA; el contenido llega después.
  function addWordToVault(wordObj, language) {
    const word = wordObj?.word?.trim();
    const isNew = Boolean(word) && !isWordInVault(word, language);
    addWord(wordObj, language);
    if (isNew) requestCard(word, language);
  }

  function toggleWordInVault(wordObj, language) {
    const isAdding = Boolean(wordObj?.word) && !isWordInVault(wordObj.word, language);
    toggleVault(wordObj, language);
    if (isAdding) requestCard(wordObj.word, language);
  }

  // Palabras guardadas antes de esta función (o cuya generación quedó a medias): se completan
  // en segundo plano. Cada palabra se pide una sola vez por sesión.
  useEffect(() => {
    vaultWords.filter(needsGeneratedContent).forEach((entry) => requestCard(entry.word, vaultLanguage));
  }, [requestCard, vaultLanguage, vaultWords]);

  // Lista de palabras con audio local, para saber al instante si hay que usar la voz del navegador.
  useEffect(() => {
    preloadPronunciations(targetLang);
  }, [targetLang]);

  // Pronunciación de una palabra: primero el audio local (server/audio/pronunciations/<idioma>/),
  // y si no existe, la voz del navegador como hasta ahora.
  // `fallbackText` es lo que dice la voz del navegador si no hay audio (por defecto, la palabra).
  function playWordAudio(word, langCode = targetLang, speed = 0.9, fallbackText = word) {
    if (!word) return;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    playLocalPronunciation(word, langCode, {
      onStart: () => setIsPlaying(true),
      onEnd: () => setIsPlaying(false)
    }).then((result) => {
      if (result === 'missing') playClipAudio(fallbackText, langCode, speed);
    });
  }

  function playClipAudio(textToSpeak, langCode = targetLang, speed = playbackSpeed, muteWord = false) {
    stopPronunciation();
    if (!('speechSynthesis' in window)) {
      console.warn('[Lingua] Este navegador no puede leer texto en voz alta.');
      return;
    }

    window.speechSynthesis.cancel();
    const text = textToSpeak || '';
    const cleanText = muteWord && currentWord
      ? text.replace(new RegExp(currentWord.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '… ')
      : text;
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = LANGUAGES.find((language) => language.code === langCode)?.speechLang || 'en-US';
    utterance.rate = speed;
    utterance.onstart = () => setIsPlaying(true);
    utterance.onend = () => setIsPlaying(false);
    utterance.onerror = () => {
      setIsPlaying(false);
      console.warn('[Lingua] El navegador no pudo leer el texto en voz alta.');
    };
    window.speechSynthesis.speak(utterance);
  }

  // Vacía el feed mezclado y su cola de palabras pendientes.
  const resetMixedFeed = useCallback(() => {
    const queue = feedQueueRef.current;
    feedQueueRef.current = { generation: queue.generation + 1, language: null, words: [], failed: [], loading: false };
    setFeedLoadProgress(null);
    // Al volver a este perfil o idioma, las palabras de la bóveda se encolan de nuevo
    // (salen de la caché de sesión, sin volver a pedirlas al servidor).
    autoSearchedVaultWords.current.clear();
    setMixedClips([]);
    setIsSearchingVault(false);
    setVaultSearchError('');
  }, []);

  useEffect(() => {
    resetMixedFeedRef.current = resetMixedFeed;
  }, [resetMixedFeed]);

  // Pide los clips de una palabra (caché de sesión si ya se consultó) y los mezcla en la parte
  // del feed que el usuario aún no ha visto. Devuelve cuántos clips válidos tiene la palabra.
  const loadWordIntoFeed = useCallback(async (language, word, generation, origin) => {
    const clips = await fetchWordClips({ word, targetLang: language, uiLang, profileId: activeProfileId, origin });
    if (feedQueueRef.current.generation !== generation) return 0;
    const vocabulary = vaults[language] || [];
    const wordEntry = vocabulary.find((item) => item.word.toLowerCase() === word.toLowerCase());
    const status = statusesByLanguageRef.current[language]?.[word.toLocaleLowerCase()];
    // Amarillas: menos clips. Rojas: todos, y colocados antes (interleaveByWord: dos por ronda).
    // Antes de recortar (amarillas), los menos vistos primero: así el recorte va cambiando.
    const wordClips = limitClipsForStatus(orderByNovelty(clips
      .filter((clip) => !isVideoBlocked(clip.videoId))
      .map((clip) => ({ ...clip, keyword: word, feedLang: language, vocabularyWord: wordEntry })), getWatchHistory(), getReelClipKey), status);

    setMixedClips((current) => {
      const prefixEnd = Math.min(activeFeedIndexRef.current + 1, current.length);
      const visibleClips = current.slice(0, prefixEnd);
      const seen = new Set(current.map(getClipKey));
      const newClips = wordClips.filter((clip) => !seen.has(getClipKey(clip)));
      if (!newClips.length) return current;
      // Solo se reordena lo que está por delante (sin mover lo ya visto), intercalando por
      // palabra: un clip de cada palabra por ronda (dos de las rojas).
      const statuses = statusesByLanguageRef.current[language] || {};
      return [...visibleClips, ...interleaveByWord([...current.slice(prefixEnd), ...newClips], {
        statuses, history: getWatchHistory(), getKey: getReelClipKey
      })];
    });
    return wordClips.length;
  }, [activeProfileId, getWatchHistory, isVideoBlocked, uiLang, vaults]);

  // Carga las siguientes `count` palabras de la cola, de una en una (nunca varias en paralelo).
  // `background`: sigue cargando sin bloquear la bóveda ni mostrar «Buscando…».
  const loadMoreFeedWords = useCallback(async (count = 1, { background = false } = {}) => {
    const queue = feedQueueRef.current;
    if (queue.loading || !queue.words.length) return;
    queue.loading = true;
    if (!background) setIsSearchingVault(true);
    const total = queue.words.length;
    let processed = 0;
    let loaded = 0;
    try {
      while (loaded < count && queue.words.length && feedQueueRef.current === queue) {
        const word = queue.words.shift();
        // Para los logs del servidor: por qué se pide esta palabra.
        const origin = queue.retrying?.has(word) ? 'feed-reintento-429' : background ? 'feed-fondo' : 'feed-inicio';
        try {
          if (await loadWordIntoFeed(queue.language, word, queue.generation, origin)) loaded += 1;
        } catch (error) {
          if (feedQueueRef.current !== queue) break;
          console.error(`Could not load clips for "${word}":`, error);
          if (error?.status === 429) {
            // Límite de búsquedas nuevas: se reintenta más tarde, al final de la cola.
            queue.retryLater = [...(queue.retryLater || []), word];
          } else {
            queue.failed.push(word);
            setVaultSearchError(t('Sin videos para: {words}.', { words: queue.failed.join(', ') }));
          }
        }
        processed += 1;
        if (background && feedQueueRef.current === queue) setFeedLoadProgress({ loaded: processed, total });
      }
    } finally {
      queue.loading = false;
      if (feedQueueRef.current === queue) {
        if (!background) setIsSearchingVault(false);
        if (background && !queue.words.length) {
          setFeedLoadProgress(null);
          // Palabras frenadas por el límite de búsquedas nuevas: otro intento en unos minutos.
          const retry = queue.retryLater || [];
          if (retry.length) {
            queue.retryLater = [];
            queue.retrying = new Set([...(queue.retrying || []), ...retry]);
            setTimeout(() => {
              if (feedQueueRef.current !== queue) return;
              queue.words.push(...retry.filter((word) => !queue.words.includes(word)));
              loadMoreFeedWordsRef.current?.(Infinity, { background: true });
            }, FEED_RETRY_DELAY_MS);
          }
        }
      }
    }
  }, [loadWordIntoFeed]);

  const loadMoreFeedWordsRef = useRef(loadMoreFeedWords);
  useEffect(() => {
    loadMoreFeedWordsRef.current = loadMoreFeedWords;
  }, [loadMoreFeedWords]);

  // Primero se traen de golpe (una petición) todas las palabras que el servidor ya tiene
  // guardadas, y se ponen delante en la cola; las que hay que buscar de cero van al final.
  // Luego unas pocas palabras para empezar a ver videos ya, y en segundo plano el resto.
  const loadFeedWords = useCallback(async () => {
    const queue = feedQueueRef.current;
    if (queue.words.length) {
      try {
        const { missing } = await prefetchWordClips({ words: queue.words, targetLang: queue.language, profileId: activeProfileId });
        if (feedQueueRef.current === queue) {
          const slow = new Set(missing.map((word) => word.toLocaleLowerCase()));
          const history = getWatchHistory();
          // El primer video al abrir la app es de una palabra a la que le quedan videos sin ver.
          // Las elegidas a mano en la bóveda conservan su sitio.
          const rankOf = (word) => {
            if (slow.has(word.toLocaleLowerCase())) return 3;
            const clips = queue.chosen?.has(word)
              ? null
              : peekWordClips({ word, targetLang: queue.language, profileId: activeProfileId });
            return clips ? getNoveltyRank(clips.filter((clip) => !isVideoBlocked(clip.videoId)), history, getReelClipKey) : 0;
          };
          const ranks = new Map(queue.words.map((word) => [word, rankOf(word)]));
          queue.words = [...queue.words].sort((left, right) => ranks.get(left) - ranks.get(right));
        }
      } catch (error) {
        // Sin el lote se cargan de una en una, como antes.
        console.warn('[Lingua] No se pudo traer el lote de palabras guardadas:', error.message);
      }
    }
    await loadMoreFeedWords(FEED_INITIAL_WORDS);
    await loadMoreFeedWords(Infinity, { background: true });
  }, [activeProfileId, getWatchHistory, isVideoBlocked, loadMoreFeedWords]);

  // Añade palabras al feed: las elegidas en la bóveda van primero; las demás quedan en cola
  // y se cargan conforme el usuario hace scroll.
  const searchAndMixVaultClips = useCallback((language, selectedWords, { activateFeed = true } = {}) => {
    const words = [...new Set(selectedWords
      .filter((word) => typeof word === 'string' && word.trim())
      .map((word) => word.trim()))];
    if (!words.length) return;

    if (feedQueueRef.current.language !== language) {
      const queue = feedQueueRef.current;
      feedQueueRef.current = { generation: queue.generation + 1, language, words: [], failed: [], loading: false };
    }
    const queue = feedQueueRef.current;
    const pending = queue.words.filter((word) => !words.includes(word));
    // Orden aleatorio de palabras: cada sesión empieza con una mezcla distinta.
    // Rojas primero y amarillas al final (las palabras sin evaluar quedan como antes).
    const statuses = statusesByLanguageRef.current[language];
    if (activateFeed) queue.chosen = new Set(words);
    queue.words = activateFeed
      ? [...sortByFeedPriority(shuffleClips(words), statuses), ...pending]
      : sortByFeedPriority([...pending, ...shuffleClips(words)], statuses);

    setVaultSearchError('');
    if (activateFeed) {
      setMixedClips((current) => (current.length ? current : currentWordClips));
      setTargetLang(language);
      setActiveTab('immersion');
    }
    loadFeedWords();
  }, [currentWordClips, loadFeedWords]);

  const handleFeedNearEnd = useCallback(() => {
    loadMoreFeedWords(1, { background: true });
  }, [loadMoreFeedWords]);

  // Reto respondido en el feed: cuenta para la meta diaria y, si se falló, la palabra vuelve
  // a salir en un par de videos.
  const { recordChallenge } = progress;
  const handleChallengeAnswered = useCallback((challenge, correct, clipIndex) => {
    // Cada categoría de reto (selección múltiple, traducción, parejas, dictado) cuenta aparte en Estadísticas.
    recordChallenge(correct, `feed:${challenge.category || 'choice'}`);
    if (!correct) setMixedClips((current) => bringWordCloser(current, challenge.word, clipIndex, 2));
  }, [recordChallenge]);

  useEffect(() => {
    const newWords = vaultWords
      .map((item) => item.word?.trim())
      .filter(Boolean)
      .filter((word) => {
        const key = `${activeProfileId}:${vaultLanguage}:${word.toLocaleLowerCase()}`;
        if (autoSearchedVaultWords.current.has(key)) return false;
        autoSearchedVaultWords.current.add(key);
        return true;
      });
    if (newWords.length) {
      searchAndMixVaultClips(vaultLanguage, newWords, { activateFeed: false });
    }
  }, [activeProfileId, searchAndMixVaultClips, vaultLanguage, vaultWords, wordStatuses]);

  async function handleRemoveClip(clip, word) {
    if (!clip?.videoId || !word) return;
    const language = clip.feedLang || targetLang;
    setClipRemovalError('');
    // Se oculta de inmediato aunque el servidor no responda; el servidor lo elimina para todos.
    blockVideo(clip.videoId, word, language);
    try {
      await blockClip({ profileId: activeProfileId, word, targetLang: language, videoId: clip.videoId });
    } catch (error) {
      console.error('Could not remove the clip on the server:', error);
      setClipRemovalError(t('El video se ocultó en este dispositivo, pero no se pudo eliminar para los demás. Se reintentará al volver a abrir la app.'));
    }
  }

  // El error se propaga: la tarjeta muestra si el reporte se envió o no.
  function handleReportSubtitles(clip, word) {
    return reportClipSubtitles({
      profileId: activeProfileId,
      word,
      targetLang: clip.feedLang || targetLang,
      videoId: clip.videoId,
      startSec: clip.startSec,
      lines: clip.lines
    });
  }

  async function processImportedLink() {
    if (!importUrl.trim()) return;
    setIsProcessingImport(true);
    setImportError('');
    setImportedLesson(null);
    try {
      setImportedLesson(await importVideo({ url: importUrl, targetLang, uiLang }));
    } catch (error) {
      setImportError(error.message);
    } finally {
      setIsProcessingImport(false);
    }
  }

  function advanceWord() {
    if (!wordList.length) return;
    setActiveWordIndex((index) => (index + 1) % wordList.length);
    setActiveClipIndex(0);
  }

  function goToNextClip() {
    if (!currentWord?.clips?.length) return;
    if (activeClipIndex < currentWord.clips.length - 1) {
      setActiveClipIndex((index) => index + 1);
    } else {
      advanceWord();
    }
  }

  // Al salir de inmersión se baraja de nuevo el feed: al volver empieza en otro orden.
  function reshuffleFeed() {
    activeFeedIndexRef.current = 0;
    setActiveClipIndex(0);
    // Se vuelve a intercalar por palabras (no un barajado libre, que juntaba clips de la misma).
    setMixedClips((current) => (current.length > 1
      ? interleaveByWord(shuffleClips(current), {
        statuses: statusesByLanguageRef.current[targetLang] || {}, history: getWatchHistory(), getKey: getReelClipKey
      })
      : current));
    setWordList((current) => current.map((item) => (
      item.clips?.length > 1 ? { ...item, clips: orderByNovelty(shuffleClips(item.clips), getWatchHistory(), getReelClipKey) } : item
    )));
  }

  function handleSelectTab(tab) {
    if (activeTab === 'immersion' && tab !== 'immersion') reshuffleFeed();
    setVaultVideosWord(null);
    setActiveTab(tab);
  }

  function handleProfileSettingsUpdate(patch) {
    updateProfileSettings(patch);
    if (patch.learningLanguages && !patch.learningLanguages.includes(targetLang)) {
      resetDeck();
      resetMixedFeed();
      setCurrentSong(null);
      setTargetLang(patch.learningLanguages[0]);
    }
  }

  // Los avisos guardados como texto en español se traducen al mostrarlos.
  const notice = t(clipRemovalError || vaultSearchError || clipsError || storageError || profileStorageError || evaluation.storageError || '');
  // Los avisos se ocultan solos al rato (se pueden cerrar antes con ✕).
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setDismissedNotice(notice), NOTICE_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const fallbackMeaning = selectedWordModal
    ? currentWord?.dictionaryMeaning?.[uiLang] || currentWord?.dictionaryMeaning?.es || ''
    : '';

  return (
    <div className="app-stage text-slate-100 antialiased">
      <div className="app-frame">
        <Header
          title={translations.appTitle}
          targetLang={targetLang}
          uiLang={uiLang}
          availableLanguages={availableLanguages}
          onTargetLanguageChange={(language) => {
            resetDeck();
            resetMixedFeed();
            setCurrentSong(null);
            setVaultVideosWord(null);
            setTargetLang(language);
          }}
          appMode={appMode}
          onAppModeChange={(mode) => {
            setAppMode(mode);
            setVaultVideosWord(null);
            setActiveTab('immersion');
          }}
          onUiLanguageChange={setUiLang}
          progress={progress}
          onOpenProgress={() => handleSelectTab('profile')}
        />
        <main className="flex-1 min-h-0 relative overflow-hidden flex flex-col bg-slate-950">
          {/* Los avisos de los videos no tapan el chat. */}
          {notice && notice !== dismissedNotice && !(activeTab === 'immersion' && appMode === 'team') && (
            <div role="alert" className="absolute top-2 left-2 right-2 z-40 flex items-start gap-2 rounded-xl bg-rose-950/90 p-2 text-[11px] text-rose-200">
              <p className="flex-1">{notice}</p>
              <button type="button" onClick={() => setDismissedNotice(notice)} aria-label={t('Cerrar aviso')} className="shrink-0 px-1 font-bold text-rose-300">✕</button>
            </div>
          )}
          {activeTab === 'immersion' && appMode === 'music' && (
            <MusicView
              lang={targetLang}
              languageName={LANGUAGES.find((language) => language.code === targetLang)?.name}
              uiLang={uiLang}
              songs={musicLibrary.getSongs(targetLang)}
              currentSong={currentSong}
              vaultWords={vaultWords}
              history={musicLibrary.getHistory(targetLang)}
              onPlaySong={(song) => {
                setCurrentSong(song);
                if (song) musicLibrary.recordPlay(targetLang, song);
              }}
              onAddSong={(song) => musicLibrary.addSong(targetLang, song)}
              onRemoveSong={(videoId) => musicLibrary.removeSong(targetLang, videoId)}
              onSelectWord={(selection) => setSelectedWordModal({ ...selection, targetLang })}
            />
          )}
          {activeTab === 'immersion' && appMode === 'team' && (
            <TeamBoundary
              targetLang={targetLang}
              onPlayWord={(word, language) => playWordAudio(word, language)}
              onSaveWord={(word, language) => addWordToVault({ word, phonetic: '', dictionaryMeaning: {} }, language)}
              isWordInVault={isWordInVault}
            />
          )}
          {activeTab === 'immersion' && appMode === 'videos' && feedLoadProgress && feedLoadProgress.total > 1 && (
            <p className="pointer-events-none absolute bottom-2 left-1/2 z-40 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-[10px] font-bold text-slate-300 backdrop-blur">
              {t('Cargando palabras {loaded}/{total}…', { loaded: feedLoadProgress.loaded, total: feedLoadProgress.total })}
            </p>
          )}
          {activeTab === 'immersion' && appMode === 'videos' && (
            <ReelsFeed
              word={currentWord ? { ...currentWord, clips: currentWordClips } : currentWord}
              clip={currentClip}
              feedClips={visibleMixedClips.length ? visibleMixedClips : undefined}
              onActiveIndexChange={reportActiveFeedIndex}
              onNearEnd={handleFeedNearEnd}
              activeProfileId={activeProfileId}
              isLoading={isSearchingVault || (isLoading && visibleMixedClips.length === 0)}
              clipIndex={activeClipIndex}
              playbackSpeed={playbackSpeed}
              isPlaying={isPlaying}
              isSaved={currentWord ? isWordInVault(currentWord.word, targetLang) : false}
              hideTranslation={hideTranslation}
              uiLang={uiLang}
              targetLang={targetLang}
              translations={translations}
              onSetPlaybackSpeed={setPlaybackSpeed}
              onPlaySentence={(sentence) => playClipAudio(sentence)}
              onPlayWord={() => playWordAudio(currentWord?.word, targetLang)}
              onToggleVault={() => currentWord && toggleWordInVault(currentWord, targetLang)}
              onToggleTranslation={() => setHideTranslation((hidden) => !hidden)}
              onSelectWord={(selection) => setSelectedWordModal({ ...selection, targetLang })}
              onNextClip={goToNextClip}
              onRemoveClip={handleRemoveClip}
              onReportSubtitles={handleReportSubtitles}
              vaultWords={vaultWords}
              challengeEvery={learningSettings.challengeEvery}
              hideKeyword={learningSettings.hideKeyword}
              onChallengeAnswered={handleChallengeAnswered}
              onPlayWordAudio={(word, language) => playWordAudio(word, language || targetLang)}
              onPlaySentenceAudio={(sentence, language, speed) => playClipAudio(sentence, language || targetLang, speed ?? 0.9)}
              wordStatuses={wordStatuses}
              wordLevels={evaluation.levelsByLanguage[vaultLanguage]}
              onClipWatched={handleClipWatched}
              onClipShown={recordWatched}
              onGoToVault={() => setActiveTab('vault')}
            />
          )}
          {activeTab === 'friction' && (
            <FrictionView
              profileId={activeProfileId}
              vaultWords={vaultWords}
              lang={vaultLanguage}
              uiLang={uiLang}
              statuses={wordStatuses}
              onPlayWordAudio={(word) => playWordAudio(word, vaultLanguage)}
              onPlaySentenceAudio={(sentence) => playClipAudio(sentence, vaultLanguage, 0.9)}
              onAddWord={(word) => addWordToVault({ word, phonetic: '', dictionaryMeaning: {} }, vaultLanguage)}
              onGameResult={(key, correct, game) => progress.recordChallenge(correct, game)}
              onGoToVault={() => setActiveTab('vault')}
            />
          )}
          {activeTab === 'srs' && (
            <SrsView
              key={`${activeProfileId}:${vaultLanguage}`}
              words={vaultWords}
              languageName={LANGUAGES.find((language) => language.code === vaultLanguage)?.name}
              translations={translations}
              getCardStatus={(word) => getCardStatus(word, vaultLanguage)}
              lessFrequentWordKeys={greenWordKeys}
              onRetryCard={(word) => requestCard(word, vaultLanguage, { retry: true })}
              onSaveCard={(wordEntry, card) => updateWordCard(wordEntry.word, vaultLanguage, card)}
              lang={vaultLanguage}
              onSetImage={(wordEntry, image) => setWordImage(wordEntry.word, vaultLanguage, image)}
              onSpeak={(word, text) => playWordAudio(word, vaultLanguage, 0.9, text)}
              onGoToVault={() => setActiveTab('vault')}
            />
          )}
          {activeTab === 'vault' && (
            <VaultView
              key={`${activeProfileId}:${vaultLanguage}`}
              words={vaultWords}
              language={LANGUAGES.find((language) => language.code === vaultLanguage)}
              targetLang={vaultLanguage}
              uiLang={uiLang}
              translations={translations}
              onAdd={addWordToVault}
              onRemove={(word) => removeWord(word.word, vaultLanguage)}
              onGoToFeed={() => handleSelectTab('immersion')}
              onWatchWord={(word) => setVaultVideosWord({ word, lang: vaultLanguage })}
              wordStatuses={wordStatuses}
              wordLevels={evaluation.levelsByLanguage[vaultLanguage]}
            />
          )}
          {/* Encima de la bóveda (que sigue montada): al volver se conserva el scroll. */}
          {activeTab === 'vault' && vaultVideosWord?.lang === vaultLanguage && (
            <WordVideosView
              key={`${vaultVideosWord.lang}:${vaultVideosWord.word}`}
              word={vaultVideosWord.word}
              targetLang={vaultLanguage}
              uiLang={uiLang}
              activeProfileId={activeProfileId}
              isVideoBlocked={isVideoBlocked}
              getWatchHistory={getWatchHistory}
              onClose={() => setVaultVideosWord(null)}
              hideTranslation={hideTranslation}
              hideKeyword={learningSettings.hideKeyword}
              onSelectWord={(selection) => setSelectedWordModal({ ...selection, targetLang: vaultLanguage })}
              onRemoveClip={handleRemoveClip}
              onReportSubtitles={handleReportSubtitles}
              onClipWatched={handleClipWatched}
              onClipShown={recordWatched}
            />
          )}
          {activeTab === 'evaluate' && (
            <EvaluationView
              lang={vaultLanguage}
              languageName={LANGUAGES.find((language) => language.code === vaultLanguage)?.name}
              speechLang={LANGUAGES.find((language) => language.code === vaultLanguage)?.speechLang || 'en-US'}
              words={vaultWords}
              evaluation={evaluation}
              onPlayWord={(word) => playWordAudio(word, vaultLanguage)}
              onGoToVault={() => setActiveTab('vault')}
            />
          )}
          {activeTab === 'import' && (
            <ImportView
              translations={translations}
              importUrl={importUrl}
              onUrlChange={setImportUrl}
              onImport={processImportedLink}
              isLoading={isProcessingImport}
              lesson={importedLesson}
              error={importError}
            />
          )}
          {activeTab === 'profile' && (
            <ProfileView
              progress={progress}
              statsData={{
                vaults,
                // Resultados de la evaluación semanal de cada idioma con palabras guardadas.
                evaluationLanguages: Object.fromEntries(Object.keys(vaults).map((language) => [language, evaluation.getLanguageData(language)]))
              }}
              settings={profileSettings}
              onUpdate={handleProfileSettingsUpdate}
              onOpenImport={() => handleSelectTab('import')}
            />
          )}
        </main>
        <WordModal
          selection={selectedWordModal}
          uiLang={uiLang}
          translations={translations}
          fallbackMeaning={fallbackMeaning}
          onClose={() => setSelectedWordModal(null)}
          onPlay={() => playWordAudio(selectedWordModal?.word, selectedWordModal?.targetLang || targetLang)}
          onSave={() => {
            toggleWordInVault({
              word: selectedWordModal?.word,
              phonetic: '/native/',
              dictionaryMeaning: fallbackMeaning ? { [uiLang]: fallbackMeaning } : {}
            }, selectedWordModal?.targetLang || targetLang);
            setSelectedWordModal(null);
          }}
        />
        <BottomNav activeTab={activeTab} onSelectTab={handleSelectTab} translations={translations} />
      </div>
    </div>
  );
}
