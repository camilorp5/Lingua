import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addActivity, getDayKey, getDayPoints, getRecentDays, getStreak } from '../utils/dailyProgress.js';

// { [perfil]: { days: { 'YYYY-MM-DD': { clips, challenges, correct } } } }
const STORAGE_KEY = 'clipLex_daily_progress';
const CLOCK_INTERVAL_MS = 60 * 1000;
// Minuto activo: app visible y algún toque, tecla, scroll o video en los últimos 3 minutos.
const ACTIVE_WINDOW_MS = 3 * 60 * 1000;
const INTERACTION_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'];

function readStore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

/** Actividad diaria del dispositivo: videos vistos, retos respondidos, meta y racha. */
export default function useDailyProgress(profileId, goal) {
  const [store, setStore] = useState(readStore);
  const [todayKey, setTodayKey] = useState(() => getDayKey());
  // Un mismo video solo cuenta una vez al día aunque se vuelva a ver.
  const countedClipsRef = useRef({ day: todayKey, keys: new Set() });

  const lastInteractionRef = useRef(0);
  useEffect(() => {
    const markActive = () => { lastInteractionRef.current = Date.now(); };
    // Abrir la app cuenta como actividad.
    markActive();
    INTERACTION_EVENTS.forEach((type) => window.addEventListener(type, markActive, { passive: true }));
    return () => INTERACTION_EVENTS.forEach((type) => window.removeEventListener(type, markActive));
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch (error) {
      console.warn('[Lingua] No se pudo guardar el progreso diario:', error);
    }
  }, [store]);

  const days = useMemo(() => store[profileId]?.days || {}, [profileId, store]);

  const record = useCallback((activity) => {
    if (!profileId) return;
    const now = new Date();
    const day = getDayKey(now);
    setStore((current) => ({
      ...current,
      [profileId]: {
        ...(current[profileId] || {}),
        days: addActivity(current[profileId]?.days, day, { hour: now.getHours(), ...activity })
      }
    }));
  }, [profileId]);

  // Cada minuto: cambio de día y, si la app está en uso, un minuto activo más.
  useEffect(() => {
    const interval = setInterval(() => {
      setTodayKey(getDayKey());
      const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
      if (visible && Date.now() - lastInteractionRef.current <= ACTIVE_WINDOW_MS) record({ minutes: 1, hour: undefined });
    }, CLOCK_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [record]);

  // `lang`: idioma del video (estadísticas por idioma).
  const recordClipWatched = useCallback((clipKey, lang) => {
    lastInteractionRef.current = Date.now();
    const day = getDayKey();
    if (countedClipsRef.current.day !== day) countedClipsRef.current = { day, keys: new Set() };
    if (!clipKey || countedClipsRef.current.keys.has(clipKey)) return;
    countedClipsRef.current.keys.add(clipKey);
    record({ clips: 1, lang });
  }, [record]);

  // `game`: id del juego de Fricción, o 'feed' para los retos rápidos del feed.
  const recordChallenge = useCallback((correct, game = 'feed') => {
    record({ challenges: 1, correct: correct ? 1 : 0, game });
  }, [record]);

  const today = days[todayKey];
  return {
    goal,
    todayPoints: getDayPoints(today),
    today: today || { clips: 0, challenges: 0, correct: 0 },
    streak: getStreak(days, goal, todayKey),
    recentDays: getRecentDays(days, 7, todayKey),
    days,
    todayKey,
    recordClipWatched,
    recordChallenge
  };
}
