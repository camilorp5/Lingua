import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHandle, parseIsoDuration, shuffle } from '../services/channelLibrary.js';
import { getConfiguredChannels, selectCandidates } from '../scripts/cacheChannels.js';

test('normaliza handles de canal', () => {
  assert.equal(normalizeHandle('@PortaDosFundos'), '@portadosfundos');
  assert.equal(normalizeHandle('portadosfundos'), '@portadosfundos');
  assert.equal(normalizeHandle('https://www.youtube.com/@portadosfundos/videos'), '@portadosfundos');
  assert.equal(normalizeHandle('  '), '');
});

test('convierte duraciones ISO 8601 a segundos', () => {
  assert.equal(parseIsoDuration('PT10M'), 600);
  assert.equal(parseIsoDuration('PT1H2M3S'), 3723);
  assert.equal(parseIsoDuration('PT45S'), 45);
  assert.equal(parseIsoDuration('P1DT1S'), 86401);
  assert.equal(parseIsoDuration('raro'), 0);
});

test('shuffle conserva los elementos', () => {
  const items = [1, 2, 3, 4, 5];
  assert.deepEqual(shuffle(items).sort(), items);
  assert.deepEqual(items, [1, 2, 3, 4, 5]);
});

test('lee la configuración por idioma (pt-BR → pt, sin duplicados)', () => {
  assert.deepEqual(
    getConfiguredChannels({ pt: ['@portadosfundos', 'PortaDosFundos'], 'pt-BR': ['@outro'], en: [] }),
    { pt: ['@portadosfundos', '@outro'], en: [] }
  );
  assert.throws(() => getConfiguredChannels({ 'pt-PT': ['@x'] }));
});

test('elige solo videos de más de 10 min, en el idioma, no prohibidos ni ya guardados', () => {
  const videos = [
    { videoId: 'largo______', durationSec: 900, languages: ['pt-BR'] },
    { videoId: 'justo10min_', durationSec: 600, languages: ['pt'] },
    { videoId: 'corto______', durationSec: 300, languages: ['pt'] },
    { videoId: 'portugal___', durationSec: 900, languages: ['pt-PT'] },
    { videoId: 'mixto______', durationSec: 900, languages: ['pt-PT', 'pt-BR'] },
    { videoId: 'prohibido__', durationSec: 900, languages: [] },
    { videoId: 'guardado___', durationSec: 900, languages: [] },
    { videoId: 'sinidioma__', durationSec: 1200, languages: [] }
  ];
  const selected = selectCandidates(videos, {
    lang: 'pt',
    bannedIds: new Set(['prohibido__']),
    excludeIds: new Set(['guardado___'])
  }).map((video) => video.videoId);
  assert.deepEqual(selected, ['largo______', 'mixto______', 'sinidioma__']);
});
