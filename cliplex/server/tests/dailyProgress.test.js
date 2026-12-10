import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addActivity, getDayKey, getRecentDays, getStreak } from '../../src/utils/dailyProgress.js';

test('suma actividad por día', () => {
  let days = addActivity({}, '2026-12-10', { clips: 1 });
  days = addActivity(days, '2026-12-10', { challenges: 1, correct: 1 });
  assert.deepEqual(days['2026-12-10'], { clips: 1, challenges: 1, correct: 1 });
});

test('racha: días seguidos cumpliendo la meta; hoy sin cumplir no la rompe', () => {
  const days = {
    '2026-12-07': { clips: 20, challenges: 0, correct: 0 },
    '2026-12-08': { clips: 15, challenges: 5, correct: 3 },
    '2026-12-09': { clips: 25, challenges: 0, correct: 0 },
    '2026-12-10': { clips: 3, challenges: 0, correct: 0 }
  };
  assert.equal(getStreak(days, 20, '2026-12-10'), 3);
  assert.equal(getStreak({ ...days, '2026-12-10': { clips: 20, challenges: 0, correct: 0 } }, 20, '2026-12-10'), 4);
  assert.equal(getStreak(days, 20, '2026-12-12'), 0, 'un día sin cumplir rompe la racha');
});

test('cruza meses y da los últimos 7 días en orden', () => {
  const days = { '2026-11-30': { clips: 20, challenges: 0, correct: 0 }, '2026-12-01': { clips: 20, challenges: 0, correct: 0 } };
  assert.equal(getStreak(days, 20, '2026-12-01'), 2);
  const recent = getRecentDays(days, 7, '2026-12-01');
  assert.equal(recent.length, 7);
  assert.equal(recent[6].key, '2026-12-01');
  assert.equal(recent[5].key, '2026-11-30');
  assert.match(getDayKey(new Date(2026, 0, 5)), /^2026-01-05$/);
});
