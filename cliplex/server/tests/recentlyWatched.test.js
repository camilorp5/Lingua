import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_WATCHES,
  getNoveltyRank,
  markWatched,
  orderByNovelty,
  pruneWatched
} from '../../src/utils/recentlyWatched.js';
import { interleaveByWord, seededRandom } from '../../src/utils/feedMix.js';
import { limitClipsForStatus } from '../../src/utils/weeklyEvaluation.js';
import { getReelClipKey } from '../../src/utils/reelClipKey.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1000 * DAY;
const key = (clip) => clip.id;
const seen = (views, daysAgo) => ({ views, at: NOW - daysAgo * DAY });
const ids = (clips) => clips.map(key);

test('markWatched counts views, but not the same viewing twice', () => {
  let history = markWatched({}, 'a', NOW);
  history = markWatched(history, 'a', NOW + 60_000);
  assert.deepEqual(history, { a: { views: 1, at: NOW } });
  history = markWatched(history, 'a', NOW + DAY);
  assert.deepEqual(history, { a: { views: 2, at: NOW + DAY } });
});

test('history saved by the previous version (dates only) counts as one view', () => {
  assert.deepEqual(pruneWatched({ a: NOW - DAY, broken: 'x' }, NOW), { a: seen(1, 1) });
  assert.deepEqual(markWatched({ a: NOW - DAY }, 'a', NOW), { a: seen(2, 0) });
});

test('pruneWatched remembers for months, then drops very old entries and caps the size', () => {
  assert.deepEqual(Object.keys(pruneWatched({ old: seen(1, 366), months: seen(1, 100) }, NOW)), ['months']);
  const many = Object.fromEntries(Array.from({ length: MAX_WATCHES + 10 }, (_, index) => [`k${index}`, { views: 1, at: NOW + index }]));
  const pruned = pruneWatched(many, NOW + MAX_WATCHES + 10);
  assert.equal(Object.keys(pruned).length, MAX_WATCHES);
  assert.equal(pruned.k0, undefined);
});

test('orderByNovelty: unseen, then rested with fewer views, then the ones seen lately', () => {
  const clips = ['today', 'often', 'rested', 'fresh', 'week'].map((id) => ({ id }));
  const history = { today: seen(1, 0), often: seen(5, 60), rested: seen(1, 20), week: seen(1, 8) };
  assert.deepEqual(ids(orderByNovelty(clips, history, key, NOW)), ['fresh', 'rested', 'often', 'week', 'today']);
});

test('the more a clip has been watched, the longer it rests', () => {
  const clips = [{ id: 'often' }, { id: 'once' }];
  assert.deepEqual(ids(orderByNovelty(clips, { often: seen(4, 16), once: seen(1, 15) }, key, NOW)), ['once', 'often']);
  assert.equal(getNoveltyRank([{ id: 'often' }], { often: seen(4, 16) }, key, NOW), 2);
  assert.equal(getNoveltyRank([{ id: 'once' }], { once: seen(1, 15) }, key, NOW), 1);
  assert.equal(getNoveltyRank(clips, { once: seen(1, 15) }, key, NOW), 0);
});

test('another moment of a known video comes after videos never seen at all', () => {
  const clips = [['aaaaaaaaaaa', 30], ['bbbbbbbbbbb', 5]].map(([videoId, startSec]) => ({ id: `${videoId}_${startSec}`, videoId, startSec }));
  const history = { 'aaaaaaaaaaa_10:aaaaaaaaaaa:10': seen(1, 1) };
  assert.deepEqual(orderByNovelty(clips, history, getReelClipKey, NOW).map((clip) => clip.videoId), ['bbbbbbbbbbb', 'aaaaaaaaaaa']);
});

test('interleaveByWord sends recently seen clips to the end without losing any', () => {
  const clips = ['uno', 'dos', 'tres'].flatMap((word) => [0, 1, 2].map((n) => ({ id: `${word}${n}`, keyword: word })));
  const history = { uno0: seen(1, 1), dos0: seen(1, 2), tres1: seen(1, 0) };
  const mixed = interleaveByWord(clips, { random: seededRandom('x'), history, getKey: key, now: NOW });
  assert.equal(mixed.length, clips.length);
  assert.deepEqual(new Set(ids(mixed)), new Set(ids(clips)));
  assert.deepEqual(new Set(ids(mixed.slice(-3))), new Set(Object.keys(history)));
  // Las primeras rondas siguen cubriendo todas las palabras.
  assert.deepEqual(new Set(mixed.slice(0, 3).map((clip) => clip.keyword)), new Set(['uno', 'dos', 'tres']));
});

test('within a round, words that still have unseen clips go first; red words keep two per round', () => {
  const clips = ['vista', 'roja', 'nueva'].flatMap((word) => [0, 1, 2].map((n) => ({ id: `${word}${n}`, keyword: word })));
  const history = { vista0: seen(1, 30), vista1: seen(1, 30), vista2: seen(1, 30) };
  for (let seed = 0; seed < 10; seed += 1) {
    const mixed = interleaveByWord(clips, { statuses: { roja: 'red' }, random: seededRandom(`s${seed}`), history, getKey: key, now: NOW });
    assert.equal(mixed[3].keyword, 'vista');
    assert.equal(mixed.slice(0, 4).filter((clip) => clip.keyword === 'roja').length, 2);
  }
});

test('weeks of daily use: every clip comes out before any repeats, and repeats stay even', () => {
  const words = Array.from({ length: 20 }, (_, index) => `w${index}`);
  const clips = words.flatMap((word) => Array.from({ length: 15 }, (_, n) => ({ id: `${word}-${n}`, keyword: word })));
  const random = seededRandom('semanas');
  let history = {};
  const views = new Map();
  for (let day = 0; day < 60; day += 1) {
    const now = NOW + day * DAY;
    interleaveByWord(clips, { random, history, getKey: key, now }).slice(0, 20).forEach((clip, index) => {
      history = markWatched(history, clip.id, now + index);
      views.set(clip.id, (views.get(clip.id) || 0) + 1);
    });
    if (day === 14) assert.equal(views.size, clips.length); // 15 días × 20 videos = los 300
  }
  assert.ok(Math.max(...views.values()) - Math.min(...views.values()) <= 2, `${Math.min(...views.values())}-${Math.max(...views.values())}`);
});

test('yellow words get their shortened list from the least watched clips', () => {
  const clips = Array.from({ length: 10 }, (_, index) => ({ id: `c${index}` }));
  const history = Object.fromEntries(clips.slice(0, 4).map((clip) => [clip.id, seen(1, 1)]));
  const limited = limitClipsForStatus(orderByNovelty(clips, history, key, NOW), 'yellow');
  assert.ok(limited.length < clips.length && limited.every((clip) => !history[clip.id]));
});
