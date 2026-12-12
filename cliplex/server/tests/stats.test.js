import test from 'node:test';
import assert from 'node:assert/strict';
import {
  comparePeriods,
  getBestStreak,
  getCalendar,
  getDaySeries,
  getDaysSinceFirstActivity,
  getEvaluationHistory,
  getGameStats,
  getHardestWords,
  getHourHeatmap,
  getLanguageClips,
  getLevel,
  getPeakHour,
  getStatusBreakdown,
  getTrend,
  getVaultGrowth,
  getWeekdayProfile,
  relativeChange,
  rollingAccuracy,
  summarizeSeries
} from '../../src/utils/stats.js';
import { addActivity } from '../../src/utils/dailyProgress.js';

const TODAY = '2026-12-10'; // jueves
const days = {
  '2026-12-01': { clips: 2, challenges: 4, correct: 2 },
  '2026-12-08': { clips: 5, challenges: 2, correct: 2, minutes: 12, hours: { 9: 3, 21: 4 }, langs: { pt: 5 }, games: { decode: { played: 2, correct: 1 } } },
  '2026-12-09': { clips: 10, challenges: 10, correct: 5, hours: { 21: 20 }, langs: { pt: 6, es: 4 }, games: { decode: { played: 1, correct: 1 }, story: { played: 5, correct: 5 } } },
  '2026-12-10': { clips: 20, challenges: 0, correct: 0 }
};

test('getDaySeries rellena los días vacíos y calcula puntos y precisión', () => {
  const series = getDaySeries(days, 4, TODAY);
  assert.deepEqual(series.map((day) => day.key), ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']);
  assert.deepEqual(series.map((day) => day.points), [0, 7, 20, 20]);
  assert.deepEqual(series.map((day) => day.accuracy), [null, 1, 0.5, null]);
  assert.equal(series[1].minutes, 12);
});

test('summarizeSeries y comparePeriods: totales, días activos y deltas', () => {
  const summary = summarizeSeries(getDaySeries(days, 7, TODAY));
  assert.equal(summary.points, 47);
  assert.equal(summary.activeDays, 3);
  assert.equal(summary.accuracy, 7 / 12);
  const { current, previous } = comparePeriods(days, 7, TODAY);
  assert.equal(current.points, 47);
  assert.equal(previous.points, 6);
  assert.equal(relativeChange(10, 5), 1);
  assert.equal(relativeChange(10, 0), null);
});

test('rollingAccuracy acumula aciertos y retos de la ventana', () => {
  const rolling = rollingAccuracy(getDaySeries(days, 3, TODAY), 2);
  assert.deepEqual(rolling.map((item) => item.value), [1, 7 / 12, 0.5]);
});

test('getBestStreak y getDaysSinceFirstActivity', () => {
  assert.equal(getBestStreak(days, 5), 3);
  assert.equal(getBestStreak(days, 10), 2);
  assert.equal(getDaysSinceFirstActivity(days, TODAY), 10);
  assert.equal(getDaysSinceFirstActivity({}, TODAY), 0);
});

test('getCalendar: semanas de lunes a domingo que acaban en la semana de hoy', () => {
  const calendar = getCalendar(days, 2, TODAY);
  assert.equal(calendar.length, 2);
  assert.equal(calendar[0][0].key, '2026-11-30');
  assert.equal(calendar[1][0].key, '2026-12-07');
  assert.equal(calendar[1][3].points, 20);
  assert.equal(calendar[1][4].future, true);
});

test('getHourHeatmap y getPeakHour', () => {
  const { grid, total } = getHourHeatmap(days, 7, TODAY);
  assert.equal(total, 27);
  assert.equal(grid[1][9], 3); // martes 8 a las 9
  assert.equal(grid[2][21], 20); // miércoles 9 a las 21
  assert.deepEqual(getPeakHour(grid), { hour: 21, count: 24 });
  assert.equal(getPeakHour([Array(24).fill(0)]), null);
});

test('getGameStats y getLanguageClips ordenan de más a menos', () => {
  assert.deepEqual(getGameStats(days, 7, TODAY), [
    { id: 'story', played: 5, correct: 5, accuracy: 1 },
    { id: 'decode', played: 3, correct: 2, accuracy: 2 / 3 }
  ]);
  assert.deepEqual(getLanguageClips(days, 7, TODAY), [{ lang: 'pt', clips: 11 }, { lang: 'es', clips: 4 }]);
});

test('bóveda: estados, crecimiento y palabras más difíciles', () => {
  const vaults = {
    pt: [
      { word: 'Saudade', savedAt: '2026-12-08T10:00:00' },
      { word: 'boné', savedAt: '2026-12-10T10:00:00' },
      { word: 'polvo' }
    ],
    es: [{ word: 'polvo', savedAt: '2026-12-09T10:00:00' }]
  };
  // Último resultado guardado (una verde que ya toca repasar sigue contando como dominada).
  const results = { pt: { words: { saudade: { status: 'red' }, boné: { status: 'green', nextDueAt: '2026-01-01' } } } };
  assert.deepEqual(getStatusBreakdown(vaults, results), { mastered: 0, green: 1, yellow: 0, red: 1, none: 2 });
  // "polvo" (pt) no tiene fecha: cuenta desde el principio.
  assert.deepEqual(getVaultGrowth(vaults, 3, TODAY).map((item) => item.value), [2, 3, 4]);
  const languages = { pt: { words: { saudade: { ratio: 0.2, status: 'red' }, boné: { ratio: 0.9, status: 'green' } } } };
  assert.deepEqual(getHardestWords(vaults, languages, 1), [{ lang: 'pt', word: 'Saudade', ratio: 0.2, status: 'red' }]);
});

test('getEvaluationHistory ordena las pruebas y calcula la nota', () => {
  const history = getEvaluationHistory({
    pt: { history: [{ takenAt: '2026-12-08T10:00:00Z', correct: 8, total: 10 }, { takenAt: 'mal', correct: 1, total: 2 }] },
    es: { history: [{ takenAt: '2026-12-01T10:00:00Z', correct: 3, total: 6 }] }
  });
  assert.deepEqual(history.map((item) => [item.lang, item.score]), [['es', 0.5], ['pt', 0.8]]);
});

test('getTrend: pendiente por mínimos cuadrados y R²', () => {
  const series = [1, 2, 3, 4].map((points, index) => ({ key: `d${index}`, points }));
  const trend = getTrend(series);
  assert.equal(trend.slope, 1);
  assert.equal(trend.intercept, 1);
  assert.equal(trend.r2, 1);
  assert.equal(getTrend(series.map((day) => ({ ...day, points: 5 }))), null);
  assert.equal(getTrend(series.slice(0, 2)), null);
});

test('getWeekdayProfile y getLevel', () => {
  const profile = getWeekdayProfile(getDaySeries(days, 14, TODAY));
  assert.equal(profile[1].average, (6 + 7) / 2); // martes 1 y martes 8
  assert.equal(profile[1].days, 2);
  assert.deepEqual([0, 1, 5, 10, 20, 99].map((value) => getLevel(value, 20)), [0, 1, 1, 2, 4, 4]);
});

test('addActivity guarda horas, idiomas, juegos y minutos sin romper los días antiguos', () => {
  const next = addActivity({ '2026-12-10': { clips: 1, challenges: 0, correct: 0 } }, '2026-12-10', { clips: 1, hour: 8, lang: 'pt' });
  assert.deepEqual(next['2026-12-10'], { clips: 2, challenges: 0, correct: 0, hours: { 8: 1 }, langs: { pt: 1 } });
  const game = addActivity(next, '2026-12-10', { challenges: 1, correct: 1, hour: 8, game: 'decode' });
  assert.deepEqual(game['2026-12-10'].games, { decode: { played: 1, correct: 1 } });
  assert.equal(game['2026-12-10'].hours[8], 2);
  const minutes = addActivity(game, '2026-12-10', { minutes: 1 });
  assert.equal(minutes['2026-12-10'].minutes, 1);
});
