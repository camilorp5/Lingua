import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EVALUATION_DURATION_MS,
  getActiveStatuses,
  getAvailability,
  getMasteryLevel,
  isValidSchedule,
  scoreEvaluation,
  toStoredWordResults
} from '../utils/weeklyEvaluation.js';
import { tk } from '../i18n/index.js';

// { [perfil]: { schedule, languages: { [idioma]: { lastTakenAt, words: { [clave]: resultado }, history } } } }
// Va en su propia clave: no cambia el formato de la bóveda ni de los perfiles.
const STORAGE_KEY = 'clipLex_weekly_evaluation';
const MAX_HISTORY = 20;
const CLOCK_INTERVAL_MS = 30 * 1000;
const EMPTY_PROFILE = { schedule: null, languages: {} };
const EMPTY_LANGUAGE = { lastTakenAt: null, words: {}, history: [] };

function readStore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    return { data: saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}, error: '' };
  } catch (error) {
    console.error('Could not read the weekly evaluation data:', error);
    return { data: {}, error: tk('No se pudieron cargar los datos de la evaluación semanal.') };
  }
}

export default function useWeeklyEvaluation(profileId, { onFinished } = {}) {
  const [initial] = useState(readStore);
  const [store, setStore] = useState(initial.data);
  const [storageError, setStorageError] = useState(initial.error);
  const [now, setNow] = useState(() => Date.now());
  // Prueba en curso (en memoria): sobrevive a cambiar de pestaña, no a recargar la página.
  const [session, setSession] = useState(null);
  const [lastResult, setLastResult] = useState(null);

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), CLOCK_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
      if (active) setStorageError('');
    }).catch((error) => {
      console.error('Could not save the weekly evaluation data:', error);
      if (active) setStorageError(tk('No se pudieron guardar los resultados de la evaluación.'));
    });
    return () => {
      active = false;
    };
  }, [store]);

  const profileData = (profileId && store[profileId]) || EMPTY_PROFILE;
  const schedule = isValidSchedule(profileData.schedule) ? profileData.schedule : null;

  const updateProfile = useCallback((update) => {
    if (!profileId) return;
    setStore((current) => ({ ...current, [profileId]: update(current[profileId] || EMPTY_PROFILE) }));
  }, [profileId]);

  // Confirmar (o cambiar) el horario: la prueba se habilita en la siguiente ocurrencia.
  const confirmSchedule = useCallback(({ weekday, hour, minute }) => {
    updateProfile((current) => ({
      ...current,
      schedule: { weekday, hour, minute, confirmedAt: new Date().toISOString() }
    }));
  }, [updateProfile]);

  const getLanguageData = useCallback(
    (lang) => profileData.languages?.[lang] || EMPTY_LANGUAGE,
    [profileData]
  );

  const getLanguageAvailability = useCallback(
    (lang) => getAvailability(schedule, getLanguageData(lang).lastTakenAt, now),
    [getLanguageData, now, schedule]
  );

  // Colores vigentes por idioma: { idioma: { clave: 'green' | 'yellow' | 'red' } }.
  const statusesByLanguage = useMemo(() => {
    const result = {};
    Object.entries(profileData.languages || {}).forEach(([lang, data]) => {
      result[lang] = getActiveStatuses(data.words, now);
    });
    return result;
  }, [now, profileData]);

  // Nivel de cada palabra según su último resultado: { idioma: { clave: 'mastered' | 'consolidating' | 'yellow' | 'red' } }.
  const levelsByLanguage = useMemo(() => {
    const result = {};
    Object.entries(profileData.languages || {}).forEach(([lang, data]) => {
      result[lang] = {};
      Object.entries(data.words || {}).forEach(([key, wordResult]) => {
        const level = getMasteryLevel(wordResult);
        if (level) result[lang][key] = level;
      });
    });
    return result;
  }, [profileData]);

  const activeSession = session && session.profileId === profileId ? session : null;

  // `weekStart`: fecha del horario de esta semana (desde ella se cuentan los intervalos).
  const startSession = useCallback((lang, words, questions, { weekStart, durationMs } = {}) => {
    if (!profileId || !questions.length) return;
    const startedAt = Date.now();
    setLastResult(null);
    setSession({
      profileId,
      lang,
      words,
      questions,
      answers: {},
      index: 0,
      startedAt,
      weekStart: Number.isFinite(weekStart) ? weekStart : startedAt,
      durationMs: Number.isFinite(durationMs) ? durationMs : EVALUATION_DURATION_MS
    });
  }, [profileId]);

  const answerQuestion = useCallback((questionId, value) => {
    setSession((current) => (current ? { ...current, answers: { ...current.answers, [questionId]: value } } : current));
  }, []);

  const goToQuestion = useCallback((index) => {
    setSession((current) => (
      current ? { ...current, index: Math.max(0, Math.min(current.questions.length - 1, index)) } : current
    ));
  }, []);

  const finishedSessionsRef = useRef(new Set());
  const onFinishedRef = useRef(onFinished);
  useEffect(() => {
    onFinishedRef.current = onFinished;
  }, [onFinished]);

  // Cierra la prueba (botón "Finalizar prueba" o tiempo agotado), la corrige y guarda los colores.
  const finishSession = useCallback((reason = 'finished') => {
    // Una prueba solo se cierra una vez (botón y tiempo agotado pueden coincidir).
    if (!activeSession || finishedSessionsRef.current.has(activeSession.startedAt)) return;
    finishedSessionsRef.current.add(activeSession.startedAt);
    const finishedAt = Date.now();
    const score = scoreEvaluation(activeSession.questions, activeSession.answers, activeSession.words);
    const { lang, weekStart } = activeSession;
    const durationMs = activeSession.durationMs || EVALUATION_DURATION_MS;
    const previous = profileData.languages?.[lang]?.words || {};
    const stored = toStoredWordResults(score.perWord, finishedAt, { previous, weekStart });
    updateProfile((current) => {
      const languageData = current.languages?.[lang] || EMPTY_LANGUAGE;
      return {
        ...current,
        languages: {
          ...current.languages,
          [lang]: {
            lastTakenAt: new Date(finishedAt).toISOString(),
            words: { ...languageData.words, ...stored },
            history: [
              {
                takenAt: new Date(finishedAt).toISOString(),
                correct: score.correct,
                total: score.total,
                durationMs: Math.min(finishedAt - activeSession.startedAt, durationMs),
                reason
              },
              ...(languageData.history || [])
            ].slice(0, MAX_HISTORY)
          }
        }
      };
    });
    setLastResult({ ...score, stored, lang, reason, finishedAt });
    setSession(null);
    setNow(finishedAt);
    onFinishedRef.current?.({ lang, reason });
  }, [activeSession, profileData, updateProfile]);

  // Tiempo agotado: la prueba se cierra al acabar su tiempo aunque estés en otra pestaña.
  const finishSessionRef = useRef(finishSession);
  useEffect(() => {
    finishSessionRef.current = finishSession;
  }, [finishSession]);
  const sessionStartedAt = activeSession?.startedAt;
  const sessionDurationMs = activeSession?.durationMs || EVALUATION_DURATION_MS;
  useEffect(() => {
    if (!sessionStartedAt) return undefined;
    const timeout = setTimeout(
      () => finishSessionRef.current('timeout'),
      Math.max(0, sessionStartedAt + sessionDurationMs - Date.now())
    );
    return () => clearTimeout(timeout);
  }, [sessionDurationMs, sessionStartedAt]);

  const dismissResult = useCallback(() => setLastResult(null), []);

  return {
    schedule,
    confirmSchedule,
    getLanguageData,
    getLanguageAvailability,
    statusesByLanguage,
    levelsByLanguage,
    now,
    session: activeSession,
    startSession,
    answerQuestion,
    goToQuestion,
    finishSession,
    lastResult: lastResult && activeSession === null ? lastResult : null,
    dismissResult,
    storageError
  };
}
