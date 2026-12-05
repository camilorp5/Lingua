import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidVideoId, withoutBannedClips } from '../services/bannedVideos.js';
import { parseBannedExport } from '../scripts/refreshVideos.js';

test('valida IDs de video de YouTube', () => {
  assert.equal(isValidVideoId('dQw4w9WgXcQ'), true);
  assert.equal(isValidVideoId('corto'), false);
  assert.equal(isValidVideoId('../../etc/pa'), false);
  assert.equal(isValidVideoId(null), false);
});

test('withoutBannedClips quita los clips de videos prohibidos', () => {
  const clips = [{ videoId: 'aaaaaaaaaaa' }, { videoId: 'bbbbbbbbbbb' }];
  assert.deepEqual(withoutBannedClips(clips, new Set(['aaaaaaaaaaa'])), [{ videoId: 'bbbbbbbbbbb' }]);
  assert.equal(withoutBannedClips(clips, new Set()), clips);
});

test('lee la exportación del navegador (todos los perfiles) y listas simples', () => {
  const exported = {
    perfilA: { 'pt:saudade': ['aaaaaaaaaaa', 'no-valido'], 'en:wardrobe': ['bbbbbbbbbbb'] },
    perfilB: { 'pt-BR:chapéu': ['ccccccccccc'] }
  };
  assert.deepEqual(parseBannedExport(exported), [
    { videoId: 'aaaaaaaaaaa', word: 'saudade', lang: 'pt' },
    { videoId: 'bbbbbbbbbbb', word: 'wardrobe', lang: 'en' },
    { videoId: 'ccccccccccc', word: 'chapéu', lang: 'pt' }
  ]);
  assert.deepEqual(
    parseBannedExport(['aaaaaaaaaaa', { videoId: 'bbbbbbbbbbb', targetLang: 'it' }, 'x']).map((entry) => [entry.videoId, entry.lang]),
    [['aaaaaaaaaaa', undefined], ['bbbbbbbbbbb', 'it']]
  );
  assert.throws(() => parseBannedExport(42));
});
