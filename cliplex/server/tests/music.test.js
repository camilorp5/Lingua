// Lingua Music: servicio de canciones (server/services/musicService.js) y utilidades de la
// letra sincronizada (src/utils/music.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FEATURED_QUERIES,
  createMusicService,
  isPlayableVideo,
  normalizeMusicQuery,
  parseSongTitle,
  toLyricLines,
  toSong
} from '../services/musicService.js';
import { LyricsSourceUnavailable, parseIsoDuration, parseLrc, pickLrclibLyrics } from '../services/lyricsSources.js';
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

const playable = (id, extra = {}) => ({
  id,
  snippet: { title: 'Flávio José - Meu Cenário', channelTitle: 'Flávio José' },
  status: { embeddable: true, privacyStatus: 'public', uploadStatus: 'processed' },
  contentDetails: { duration: 'PT3M30S' },
  ...extra
});

function fakeYouTube(videos, { onSearch } = {}) {
  return async (endpoint, params) => {
    if (endpoint.endsWith('/search')) {
      onSearch?.(params);
      return { items: videos.map((video) => ({ id: { videoId: video.id }, snippet: video.snippet })) };
    }
    const ids = params.id.split(',');
    return { items: videos.filter((video) => ids.includes(video.id) && video.status) };
  };
}

test('solo se ofrecen canciones que se pueden reproducir dentro de la app', () => {
  assert.equal(isPlayableVideo(playable('a'), 'BR'), true);
  assert.equal(isPlayableVideo(playable('a', { status: { embeddable: false, privacyStatus: 'public' } }), 'BR'), false);
  assert.equal(isPlayableVideo(playable('a', { status: { embeddable: true, privacyStatus: 'unlisted' } }), 'BR'), false);
  assert.equal(isPlayableVideo(playable('a', { contentDetails: { contentRating: { ytRating: 'ytAgeRestricted' } } }), 'BR'), false);
  assert.equal(isPlayableVideo(playable('a', { contentDetails: { regionRestriction: { blocked: ['BR'] } } }), 'BR'), false);
  assert.equal(isPlayableVideo(playable('a', { contentDetails: { regionRestriction: { allowed: ['US'] } } }), 'BR'), false);
  assert.equal(isPlayableVideo(undefined, 'BR'), false);
});

test('servicio: filtra las no reproducibles, guarda búsquedas y letras sin volver a gastar cuota', async () => {
  process.env.YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY || 'test-key';
  let searches = 0;
  let transcripts = 0;
  const lyricsStore = memoryStore();
  const unplayableStore = memoryStore();
  const service = createMusicService({
    searchStore: memoryStore(),
    lyricsStore,
    unplayableStore,
    fetchJson: fakeYouTube([
      playable('aaaaaaaaaaa'),
      playable('bbbbbbbbbbb', { status: { embeddable: false, privacyStatus: 'public' } }),
      playable('ccccccccccc'),
      { id: 'ddddddddddd', snippet: { title: 'sin detalles' } }
    ], {
      onSearch: (params) => {
        searches += 1;
        assert.equal(params.videoCategoryId, '10');
        assert.equal(params.videoEmbeddable, 'true');
        assert.equal(params.regionCode, 'BR');
      }
    }),
    fetchTranscript: async () => {
      transcripts += 1;
      return { transcript: [{ text: 'Já sei namorar', offset: 1000, duration: 2000 }], language: 'pt-BR' };
    },
    lyricSources: []
  });
  const query = `Meu cenário ${Date.now()}`;
  assert.equal(await service.getCachedSearch(query, 'pt'), null);
  const songs = await service.searchSongs(query, 'pt');
  assert.deepEqual(songs.map((song) => song.videoId), ['aaaaaaaaaaa', 'ccccccccccc']);
  assert.equal(songs[0].durationSec, 210);
  assert.deepEqual(await service.searchSongs(query.toUpperCase(), 'pt'), songs);
  assert.equal(searches, 1);

  // Una que falla en el reproductor deja de salir, también en lo guardado.
  await service.markUnplayable('ccccccccccc');
  assert.deepEqual((await service.searchSongs(query, 'pt')).map((song) => song.videoId), ['aaaaaaaaaaa']);
  assert.deepEqual(unplayableStore.data.get('ids'), ['ccccccccccc']);

  const lyrics = await service.getSongLyrics('aaaaaaaaaaa', 'pt');
  assert.deepEqual(lyrics, { lines: [{ text: 'Já sei namorar', startSec: 1, endSec: 3 }], synced: true, source: 'youtube', language: 'pt-BR' });
  await service.getSongLyrics('aaaaaaaaaaa', 'pt');
  assert.equal(transcripts, 1);
  assert.ok(lyricsStore.data.has('v2:pt:aaaaaaaaaaa'));
});

test('letra: YouTube primero, luego LRCLIB (sincronizada antes que sin tiempos) y luego lyrics.ovh', async () => {
  const calls = [];
  const make = (sources, transcript) => createMusicService({
    searchStore: memoryStore(),
    lyricsStore: memoryStore(),
    unplayableStore: memoryStore(),
    fetchJson: fakeYouTube([playable('eeeeeeeeeee')]),
    fetchTranscript: async () => {
      calls.push('youtube');
      if (!transcript) throw new Error('sin subtítulos');
      return { transcript, language: 'pt' };
    },
    lyricSources: sources
  });
  const lrclibSynced = { name: 'lrclib', fetch: async (info) => {
    calls.push(`lrclib:${info.artist}|${info.title}|${info.durationSec}`);
    return { lines: [{ text: 'Onde o céu azul', startSec: 10, endSec: 14 }], synced: true };
  } };
  const plainSource = (name) => ({ name, fetch: async () => { calls.push(name); return { lines: [{ text: 'letra' }], synced: false }; } });
  const emptySource = (name) => ({ name, fetch: async () => { calls.push(name); return null; } });

  const fromLrclib = await make([lrclibSynced, plainSource('lyrics.ovh')]).getSongLyrics('eeeeeeeeeee', 'pt');
  assert.deepEqual(calls, ['youtube', 'lrclib:Flávio José|Meu Cenário|210']);
  assert.equal(fromLrclib.source, 'lrclib');
  assert.equal(fromLrclib.synced, true);

  calls.length = 0;
  const fromOvh = await make([emptySource('lrclib'), plainSource('lyrics.ovh')]).getSongLyrics('eeeeeeeeeee', 'pt');
  assert.deepEqual(calls, ['youtube', 'lrclib', 'lyrics.ovh']);
  assert.deepEqual(fromOvh, { lines: [{ text: 'letra' }], synced: false, source: 'lyrics.ovh', language: 'pt' });

  // Sin tiempos en una fuente: se sigue buscando una sincronizada en las demás.
  calls.length = 0;
  const syncedLater = await make([plainSource('lrclib'), { ...lrclibSynced, name: 'otra' }]).getSongLyrics('eeeeeeeeeee', 'pt');
  assert.equal(syncedLater.source, 'otra');

  calls.length = 0;
  const fromYouTube = await make([lrclibSynced], [{ text: 'hola', offset: 0, duration: 1000 }]).getSongLyrics('eeeeeeeeeee', 'pt');
  assert.deepEqual(calls, ['youtube'], 'con subtítulos de YouTube no se consulta nada más');
  assert.equal(fromYouTube.source, 'youtube');

  // Sin letra en ninguna fuente: se guarda «sin letra».
  const none = await make([emptySource('lrclib')]).getSongLyrics('eeeeeeeeeee', 'pt');
  assert.deepEqual(none, { lines: [], synced: false, source: null, language: 'pt' });
});

test('si una fuente falla por la red, «sin letra» no se guarda (se reintenta luego)', async () => {
  const lyricsStore = memoryStore();
  const service = createMusicService({
    searchStore: memoryStore(),
    lyricsStore,
    unplayableStore: memoryStore(),
    fetchJson: fakeYouTube([playable('fffffffffff')]),
    fetchTranscript: async () => { throw Object.assign(new Error('429'), { status: 429 }); },
    lyricSources: [{ name: 'lrclib', fetch: async () => { throw new LyricsSourceUnavailable('timeout'); } }]
  });
  await assert.rejects(service.getSongLyrics('fffffffffff', 'pt'), { status: 429 });
  assert.equal(lyricsStore.data.size, 0);
});

test('LRC: tiempos, varias marcas por línea, offset y pausas', () => {
  const lines = parseLrc(`[ar:Flávio José]
[ti:Meu Cenário]
[00:12.50] Onde o céu azul é mais azul
[00:16.00][01:20.00] Meu cenário
[00:19.00]
[00:21.20] De um lugar`);
  assert.deepEqual(lines, [
    { text: 'Onde o céu azul é mais azul', startSec: 12.5, endSec: 16 },
    { text: 'Meu cenário', startSec: 16, endSec: 19 },
    { text: 'De um lugar', startSec: 21.2, endSec: 80 },
    { text: 'Meu cenário', startSec: 80, endSec: 86 }
  ]);
  assert.equal(parseLrc('[offset:+500]\n[00:10.00] uno')[0].startSec, 9.5);
  assert.equal(parseIsoDuration('PT3M30S'), 210);
  assert.equal(parseIsoDuration('PT1H2S'), 3602);
  assert.equal(parseIsoDuration('nada'), null);
});

test('LRCLIB: título parecido y duración cercana; si no cuadra la duración, sin sincronizar', () => {
  const results = [
    { trackName: 'Outra Música', duration: 210, syncedLyrics: '[00:01.00] no' },
    { trackName: 'Meu Cenário (Ao Vivo)', duration: 260, syncedLyrics: '[00:01.00] ao vivo', plainLyrics: 'ao vivo' },
    { trackName: 'Meu Cenário', duration: 212, syncedLyrics: '[00:05.00] estúdio' },
    { trackName: 'Meu Cenário', duration: 211, instrumental: true }
  ];
  assert.deepEqual(pickLrclibLyrics(results, { title: 'Meu Cenário', durationSec: 210 }), {
    lines: [{ text: 'estúdio', startSec: 5, endSec: 11 }], synced: true
  });
  // Video de 5 minutos: ninguna pista dura parecido → letra sin tiempos.
  assert.deepEqual(pickLrclibLyrics(results, { title: 'Meu Cenário', durationSec: 300 }), {
    lines: [{ text: 'ao vivo' }], synced: false
  });
  assert.equal(pickLrclibLyrics(results, { title: 'Asa Branca', durationSec: 210 }), null);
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
