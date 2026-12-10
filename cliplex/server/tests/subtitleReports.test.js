import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSubtitleReport, sanitizeReportedLines } from '../services/subtitleReports.js';
import { parseArgs } from '../scripts/reviewSubtitles.js';

const NOW = new Date('2026-12-10T12:00:00.000Z');
const LATER = new Date('2026-12-11T08:30:00.000Z');

test('mergeSubtitleReport crea un reporte pendiente nuevo', () => {
  const report = mergeSubtitleReport(null, {
    videoId: 'dQw4w9WgXcQ', profileId: 'p1', word: 'hello', lang: 'en', startSec: 42,
    lines: [{ text: ' hello there ', startSec: 42, endSec: 44 }]
  }, NOW);

  assert.deepEqual(report, {
    videoId: 'dQw4w9WgXcQ',
    status: 'pending',
    reporters: ['p1'],
    reportCount: 1,
    contexts: [{ word: 'hello', lang: 'en' }],
    startSec: 42,
    lines: [{ text: 'hello there', startSec: 42, endSec: 44 }],
    firstReportedAt: NOW.toISOString(),
    lastReportedAt: NOW.toISOString()
  });
});

test('mergeSubtitleReport acumula reportes sin duplicar perfiles ni palabras', () => {
  const first = mergeSubtitleReport(null, { videoId: 'dQw4w9WgXcQ', profileId: 'p1', word: 'hello', lang: 'en', startSec: 1, lines: [{ text: 'a' }] }, NOW);
  const second = mergeSubtitleReport(first, { videoId: 'dQw4w9WgXcQ', profileId: 'p1', word: 'hello', lang: 'en', startSec: 1, lines: [] }, LATER);
  const third = mergeSubtitleReport(second, { videoId: 'dQw4w9WgXcQ', profileId: 'p2', word: 'world', lang: 'en', startSec: 1, lines: [] }, LATER);

  assert.equal(third.reportCount, 3);
  assert.deepEqual(third.reporters, ['p1', 'p2']);
  assert.deepEqual(third.contexts, [{ word: 'hello', lang: 'en' }, { word: 'world', lang: 'en' }]);
  // Sin líneas nuevas se conservan las del reporte anterior.
  assert.deepEqual(third.lines, [{ text: 'a' }]);
  assert.equal(third.firstReportedAt, NOW.toISOString());
  assert.equal(third.lastReportedAt, LATER.toISOString());
});

test('mergeSubtitleReport reabre un reporte ya revisado', () => {
  const resolved = { ...mergeSubtitleReport(null, { videoId: 'dQw4w9WgXcQ', profileId: 'p1' }, NOW), status: 'resolved', resolution: 'regenerated' };
  const reopened = mergeSubtitleReport(resolved, { videoId: 'dQw4w9WgXcQ', profileId: 'p2' }, LATER);
  assert.equal(reopened.status, 'pending');
  assert.equal(reopened.resolution, undefined);
});

test('sanitizeReportedLines descarta basura y limita el tamaño', () => {
  const lines = sanitizeReportedLines([
    { text: 'ok', startSec: -3 },
    { text: '   ' },
    { text: 42 },
    null,
    { text: 'x'.repeat(1000), startSec: 'nope' }
  ]);
  assert.deepEqual(lines, [{ text: 'ok', startSec: 0 }, { text: 'x'.repeat(300) }]);
  assert.equal(sanitizeReportedLines(Array.from({ length: 100 }, () => ({ text: 'a' }))).length, 30);
  assert.deepEqual(sanitizeReportedLines('no'), []);
});

test('review-subtitles: parseArgs', () => {
  assert.deepEqual(parseArgs(['--regenerate', 'a,b', '--ban', 'c', '--dismiss', 'd', '--dry-run', '--all']), {
    all: true, regenerate: ['a', 'b'], ban: ['c'], dismiss: ['d'], dryRun: true
  });
  assert.throws(() => parseArgs(['--ban']), /Falta el valor/);
  assert.throws(() => parseArgs(['palabra']), /Opción desconocida/);
});
