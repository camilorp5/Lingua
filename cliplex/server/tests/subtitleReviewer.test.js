// Revisión automática de subtítulos reportados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSubtitleReviewer, decideReport } from '../services/subtitleReviewer.js';

const DAY = 24 * 60 * 60 * 1000;

test('qué se decide con cada reporte', () => {
  const once = { reporters: ['a'] };
  const same = { downloaded: true, changed: false, verdict: 'ok' };
  assert.equal(decideReport(once, { ...same, verdict: 'broken' }), 'banned');
  assert.equal(decideReport(once, { ...same, changed: true }), 'regenerated');
  assert.equal(decideReport(once, same), 'dismissed');
  assert.equal(decideReport({ reporters: ['a', 'b'] }, same), 'banned');
  assert.equal(decideReport({ ...once, reviews: 1 }, same), 'banned');
  assert.equal(decideReport(once, { ...same, downloaded: false }), null);
  assert.equal(decideReport(once, { ...same, verdict: null }), null);
});

function setup({ reports, fresh, verdict = 'ok' }) {
  const state = { time: 10 * DAY, log: [] };
  const log = (name) => async (...args) => { state.log.push([name, args[0]?.videoId || args[0], args[1]].filter(Boolean)); };
  const reviewer = createSubtitleReviewer({
    listReports: async () => reports,
    getStoredClip: async () => ({ startSec: 0, endSec: 5, lines: [{ text: 'Você topa?' }] }),
    download: async () => { if (!fresh) throw new Error('429'); return { transcript: fresh, language: 'pt' }; },
    getLines: (transcript) => transcript,
    judge: async () => verdict,
    applyTranscript: log('apply'), ban: log('ban'), resolve: log('resolve'), postpone: log('postpone'),
    now: () => state.time
  });
  return { state, reviewer };
}
const report = { videoId: 'v1', reporters: ['a'], contexts: [{ word: 'topa', lang: 'pt' }] };

test('subtítulos nuevos y correctos: se aplican; ininteligibles: se quita el video', async () => {
  const better = setup({ reports: [report], fresh: [{ text: 'você topa sair' }] });
  await better.reviewer.check();
  assert.deepEqual(better.state.log, [['apply', 'v1'], ['resolve', 'v1', 'regenerated']]);
  const broken = setup({ reports: [report], fresh: [{ text: 'xx' }], verdict: 'broken' });
  await broken.reviewer.check();
  assert.deepEqual(broken.state.log, [['ban', 'v1'], ['resolve', 'v1', 'banned']]);
});

test('si no se pueden descargar sigue pendiente y se reintenta otro día', async () => {
  const { state, reviewer } = setup({ reports: [report] });
  await reviewer.check();
  assert.deepEqual(state.log, [['postpone', 'v1']]);
  const recent = setup({ reports: [{ ...report, lastReviewAt: new Date(10 * DAY - 1000).toISOString() }] });
  await recent.reviewer.check();
  assert.deepEqual(recent.state.log, []);
});

test('no se leen los reportes a cada rato, salvo que llegue uno nuevo', async () => {
  const { state, reviewer } = setup({ reports: [report] });
  await reviewer.check();
  await reviewer.check();
  assert.equal(state.log.length, 1);
  await reviewer.check({ force: true });
  assert.equal(state.log.length, 2);
});
