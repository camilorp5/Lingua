// Progreso diario: actividad del día (videos vistos y retos respondidos), meta y racha de días.
// Funciones puras, probadas en server/tests/dailyProgress.test.js.

export const DAILY_GOALS = [10, 20, 30, 50];
export const DEFAULT_DAILY_GOAL = 20;
const MAX_STORED_DAYS = 120;

/** 'YYYY-MM-DD' en la hora local del dispositivo. */
export function getDayKey(date = new Date()) {
  const value = new Date(date);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

function previousDayKey(dayKey) {
  const [year, month, day] = dayKey.split('-').map(Number);
  return getDayKey(new Date(year, month - 1, day - 1, 12));
}

export const EMPTY_DAY = { clips: 0, challenges: 0, correct: 0 };

/** Puntos de actividad de un día: cada video visto y cada reto respondido suman 1. */
export function getDayPoints(day) {
  return (day?.clips || 0) + (day?.challenges || 0);
}

/** Suma actividad a un día (devuelve un nuevo objeto `days`, recortado a los últimos días). */
export function addActivity(days, dayKey, { clips = 0, challenges = 0, correct = 0 }) {
  const current = days?.[dayKey] || EMPTY_DAY;
  const next = {
    ...(days || {}),
    [dayKey]: {
      clips: current.clips + clips,
      challenges: current.challenges + challenges,
      correct: current.correct + correct
    }
  };
  const keys = Object.keys(next).sort();
  if (keys.length > MAX_STORED_DAYS) keys.slice(0, keys.length - MAX_STORED_DAYS).forEach((key) => delete next[key]);
  return next;
}

/**
 * Días seguidos cumpliendo la meta. Si hoy aún no se cumplió, la racha cuenta hasta ayer
 * (no se pierde hasta que termina el día).
 */
export function getStreak(days, goal, todayKey = getDayKey()) {
  let key = getDayPoints(days?.[todayKey]) >= goal ? todayKey : previousDayKey(todayKey);
  let streak = 0;
  while (getDayPoints(days?.[key]) >= goal) {
    streak += 1;
    key = previousDayKey(key);
  }
  return streak;
}

/** Últimos `count` días (del más antiguo a hoy) con sus puntos, para el gráfico de ajustes. */
export function getRecentDays(days, count = 7, todayKey = getDayKey()) {
  const result = [];
  let key = todayKey;
  for (let index = 0; index < count; index += 1) {
    result.unshift({ key, ...(days?.[key] || EMPTY_DAY), points: getDayPoints(days?.[key]) });
    key = previousDayKey(key);
  }
  return result;
}
