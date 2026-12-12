// Lingua Music: servicio de canciones (server/services/musicService.js) y utilidades de la
// letra sincronizada (src/utils/music.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FEATURED_QUERIES,
  createMusicService,
  normalizeMusicQuery,
  parseSongTitle,
  toLyricLines,
  toSong
} from '../services/musicService.js';
import {
  chunkLines,
  createVaultMatcher,
  findActiveLyricIndex,
  findVaultWordsInLyrics
} from '../../src/utils/music.js';

function memoryStore() {
  const data = new Map();
  return { data, read: async (key) => data.get(key) ?? null, write: async (key, value) => { data.set(key, value); } };
}

test('título de la canción: artista y nombre sin el ruido de YouTube', () => {
  assert.deepEqual(parseSongTitle('Tribalistas - Já Sei Namorar (Clipe Oficial)', 'Tribalistas'), { artist: 'Tribalistas', title: 'Já Sei Namorar' });
  assert.deepEqual(parseSongTitle('Anitta &amp; Friends – Envolver [Official Music Video]', 'AnittaVEVO'), { artist: 'Anitta & Friends', title: 'Envolver' });
  assert.deepEqual(parseSongTitle('Garota de Ipanema | Ao Vivo', 'Tom Jobim - Topic'), { artist: 'Tom Jobim', title: 'Garota de Ipanema' });
  assert.equal(normalizeMusicQuery('  Já   SEI  namorar '), 'ja sei namorar');
  assert.equal(toSong({ id: { videoId: 'bad' }, snippet: {} }), null);
  const song = toSong({ id: { videoId: 'abcdefghijk' }, snippet: { title: 'A - B', channelTitle: 'A', thumbnails: { medium: { url: 'x.jpg' } } } });
  assert.deepEqual(song, { videoId: 'abcdefghijk', title: 'B', artist: 'A', channelTitle: 'A', thumbnail: 'x.jpg' });
});

test('letra: segmentos → líneas limpias, sin repetidas ni anotaciones', () => {
  const lines = toLyricLines([
    { text: '[Música]', offset: 0, duration: 4000 },
    { text: 'Já sei namorar', offset: 5000, duration: 2000 },
    { text: 'Já sei namorar', offset: 7200, duration: 2000 },
    { text: '♪ Já sei beijar de língua ♪', offset: 9500, duration: 30000 }
  ]);
  assert.deepEqual(lines, [
    { text: 'Já sei namorar', startSec: 5, endSec: 9.2 },
    { text: 'Já sei beijar de língua', startSec: 9.5, endSec: 21.5 }
  ]);
});

test('letra: las líneas solapadas acaban cuando empieza la siguiente', () => {
  const lines = toLyricLines([
    { text: 'já sei namorar já sei beijar de língua', offset: 30440, duration: 8320 },
    { text: 'agora só me resta sonhar', offset: 34080, duration: 9760 }
  ]);
  assert.equal(lines[0].endSec, 34.08);
  assert.equal(lines[1].endSec, 43.84);
});

test('servicio: guarda búsquedas y letras; lo guardado no vuelve a gastar cuota', async () => {
  process.env.YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY || 'test-key';
  let searches = 0;
  let transcripts = 0;
  const searchStore = memoryStore();
  const lyricsStore = memoryStore();
  const service = createMusicService({
    searchStore,
    lyricsStore,
    fetchJson: async (endpoint, params) => {
      searches += 1;
      assert.equal(params.videoCategoryId, '10');
      assert.equal(params.regionCode, 'BR');
      return { items: [
        { id: { videoId: 'aaaaaaaaaaa' }, snippet: { title: 'Tribalistas - Já Sei Namorar', channelTitle: 'Tribalistas' } },
        { id: { videoId: 'aaaaaaaaaaa' }, snippet: { title: 'duplicado', channelTitle: 'x' } }
      ] };
    },
    fetchTranscript: async (videoId) => {
      transcripts += 1;
      if (videoId === 'nolyricsxxx') throw new Error('sin subtítulos');
      return { transcript: [{ text: 'Já sei namorar', offset: 1000, duration: 2000 }], language: 'pt-BR' };
    }
  });
  const query = `Tribalistas ${Date.now()}`;
  assert.equal(await service.getCachedSearch(query, 'pt'), null);
  const songs = await service.searchSongs(query, 'pt');
  assert.equal(songs.length, 1);
  assert.deepEqual(await service.searchSongs(query.toUpperCase(), 'pt'), songs);
  assert.equal(searches, 1);

  const lyrics = await service.getSongLyrics('aaaaaaaaaaa', 'pt');
  assert.deepEqual(lyrics, { lines: [{ text: 'Já sei namorar', startSec: 1, endSec: 3 }], language: 'pt-BR' });
  await service.getSongLyrics('aaaaaaaaaaa', 'pt');
  assert.deepEqual(await service.getSongLyrics('nolyricsxxx', 'pt'), { lines: [], language: 'pt' });
  await service.getSongLyrics('nolyricsxxx', 'pt');
  assert.equal(transcripts, 2, 'cada letra (también «sin letra») se descarga una sola vez');
  assert.ok(lyricsStore.data.has('pt:aaaaaaaaaaa'));
});

test('servicio: si YouTube limita (429) la letra no se guarda para reintentar', async () => {
  const lyricsStore = memoryStore();
  const service = createMusicService({
    searchStore: memoryStore(),
    lyricsStore,
    fetchTranscript: async () => { throw Object.assign(new Error('429'), { status: 429 }); }
  });
  await assert.rejects(service.getSongLyrics(`r${Date.now()}`.slice(0, 11).padEnd(11, 'x'), 'pt'), { status: 429 });
  assert.equal(lyricsStore.data.size, 0);
});

test('hay canción recomendada para cada idioma de la app', () => {
  for (const lang of ['en', 'es', 'pt', 'it', 'de', 'fr', 'ko']) assert.ok(FEATURED_QUERIES[lang], lang);
});

test('línea activa según el tiempo de la canción', () => {
  const lines = [
    { text: 'uno', startSec: 5, endSec: 8 },
    { text: 'dos', startSec: 8, endSec: 11 },
    { text: 'tres', startSec: 30, endSec: 33 }
  ];
  assert.equal(findActiveLyricIndex(lines, 2), -1);
  assert.equal(findActiveLyricIndex(lines, 5), 0);
  assert.equal(findActiveLyricIndex(lines, 9.5), 1);
  assert.equal(findActiveLyricIndex(lines, 13), 1, 'poco después de acabar sigue marcada');
  assert.equal(findActiveLyricIndex(lines, 20), -1, 'en el instrumental no hay línea');
  assert.equal(findActiveLyricIndex(lines, 31), 2);
  assert.equal(findActiveLyricIndex([], 3), -1);
});

test('palabras de la bóveda en la letra (sin tildes ni mayúsculas, plurales incluidos)', () => {
  const matcher = createVaultMatcher([{ word: 'namorar' }, { word: 'Língua' }, { word: 'beijo' }, { word: 'de repente' }]);
  assert.equal(matcher('Namorar,'), 'namorar');
  assert.equal(matcher('lingua'), 'Língua');
  assert.equal(matcher('beijos!'), 'beijo');
  assert.equal(matcher('beijar'), null);
  assert.equal(matcher('repente'), null, 'las expresiones de varias palabras no se marcan sueltas');
  const lines = [{ text: 'Já sei namorar' }, { text: 'Já sei beijar de língua' }, { text: 'Namorar é bom' }];
  assert.deepEqual(findVaultWordsInLyrics(lines, matcher), ['namorar', 'Língua']);
  assert.deepEqual(chunkLines([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});
