import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addActivity, getDayKey, getDayPoints, getRecentDays, getStreak } from '../utils/dailyProgress.js';

// { [perfil]: { days: { 'YYYY-MM-DD': { clips, challenges, correct } } } }
const STORAGE_KEY = 'clipLex_daily_progress';
const CLOCK_INTERVAL_MS = 60 * 1000;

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

  useEffect(() => {
    const interval = setInterval(() => setTodayKey(getDayKey()), CLOCK_INTERVAL_MS);
    return () => clearInterval(interval);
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
    const day = getDayKey();
    setStore((current) => ({
      ...current,
      [profileId]: { ...(current[profileId] || {}), days: addActivity(current[profileId]?.days, day, activity) }
    }));
  }, [profileId]);

  const recordClipWatched = useCallback((clipKey) => {
    const day = getDayKey();
    if (countedClipsRef.current.day !== day) countedClipsRef.current = { day, keys: new Set() };
    if (!clipKey || countedClipsRef.current.keys.has(clipKey)) return;
    countedClipsRef.current.keys.add(clipKey);
    record({ clips: 1 });
  }, [record]);

  const recordChallenge = useCallback((correct) => {
    record({ challenges: 1, correct: correct ? 1 : 0 });
  }, [record]);

  const today = days[todayKey];
  return {
    goal,
    todayPoints: getDayPoints(today),
    today: today || { clips: 0, challenges: 0, correct: 0 },
    streak: getStreak(days, goal, todayKey),
    recentDays: getRecentDays(days, 7, todayKey),
    recordClipWatched,
    recordChallenge
  };
}
