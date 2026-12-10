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
import EvaluationView from './components/evaluation/EvaluationView.jsx';
import { UI_TRANSLATIONS } from './config/translations.js';
import { LANGUAGES } from './config/languages.js';
import { containsHangul } from '../shared/hangul.js';
import useBlockedVideos from './hooks/useBlockedVideos.js';
import useVault from './hooks/useVault.js';
import useCardGeneration from './hooks/useCardGeneration.js';
import { needsGeneratedContent } from './utils/flashcards.js';
import useProfileSettings from './hooks/useProfileSettings.js';
import useLastSession, { readLastSession } from './hooks/useLastSession.js';
import useWordClips from './hooks/useWordClips.js';
import useWeeklyEvaluation from './hooks/useWeeklyEvaluation.js';
import { limitClipsForStatus, sortByFeedPriority } from './utils/weeklyEvaluation.js';
import { bringWordCloser, interleaveByWord } from './utils/feedMix.js';
import useDailyProgress from './hooks/useDailyProgress.js';
import { blockClip, evaluateSentence, fetchWordClips, importVideo, prefetchWordClips, reportClipSubtitles } from './services/apiClient.js';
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
const PRACTICE_EXAMPLES = {
  en: (word) => `I heard “${word}” in a conversation today.`,
  es: (word) => `Hoy escuché “${word}” en una conversación.`,
  pt: (word) => `Hoje ouvi “${word}” em uma conversa.`,
  it: (word) => `Oggi ho sentito “${word}” in una conversazione.`,
  de: (word) => `Heute habe ich „${word}“ in einem Gespräch gehört.`,
  fr: (word) => `Aujourd’hui, j’ai entendu « ${word} » dans une conversation.`,
  ko: (word) => `오늘 대화에서 “${word}”라는 말을 들었어요.`
};

function normalizePracticeText(value) {
  return value.normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .normalize('NFC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function sentenceContainsWord(sentence, word) {
  const normalizedSentence = normalizePracticeText(sentence || '');
  const normalizedWord = normalizePracticeText(word || '');
  if (!normalizedWord) return false;
  // Coreano: la palabra lleva partículas pegadas ("사랑을"), basta con que empiece un token.
  return containsHangul(normalizedWord)
    ? ` ${normalizedSentence}`.includes(` ${normalizedWord}`)
    : ` ${normalizedSentence} `.includes(` ${normalizedWord} `);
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
  const [selectedWordModal, setSelectedWordModal] = useState(null);
  const [clozeInput, setClozeInput] = useState('');
  const [clozeFeedback, setClozeFeedback] = useState(null);
  const [selectedPracticeWord, setSelectedPracticeWord] = useState('');
  const [isListeningSpeech, setIsListeningSpeech] = useState(false);
  const [frictionError, setFrictionError] = useState('');
  const [userSentence, setUserSentence] = useState('');
  const [aiEvaluation, setAiEvaluation] = useState(null);
  const [evaluationError, setEvaluationError] = useState('');
  const [isEvaluatingSentence, setIsEvaluatingSentence] = useState(false);
  const [importUrl, setImportUrl] = useState('');
  const [importedLesson, setImportedLesson] = useState(null);
  const [importError, setImportError] = useState('');
  const [isProcessingImport, setIsProcessingImport] = useState(false);
  useLastSession({ targetLang, uiLang, hideTranslation });
  const availableLanguages = LANGUAGES.filter(
    (language) => profileSettings.learningLanguages.includes(language.code)
  );
  const { wordList, setWordList, isLoading, error: clipsError, loadWordClips } = useWordClips(
    targetLang,
    uiLang,
    activeProfileId
  );
  const {
    vaults,
    seedStarterWords,
    toggleVault,
    addWord,
    removeWord,
    isWordInVault,
    updateWordCard,
    setGeneratedCard,
    storageError
  } = useVault(activeProfileId);
  const { requestCard, getCardStatus } = useCardGeneration(setGeneratedCard, activeProfileId);
  const { isVideoBlocked, blockVideo } = useBlockedVideos(activeProfileId);
  // Evaluación semanal: colores por palabra (verde descansa, amarillo sale menos, rojo más).
  // Al cerrar una prueba, el feed se rearma con los colores nuevos (verdes fuera, rojas antes).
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
  const wordStatuses = evaluation.statusesByLanguage[vaultLanguage] || EMPTY_STATUSES;
  const restingWordKeys = useMemo(() => new Set(
    Object.keys(wordStatuses).filter((key) => wordStatuses[key] === 'green')
  ), [wordStatuses]);
  const translations = UI_TRANSLATIONS[uiLang] || UI_TRANSLATIONS.es;
  const learningSettings = profileSettings.learning;
  const progress = useDailyProgress(activeProfileId, learningSettings.dailyGoal);

  const resetDeck = () => {
    setActiveWordIndex(0);
    setActiveClipIndex(0);
    activeFeedIndexRef.current = 0;
    setClozeInput('');
    setClozeFeedback(null);
    setUserSentence('');
    setAiEvaluation(null);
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
  const practiceWords = [...new Set([
    ...wordList.map((item) => item.word),
    ...vaultWords.map((item) => item.word),
    ...visibleMixedClips.map((item) => item.keyword)
  ].filter(Boolean))];
  const practiceWord = practiceWords.includes(selectedPracticeWord)
    ? selectedPracticeWord
    : currentWord?.word || practiceWords[0] || '';
  const practiceClips = [...currentWordClips, ...visibleMixedClips];
  const exampleClip = practiceClips.find((item) => sentenceContainsWord(item.targetSentence, practiceWord));
  const exampleSentence = exampleClip?.targetSentence
    || PRACTICE_EXAMPLES[targetLang]?.(practiceWord)
    || PRACTICE_EXAMPLES.en(practiceWord);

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
      setFrictionError('Speech playback is not supported by this browser.');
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
      setFrictionError('The browser could not play this speech.');
    };
    window.speechSynthesis.speak(utterance);
  }

  function checkClozeAnswer(input = clozeInput) {
    if (!practiceWord) return;
    setClozeFeedback(normalizePracticeText(input) === normalizePracticeText(practiceWord)
      ? 'correct'
      : 'incorrect');
  }

  function handleVoiceInput() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setFrictionError('Voice recognition is not supported by this browser. Type the word instead.');
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = LANGUAGES.find((language) => language.code === targetLang)?.speechLang || 'en-US';
    recognition.interimResults = false;
    recognition.onstart = () => {
      setFrictionError('');
      setIsListeningSpeech(true);
    };
    recognition.onend = () => setIsListeningSpeech(false);
    recognition.onerror = (event) => {
      setIsListeningSpeech(false);
      setFrictionError(`Voice recognition failed: ${event.error}`);
    };
    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript.toLocaleLowerCase().trim();
      setClozeInput(transcript);
      checkClozeAnswer(transcript);
    };
    recognition.start();
  }

  async function evaluateSentenceWithAI() {
    if (!userSentence.trim() || !practiceWord) return;
    setIsEvaluatingSentence(true);
    setAiEvaluation(null);
    setEvaluationError('');
    try {
      const result = await evaluateSentence({
        sentence: userSentence,
        word: practiceWord,
        targetLang,
        uiLang
      });
      setAiEvaluation(result);
    } catch (error) {
      setEvaluationError(error.message);
    } finally {
      setIsEvaluatingSentence(false);
    }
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
  const loadWordIntoFeed = useCallback(async (language, word, generation) => {
    const clips = await fetchWordClips({ word, targetLang: language, uiLang, profileId: activeProfileId });
    if (feedQueueRef.current.generation !== generation) return 0;
    const vocabulary = vaults[language] || [];
    const wordEntry = vocabulary.find((item) => item.word.toLowerCase() === word.toLowerCase());
    const status = statusesByLanguageRef.current[language]?.[word.toLocaleLowerCase()];
    // Amarillas: menos clips. Rojas: todos, y colocados antes (interleaveByWord: dos por ronda).
    const wordClips = limitClipsForStatus(clips
      .filter((clip) => !isVideoBlocked(clip.videoId))
      .map((clip) => ({ ...clip, keyword: word, feedLang: language, vocabularyWord: wordEntry })), status);

    setMixedClips((current) => {
      const prefixEnd = Math.min(activeFeedIndexRef.current + 1, current.length);
      const visibleClips = current.slice(0, prefixEnd);
      const seen = new Set(current.map(getClipKey));
      const newClips = wordClips.filter((clip) => !seen.has(getClipKey(clip)));
      if (!newClips.length) return current;
      // Solo se reordena lo que está por delante (sin mover lo ya visto), intercalando por
      // palabra: un clip de cada palabra por ronda (dos de las rojas).
      const statuses = statusesByLanguageRef.current[language] || {};
      return [...visibleClips, ...interleaveByWord([...current.slice(prefixEnd), ...newClips], { statuses })];
    });
    return wordClips.length;
  }, [activeProfileId, isVideoBlocked, uiLang, vaults]);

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
        try {
          if (await loadWordIntoFeed(queue.language, word, queue.generation)) loaded += 1;
        } catch (error) {
          if (feedQueueRef.current !== queue) break;
          console.error(`Could not load clips for "${word}":`, error);
          if (error?.status === 429) {
            // Límite de búsquedas nuevas: se reintenta más tarde, al final de la cola.
            queue.retryLater = [...(queue.retryLater || []), word];
          } else {
            queue.failed.push(word);
            setVaultSearchError(`Sin videos para: ${queue.failed.join(', ')}.`);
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
        if (feedQueueRef.current === queue && missing.length) {
          const slow = new Set(missing.map((word) => word.toLocaleLowerCase()));
          const isSlow = (word) => slow.has(word.toLocaleLowerCase());
          queue.words = [...queue.words.filter((word) => !isSlow(word)), ...queue.words.filter(isSlow)];
        }
      } catch (error) {
        // Sin el lote se cargan de una en una, como antes.
        console.warn('[Lingua] No se pudo traer el lote de palabras guardadas:', error.message);
      }
    }
    await loadMoreFeedWords(FEED_INITIAL_WORDS);
    await loadMoreFeedWords(Infinity, { background: true });
  }, [activeProfileId, loadMoreFeedWords]);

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
    recordChallenge(correct);
    if (!correct) setMixedClips((current) => bringWordCloser(current, challenge.word, clipIndex, 2));
  }, [recordChallenge]);

  useEffect(() => {
    const newWords = vaultWords
      .map((item) => item.word?.trim())
      .filter(Boolean)
      // Verdes: descansan, sus videos no entran solos en el feed.
      .filter((word) => wordStatuses[word.toLocaleLowerCase()] !== 'green')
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
      setClipRemovalError('El video se ocultó en este dispositivo, pero no se pudo eliminar para los demás. Se reintentará al volver a abrir la app.');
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
    setClozeInput('');
    setClozeFeedback(null);
    setAiEvaluation(null);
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
      ? interleaveByWord(shuffleClips(current), { statuses: statusesByLanguageRef.current[targetLang] || {} })
      : current));
    setWordList((current) => current.map((item) => (
      item.clips?.length > 1 ? { ...item, clips: shuffleClips(item.clips) } : item
    )));
  }

  function handleSelectTab(tab) {
    if (activeTab === 'immersion' && tab !== 'immersion') reshuffleFeed();
    setActiveTab(tab);
  }

  function handleProfileSettingsUpdate(patch) {
    updateProfileSettings(patch);
    if (patch.learningLanguages && !patch.learningLanguages.includes(targetLang)) {
      resetDeck();
      resetMixedFeed();
      setTargetLang(patch.learningLanguages[0]);
    }
  }

  const notice = clipRemovalError || vaultSearchError || clipsError || storageError || profileStorageError || evaluation.storageError;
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
            setTargetLang(language);
          }}
          onUiLanguageChange={setUiLang}
          progress={progress}
          onOpenProgress={() => handleSelectTab('profile')}
        />
        <main className="flex-1 min-h-0 relative overflow-hidden flex flex-col bg-slate-950">
          {notice && notice !== dismissedNotice && (
            <div role="alert" className="absolute top-2 left-2 right-2 z-40 flex items-start gap-2 rounded-xl bg-rose-950/90 p-2 text-[11px] text-rose-200">
              <p className="flex-1">{notice}</p>
              <button type="button" onClick={() => setDismissedNotice(notice)} aria-label="Cerrar aviso" className="shrink-0 px-1 font-bold text-rose-300">✕</button>
            </div>
          )}
          {activeTab === 'immersion' && feedLoadProgress && feedLoadProgress.total > 1 && (
            <p className="pointer-events-none absolute bottom-2 left-1/2 z-40 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-[10px] font-bold text-slate-300 backdrop-blur">
              Cargando palabras {feedLoadProgress.loaded}/{feedLoadProgress.total}…
            </p>
          )}
          {activeTab === 'immersion' && (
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
              onClipWatched={progress.recordClipWatched}
              onGoToVault={() => setActiveTab('vault')}
            />
          )}
          {activeTab === 'friction' && (
            <FrictionView
              vaultWords={vaultWords}
              lang={vaultLanguage}
              statuses={wordStatuses}
              onPlayWordAudio={(word) => playWordAudio(word, vaultLanguage)}
              onPlaySentenceAudio={(sentence) => playClipAudio(sentence, vaultLanguage, 0.9)}
              onGameResult={(key, correct) => progress.recordChallenge(correct)}
              onGoToVault={() => setActiveTab('vault')}
              word={practiceWord ? { word: practiceWord } : null}
              wordOptions={practiceWords}
              exampleSentence={exampleSentence}
              onWordChange={(nextWord) => {
                setSelectedPracticeWord(nextWord);
                setClozeInput('');
                setClozeFeedback(null);
                setUserSentence('');
                setAiEvaluation(null);
                setFrictionError('');
                setEvaluationError('');
              }}
              onPlaySentence={() => playClipAudio(exampleSentence, targetLang)}
              onPlayWord={() => playWordAudio(practiceWord, targetLang)}
              translations={translations}
              clozeInput={clozeInput}
              clozeFeedback={clozeFeedback}
              onVoiceInput={handleVoiceInput}
              isListeningSpeech={isListeningSpeech}
              userSentence={userSentence}
              onUserSentence={setUserSentence}
              onEvaluate={evaluateSentenceWithAI}
              isEvaluating={isEvaluatingSentence}
              evaluation={aiEvaluation}
              speechError={frictionError}
              evaluationError={evaluationError}
            />
          )}
          {activeTab === 'srs' && (
            <SrsView
              key={`${activeProfileId}:${vaultLanguage}`}
              words={vaultWords}
              languageName={LANGUAGES.find((language) => language.code === vaultLanguage)?.name}
              translations={translations}
              getCardStatus={(word) => getCardStatus(word, vaultLanguage)}
              hiddenWordKeys={restingWordKeys}
              onRetryCard={(word) => requestCard(word, vaultLanguage, { retry: true })}
              onSaveCard={(wordEntry, card) => updateWordCard(wordEntry.word, vaultLanguage, card)}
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
              onSearchAndMix={searchAndMixVaultClips}
              isSearching={isSearchingVault}
              onRemove={(word) => removeWord(word.word, vaultLanguage)}
              wordStatuses={wordStatuses}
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
