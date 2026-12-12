// Estadísticas del usuario (pantalla "Estadísticas" de Ajustes). Funciones puras sobre los datos
// que ya guarda la app: actividad diaria (dailyProgress), bóveda y evaluación semanal.
// Probadas en server/tests/stats.test.js.
import { EMPTY_DAY, getDayKey, getDayPoints } from './dailyProgress.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function parseDayKey(key) {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

function shiftDayKey(key, offset) {
  const date = parseDayKey(key);
  date.setDate(date.getDate() + offset);
  return getDayKey(date);
}

function ratio(part, whole) {
  return whole ? part / whole : null;
}

/** Días del periodo (del más antiguo a `todayKey`), con todos sus datos y los ceros rellenos. */
export function getDaySeries(days, rangeDays, todayKey = getDayKey()) {
  return Array.from({ length: rangeDays }, (_, index) => {
    const key = shiftDayKey(todayKey, index - rangeDays + 1);
    const day = days?.[key] || EMPTY_DAY;
    return {
      key,
      clips: day.clips || 0,
      challenges: day.challenges || 0,
      correct: day.correct || 0,
      minutes: day.minutes || 0,
      points: getDayPoints(day),
      accuracy: ratio(day.correct || 0, day.challenges || 0)
    };
  });
}

/** Totales de un periodo: { clips, challenges, correct, minutes, points, activeDays, accuracy }. */
export function summarizeSeries(series) {
  const total = series.reduce((sum, day) => ({
    clips: sum.clips + day.clips,
    challenges: sum.challenges + day.challenges,
    correct: sum.correct + day.correct,
    minutes: sum.minutes + day.minutes,
    points: sum.points + day.points,
    activeDays: sum.activeDays + (day.points > 0 ? 1 : 0)
  }), { clips: 0, challenges: 0, correct: 0, minutes: 0, points: 0, activeDays: 0 });
  return { ...total, days: series.length, accuracy: ratio(total.correct, total.challenges) };
}

/** Resumen del periodo y del periodo anterior de igual duración (para los deltas). */
export function comparePeriods(days, rangeDays, todayKey = getDayKey()) {
  const current = summarizeSeries(getDaySeries(days, rangeDays, todayKey));
  const previous = summarizeSeries(getDaySeries(days, rangeDays, shiftDayKey(todayKey, -rangeDays)));
  return { current, previous };
}

/** Cambio relativo (0.25 = +25 %); null si no hay base con la que comparar. */
export function relativeChange(current, previous) {
  if (current === null || previous === null || previous === undefined || !previous) return null;
  return (current - previous) / previous;
}

/** Media móvil de la precisión (aciertos / retos acumulados en la ventana); null sin retos. */
export function rollingAccuracy(series, window = 7) {
  return series.map((day, index) => {
    const slice = series.slice(Math.max(0, index - window + 1), index + 1);
    const challenges = slice.reduce((sum, item) => sum + item.challenges, 0);
    const correct = slice.reduce((sum, item) => sum + item.correct, 0);
    return { key: day.key, value: ratio(correct, challenges), challenges };
  });
}

/** Racha más larga de días seguidos cumpliendo la meta, en todo el historial guardado. */
export function getBestStreak(days, goal) {
  const keys = Object.keys(days || {}).filter((key) => getDayPoints(days[key]) >= goal).sort();
  let best = 0;
  let run = 0;
  let previous = null;
  for (const key of keys) {
    run = previous && shiftDayKey(previous, 1) === key ? run + 1 : 1;
    best = Math.max(best, run);
    previous = key;
  }
  return best;
}

/**
 * Calendario tipo "contribuciones": `weeks` columnas de lunes a domingo que acaban en la semana
 * de `todayKey`. Cada celda: { key, points, future } (future = días después de hoy).
 */
export function getCalendar(days, weeks = 17, todayKey = getDayKey()) {
  const today = parseDayKey(todayKey);
  const mondayOffset = (today.getDay() + 6) % 7;
  const start = shiftDayKey(todayKey, -mondayOffset - (weeks - 1) * 7);
  return Array.from({ length: weeks }, (_, week) => Array.from({ length: 7 }, (_, weekday) => {
    const key = shiftDayKey(start, week * 7 + weekday);
    return { key, points: getDayPoints(days?.[key]), future: key > todayKey };
  }));
}

/** Actividad por día de la semana (lunes = 0) y hora: matriz 7 × 24 con los eventos del periodo. */
export function getHourHeatmap(days, rangeDays, todayKey = getDayKey()) {
  const grid = Array.from({ length: 7 }, () => Array(24).fill(0));
  let total = 0;
  for (const { key } of getDaySeries(days, rangeDays, todayKey)) {
    const hours = days?.[key]?.hours;
    if (!hours) continue;
    const weekday = (parseDayKey(key).getDay() + 6) % 7;
    for (const [hour, count] of Object.entries(hours)) {
      grid[weekday][Number(hour)] += count;
      total += count;
    }
  }
  return { grid, total };
}

/** Uso de cada juego en el periodo, de más a menos jugado: [{ id, played, correct, accuracy }]. */
export function getGameStats(days, rangeDays, todayKey = getDayKey()) {
  const totals = {};
  for (const { key } of getDaySeries(days, rangeDays, todayKey)) {
    for (const [id, game] of Object.entries(days?.[key]?.games || {})) {
      totals[id] = {
        played: (totals[id]?.played || 0) + (game.played || 0),
        correct: (totals[id]?.correct || 0) + (game.correct || 0)
      };
    }
  }
  return Object.entries(totals)
    .map(([id, game]) => ({ id, ...game, accuracy: ratio(game.correct, game.played) }))
    .sort((left, right) => right.played - left.played || left.id.localeCompare(right.id));
}

/** Videos vistos por idioma en el periodo: [{ lang, clips }], de más a menos. */
export function getLanguageClips(days, rangeDays, todayKey = getDayKey()) {
  const totals = {};
  for (const { key } of getDaySeries(days, rangeDays, todayKey)) {
    for (const [lang, clips] of Object.entries(days?.[key]?.langs || {})) totals[lang] = (totals[lang] || 0) + clips;
  }
  return Object.entries(totals).map(([lang, clips]) => ({ lang, clips })).sort((left, right) => right.clips - left.clips);
}

/**
 * Palabras de la bóveda por el nivel de su ÚLTIMA evaluación: { mastered, green, yellow, red,
 * none }. `mastered`: verdes con meses de racha (dominadas); `green`: verdes aún en consolidación.
 * `languages`: { [idioma]: { words: { [clave]: { status } } } } (datos guardados de la evaluación
 * semanal). Se usa el último resultado y no el color vigente: una palabra dominada sigue contando
 * como dominada aunque esta semana le toque repaso.
 */
export function getStatusBreakdown(vaults, languages) {
  const counts = { mastered: 0, green: 0, yellow: 0, red: 0, none: 0 };
  for (const [lang, words] of Object.entries(vaults || {})) {
    const results = languages?.[lang]?.words || {};
    for (const entry of words || []) {
      const key = entry.word.toLocaleLowerCase();
      const result = results[key] || results[`${lang}:${key}`];
      const status = result?.status === 'green' && result.mastered ? 'mastered' : result?.status;
      counts[status in counts && status !== 'none' ? status : 'none'] += 1;
    }
  }
  return counts;
}

/**
 * Tamaño de la bóveda día a día (acumulado según `savedAt`) durante los últimos `rangeDays`:
 * [{ key, value }]. Las palabras sin fecha cuentan desde el principio.
 */
export function getVaultGrowth(vaults, rangeDays, todayKey = getDayKey()) {
  const savedKeys = Object.values(vaults || {}).flat()
    .map((entry) => {
      const time = Date.parse(entry?.savedAt || '');
      return Number.isFinite(time) ? getDayKey(new Date(time)) : '';
    })
    .sort();
  return getDaySeries({}, rangeDays, todayKey).map(({ key }) => ({
    key,
    value: savedKeys.filter((savedKey) => savedKey <= key).length
  }));
}

/** Resultados de la evaluación semanal en orden cronológico: [{ lang, takenAt, correct, total, score }]. */
export function getEvaluationHistory(languages) {
  return Object.entries(languages || {})
    .flatMap(([lang, data]) => (data?.history || []).map((item) => ({
      lang,
      takenAt: item.takenAt,
      correct: item.correct || 0,
      total: item.total || 0,
      score: ratio(item.correct || 0, item.total || 0)
    })))
    .filter((item) => item.total > 0 && Number.isFinite(Date.parse(item.takenAt)))
    .sort((left, right) => Date.parse(left.takenAt) - Date.parse(right.takenAt));
}

/** Las palabras con peor resultado en su última evaluación: [{ lang, word, ratio, status }]. */
export function getHardestWords(vaults, languages, limit = 5) {
  const rows = [];
  for (const [lang, words] of Object.entries(vaults || {})) {
    const results = languages?.[lang]?.words || {};
    for (const entry of words || []) {
      const key = entry.word.toLocaleLowerCase();
      const result = results[key] || results[`${lang}:${key}`];
      if (result && Number.isFinite(result.ratio)) rows.push({ lang, word: entry.word, ratio: result.ratio, status: result.status });
    }
  }
  return rows.sort((left, right) => left.ratio - right.ratio || left.word.localeCompare(right.word)).slice(0, limit);
}

/** Días transcurridos desde la primera actividad guardada (antigüedad del usuario). */
export function getDaysSinceFirstActivity(days, todayKey = getDayKey()) {
  const first = Object.keys(days || {}).filter((key) => getDayPoints(days[key]) > 0).sort()[0];
  return first ? Math.round((parseDayKey(todayKey) - parseDayKey(first)) / DAY_MS) + 1 : 0;
}

/**
 * Tendencia lineal (mínimos cuadrados) de `field` a lo largo de la serie:
 * { slope (unidades por día), intercept, r2 }; null con menos de 3 días o sin variación.
 */
export function getTrend(series, field = 'points') {
  const n = series.length;
  if (n < 3) return null;
  const ys = series.map((day) => day[field] || 0);
  const meanX = (n - 1) / 2;
  const meanY = ys.reduce((sum, value) => sum + value, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  ys.forEach((y, x) => {
    sxy += (x - meanX) * (y - meanY);
    sxx += (x - meanX) ** 2;
    syy += (y - meanY) ** 2;
  });
  if (!syy) return null;
  const slope = sxy / sxx;
  return { slope, intercept: meanY - slope * meanX, r2: (sxy * sxy) / (sxx * syy) };
}

/** Media de puntos por día de la semana (lunes = 0) en el periodo: [{ weekday, average, days }]. */
export function getWeekdayProfile(series) {
  const totals = Array.from({ length: 7 }, (_, weekday) => ({ weekday, points: 0, days: 0 }));
  for (const day of series) {
    const weekday = (parseDayKey(day.key).getDay() + 6) % 7;
    totals[weekday].points += day.points;
    totals[weekday].days += 1;
  }
  return totals.map(({ weekday, points, days }) => ({ weekday, days, average: days ? points / days : 0 }));
}

/** Hora con más actividad en el mapa de calor: { hour, count } o null si no hay datos. */
export function getPeakHour(grid) {
  const byHour = Array(24).fill(0);
  grid.forEach((row) => row.forEach((count, hour) => { byHour[hour] += count; }));
  const max = Math.max(...byHour);
  return max > 0 ? { hour: byHour.indexOf(max), count: max } : null;
}

/** Nivel 0–4 de un valor para una escala secuencial (0 = sin actividad). */
export function getLevel(value, max) {
  if (!value || !max) return 0;
  return Math.min(4, Math.max(1, Math.ceil((value / max) * 4)));
}
