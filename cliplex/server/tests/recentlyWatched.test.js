import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_RECENT_WATCHES,
  RECENT_WATCH_WINDOW_MS,
  markWatched,
  moveSeenToEnd,
  pruneWatched
} from '../../src/utils/recentlyWatched.js';
import { interleaveByWord, seededRandom } from '../../src/utils/feedMix.js';

const key = (clip) => clip.id;

test('moveSeenToEnd keeps every clip and puts the oldest-seen first among the seen', () => {
  const clips = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  const ordered = moveSeenToEnd(clips, { a: 200, c: 100 }, key);
  assert.deepEqual(ordered.map(key), ['b', 'd', 'c', 'a']);
});

test('pruneWatched drops old entries and caps the size', () => {
  const now = 10 * RECENT_WATCH_WINDOW_MS;
  assert.deepEqual(pruneWatched({ old: now - RECENT_WATCH_WINDOW_MS - 1, fresh: now - 5 }, now), { fresh: now - 5 });
  let watched = {};
  for (let index = 0; index < MAX_RECENT_WATCHES + 10; index += 1) watched = markWatched(watched, `k${index}`, now + index);
  assert.equal(Object.keys(watched).length, MAX_RECENT_WATCHES);
  assert.ok(watched[`k${MAX_RECENT_WATCHES + 9}`]);
  assert.equal(watched.k0, undefined);
});

test('interleaveByWord sends recently seen clips to the end without losing any', () => {
  const clips = ['uno', 'dos', 'tres'].flatMap((word) => [0, 1, 2].map((n) => ({ id: `${word}${n}`, keyword: word })));
  const seenAt = { uno0: 5, dos0: 3, tres1: 9 };
  const mixed = interleaveByWord(clips, { random: seededRandom('x'), seenAt, getKey: key });
  assert.equal(mixed.length, clips.length);
  assert.deepEqual(new Set(mixed.map(key)), new Set(clips.map(key)));
  assert.deepEqual(new Set(mixed.slice(-3).map(key)), new Set(Object.keys(seenAt)));
  // Las primeras rondas siguen cubriendo todas las palabras.
  assert.deepEqual(new Set(mixed.slice(0, 3).map((clip) => clip.keyword)), new Set(['uno', 'dos', 'tres']));
});
