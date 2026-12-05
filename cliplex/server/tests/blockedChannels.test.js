import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isChannelBlocked,
  normalizeChannelTitle,
  parseBlockedChannels,
  withoutBlockedChannelClips
} from '../services/blockedChannels.js';

const blocked = {
  ids: new Set(['UCabcdefghijklmnopqrstuv']),
  titles: new Set(['@caça_fantasmas_brasil', '@canal_vetado']),
  isEmpty: false
};

test('separa IDs de canal y handles', () => {
  const { ids, handles } = parseBlockedChannels(['@Caça_Fantasmas_Brasil', 'UCabcdefghijklmnopqrstuv', '', 42, 'otro']);
  assert.deepEqual([...ids], ['UCabcdefghijklmnopqrstuv']);
  assert.deepEqual([...handles], ['@caça_fantasmas_brasil', '@otro']);
});

test('normaliza títulos como el creator de los clips', () => {
  assert.equal(normalizeChannelTitle('Canal Vetado'), '@canal_vetado');
  assert.equal(normalizeChannelTitle(''), '');
});

test('reconoce el canal por ID, por título o por creator de un clip guardado', () => {
  assert.equal(isChannelBlocked({ channelId: 'UCabcdefghijklmnopqrstuv', channelTitle: 'Otro' }, blocked), true);
  assert.equal(isChannelBlocked({ channelTitle: 'Canal Vetado' }, blocked), true);
  assert.equal(isChannelBlocked({ creator: '@canal_vetado' }, blocked), true);
  assert.equal(isChannelBlocked({ channelId: 'UCzzzzzzzzzzzzzzzzzzzzzz', channelTitle: 'Porta dos Fundos' }, blocked), false);
  assert.equal(isChannelBlocked({ channelTitle: 'Canal Vetado' }, { ids: new Set(), titles: new Set(), isEmpty: true }), false);
});

test('quita los clips de canales vetados', () => {
  const clips = [{ videoId: 'a', creator: '@canal_vetado' }, { videoId: 'b', creator: '@porta_dos_fundos' }];
  assert.deepEqual(withoutBlockedChannelClips(clips, blocked).map((clip) => clip.videoId), ['b']);
});
