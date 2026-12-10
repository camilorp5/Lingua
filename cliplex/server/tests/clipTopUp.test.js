import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLIPS_PER_WORD, clipsFromSearchEntry, clipsOverlap, mergeClips } from '../services/clipTopUp.js';
import { parseArgs } from '../scripts/topUpClips.js';

const clip = (videoId, startSec, endSec = startSec + 10) => ({ videoId, startSec, endSec });

test('detecta clips repetidos o solapados del mismo video', () => {
  assert.equal(clipsOverlap(clip('aaaaaaaaaaa', 10), clip('aaaaaaaaaaa', 10)), true);
  assert.equal(clipsOverlap(clip('aaaaaaaaaaa', 10, 20), clip('aaaaaaaaaaa', 15, 25)), true);
  assert.equal(clipsOverlap(clip('aaaaaaaaaaa', 10, 20), clip('aaaaaaaaaaa', 20, 30)), false);
  assert.equal(clipsOverlap(clip('aaaaaaaaaaa', 10), clip('bbbbbbbbbbb', 10)), false);
});

test('conserva los clips existentes en su orden y completa hasta el límite', () => {
  const existing = [clip('aaaaaaaaaaa', 0), clip('bbbbbbbbbbb', 0)];
  const additions = [clip('aaaaaaaaaaa', 5), clip('ccccccccccc', 0), clip('ddddddddddd', 0), clip('eeeeeeeeeee', 0)];
  const { clips, added } = mergeClips(existing, additions, { limit: 4 });
  assert.deepEqual(clips.map((item) => item.videoId), ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd']);
  assert.equal(added.length, 2);
  assert.equal(clips[0], existing[0]);
});

test('no añade nada si ya está completo, y quita los excluidos', () => {
  const full = Array.from({ length: CLIPS_PER_WORD }, (_, index) => clip(`video${String(index).padStart(6, '0')}`, 0));
  assert.equal(mergeClips(full, [clip('zzzzzzzzzzz', 0)]).added.length, 0);
  const { clips } = mergeClips([clip('aaaaaaaaaaa', 0), clip('bbbbbbbbbbb', 0)], [clip('ccccccccccc', 0)], {
    isExcluded: (item) => item.videoId === 'bbbbbbbbbbb'
  });
  assert.deepEqual(clips.map((item) => item.videoId), ['aaaaaaaaaaa', 'ccccccccccc']);
});

test('lee clips de una entrada de la caché de búsquedas', () => {
  assert.deepEqual(clipsFromSearchEntry({ status: 200, body: [clip('aaaaaaaaaaa', 0)] }).length, 1);
  assert.deepEqual(clipsFromSearchEntry({ status: 404, body: { error: 'x' } }), []);
  assert.deepEqual(clipsFromSearchEntry(null), []);
});

test('valida los argumentos de top-up-clips', () => {
  assert.deepEqual(parseArgs(['--lang', 'pt', 'saudade', 'bom dia']).words, ['saudade', 'bom dia']);
  assert.equal(parseArgs(['--all', '--no-youtube']).youtube, false);
  assert.throws(() => parseArgs([]), /--all/);
  assert.throws(() => parseArgs(['saudade']), /--lang/);
  assert.throws(() => parseArgs(['--all', '--lang', 'pt', 'saudade']), /no ambos/);
});
