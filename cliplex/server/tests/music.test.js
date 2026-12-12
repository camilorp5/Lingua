// Lingua Music: servicio de canciones (server/services/musicService.js) y utilidades de la
// letra sincronizada (src/utils/music.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FEATURED_SONGS,
  MUSIC_LANGUAGES,
  createMusicService,
  getVideoKind,
  preferMusicVideos,
  isPlayableVideo,
  normalizeMusicQuery,
  parseSongTitle,
  toLyricLines,
  toSong
} from '../services/musicService.js';
import { MUSIC_ARTISTS, MUSIC_GENRES, findCatalogArtist, genresFromTopics, isSameArtist } from '../services/musicCatalog.js';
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

test('videoclip o solo portada, con lo que trae la búsqueda', () => {
  assert.equal(getVideoKind({ title: 'Michel Teló - Ai Se Eu Te Pego - Video Oficial', channelTitle: 'Michel Teló' }), 'clip');
  assert.equal(getVideoKind({ title: 'Tribalistas - Já Sei Namorar (Clipe Oficial)', channelTitle: 'Tribalistas' }), 'clip');
  assert.equal(getVideoKind({ title: 'Stromae - Papaoutai (Clip officiel)', channelTitle: 'Stromae' }), 'clip');
  assert.equal(getVideoKind({ title: 'IU - Blueming M/V', channelTitle: '이지금 [IU Official]' }), 'clip');
  assert.equal(getVideoKind({ title: 'Ai Se Eu Te Pego', channelTitle: 'Michel Teló - Topic' }), 'static');
  assert.equal(getVideoKind({ title: 'Meu Cenário', channelTitle: 'Flávio José', description: 'Provided to YouTube by Sony Music' }), 'static');
  assert.equal(getVideoKind({ title: 'Adele - Someone Like You (Official Audio)', channelTitle: 'Adele' }), 'static');
  assert.equal(getVideoKind({ title: 'Despacito (Letra/Lyrics)', channelTitle: 'Letras' }), 'static');
  assert.equal(getVideoKind({ title: 'Meu Cenário (Ao Vivo)', channelTitle: 'Flávio José' }), 'unknown');
  assert.equal(getVideoKind({ title: 'Adele - Someone Like You // Sub Español + Lyrics // Video Oficial', channelTitle: 'Fan' }), 'unknown');
});

test('si hay videoclip de la misma canción, va primero y se quita la versión de solo portada', () => {
  const song = (videoId, title, artist, kind) => ({ videoId, title, artist, channelTitle: artist, ...(kind ? { kind } : {}) });
  const ranked = preferMusicVideos([
    song('topic000001', 'Ai Se Eu Te Pego', 'Michel Teló', 'static'),
    song('other000001', 'Fugidinha', 'Michel Teló', 'static'),
    song('live0000001', 'Ai Se Eu Te Pego (Ao Vivo)', 'Michel Teló'),
    song('clip0000001', 'Ai Se Eu Te Pego - Video Oficial', 'Michel Teló', 'clip'),
    song('cover000001', 'Ai Se Eu Te Pego', 'Outra Banda', 'static')
  ]);
  // El videoclip ocupa el sitio de la primera versión; el en vivo se queda; la portada sale.
  // Fugidinha (sin videoclip) y la versión de otro artista no se tocan.
  assert.deepEqual(ranked.map((item) => item.videoId), ['clip0000001', 'live0000001', 'other000001', 'cover000001']);
  // Sin videoclip de ninguna versión: nada se descarta.
  const onlyStatic = [song('a0000000001', 'Asa Branca', 'Luiz Gonzaga', 'static'), song('b0000000001', 'Asa Branca (Ao Vivo)', 'Luiz Gonzaga')];
  assert.deepEqual(preferMusicVideos(onlyStatic).map((item) => item.videoId), ['a0000000001', 'b0000000001']);
  // Guardadas antes (sin `kind`): se deduce del canal «- Topic».
  const old = [song('t0000000001', 'Envolver', 'Anitta - Topic'), song('c0000000001', 'Envolver - Official Music Video', 'Anitta')];
  old[0].artist = 'Anitta';
  assert.deepEqual(preferMusicVideos(old).map((item) => item.videoId), ['c0000000001']);
});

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

test('cada idioma tiene sus recomendadas: tendencias de un país, 2 más escuchadas y un artista', () => {
  for (const lang of ['en', 'es', 'pt', 'it', 'de', 'fr', 'ko']) {
    const config = FEATURED_SONGS[lang];
    assert.ok(MUSIC_LANGUAGES.includes(lang), lang);
    assert.match(config.trendRegion, /^[A-Z]{2}$/, lang);
    assert.equal(config.popular.length, 2, lang);
    assert.ok(config.artist.query, lang);
    assert.match(config.artist.country, /^[A-Z]{2}$/, lang);
  }
});

test('recomendadas: 5 canciones (2 tendencias, 2 más escuchadas, 1 artista) sin repetir', async () => {
  process.env.YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY || 'test-key';
  const config = FEATURED_SONGS.pt;
  const byQuery = {
    [config.popular[0]]: 'popular0000',
    [config.popular[1]]: 'popular1111',
    [config.artist.query]: 'artist00000'
  };
  const trend = (id, language, extra) => ({ ...playable(id, extra), snippet: { title: `Artista - ${id}`, channelTitle: 'Artista', defaultAudioLanguage: language } });
  let charts = 0;
  const fetchJson = async (endpoint, params) => {
    if (endpoint.endsWith('/search')) {
      const id = byQuery[params.q];
      return { items: [{ id: { videoId: id }, snippet: { title: `Artista - ${id}`, channelTitle: 'Artista' } }] };
    }
    if (params.chart === 'mostPopular') {
      charts += 1;
      assert.equal(params.regionCode, 'BR');
      assert.equal(params.videoCategoryId, '10');
      return { items: [
        trend('englishsong', 'en'), // otro idioma: fuera
        trend('noembed0000', 'pt', { status: { embeddable: false, privacyStatus: 'public' } }),
        trend('popular0000', 'pt'), // ya es una de las más escuchadas: entra la siguiente
        trend('unknownlang', undefined),
        trend('trendpt0000', 'pt-BR'),
        trend('trendpt1111', 'pt')
      ] };
    }
    return { items: params.id.split(',').map((id) => playable(id)) };
  };
  const service = createMusicService({
    searchStore: memoryStore(), lyricsStore: memoryStore(), unplayableStore: memoryStore(), fetchJson
  });
  const songs = await service.getFeaturedSongs('pt');
  assert.deepEqual(songs.map((song) => [song.videoId, song.reason]), [
    ['trendpt0000', 'trending'],
    ['trendpt1111', 'trending'],
    ['popular0000', 'popular'],
    ['popular1111', 'popular'],
    ['artist00000', 'artist']
  ]);
  assert.equal(songs[4].country, config.artist.country);
  // Segunda visita del día: no se vuelve a pedir nada.
  await service.getFeaturedSongs('pt');
  assert.equal(charts, 1);
  assert.deepEqual(await service.getFeaturedSongs('xx'), []);
});

test('catálogo: artistas de cada idioma con país y géneros válidos', () => {
  for (const lang of MUSIC_LANGUAGES) {
    const artists = MUSIC_ARTISTS[lang];
    assert.ok(artists.length >= 10, lang);
    assert.equal(new Set(artists.map((item) => item.name)).size, artists.length, `${lang}: repetidos`);
    for (const item of artists) {
      assert.match(item.country, /^[A-Z]{2}$/, item.name);
      assert.ok(item.genres.length && item.genres.every((genre) => MUSIC_GENRES.includes(genre)), item.name);
    }
  }
  assert.ok(isSameArtist('Gusttavo Lima & Neymar', 'Gusttavo Lima'));
  assert.ok(isSameArtist('MARILIA MENDONÇA', 'Marília Mendonça'));
  assert.equal(isSameArtist('Limão com Mel', 'Gusttavo Lima'), false);
  assert.equal(findCatalogArtist('pt', 'Anitta, Ludmilla')?.name, 'Anitta');
  assert.deepEqual(genresFromTopics(['https://en.wikipedia.org/wiki/Pop_music', 'https://en.wikipedia.org/wiki/Music', 'https://en.wikipedia.org/wiki/Hip_hop_music']), ['pop', 'urban']);
});

test('«Para ti»: más del artista escuchado y del mismo género, sin repetir lo escuchado', async () => {
  process.env.YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY || 'test-key';
  const regional = MUSIC_ARTISTS.pt.filter((item) => item.genres.includes('regional')).map((item) => item.name);
  let searches = 0;
  let id = 0;
  const songsByArtist = new Map();
  const fetchJson = async (endpoint, params) => {
    if (endpoint.endsWith('/search')) {
      searches += 1;
      // Cada artista tiene 3 canciones; la escuchada sale también en su búsqueda.
      const name = params.q;
      if (!songsByArtist.has(name)) {
        const ids = Array.from({ length: 3 }, () => `song${String(id++).padStart(7, '0')}`);
        if (name === 'Marília Mendonça') ids.unshift('heard000001');
        songsByArtist.set(name, ids);
      }
      return { items: songsByArtist.get(name).map((videoId) => ({ id: { videoId }, snippet: { title: `${name} - Canção ${videoId}`, channelTitle: name } })) };
    }
    if (params.part === 'snippet,topicDetails') {
      return { items: [{ id: 'heard000001', snippet: { title: 'Marília Mendonça - Infiel', channelTitle: 'Marília Mendonça' }, topicDetails: { topicCategories: ['https://en.wikipedia.org/wiki/Music_of_Latin_America'] } }] };
    }
    return { items: params.id.split(',').map((videoId) => playable(videoId)) };
  };
  const service = createMusicService({ searchStore: memoryStore(), lyricsStore: memoryStore(), unplayableStore: memoryStore(), fetchJson });
  const sections = await service.getSongsForYou('pt', ['heard000001']);
  assert.deepEqual(sections.map((section) => section.type), ['artist', 'genre']);
  assert.equal(sections[0].artist, 'Marília Mendonça');
  assert.equal(sections[0].basedOn.title, 'Infiel');
  assert.equal(sections[0].songs.length, 3);
  // Género del catálogo (sertanejo → regional): otros artistas de ese género, no ella.
  assert.equal(sections[1].genre, 'regional');
  const genreArtists = new Set(sections[1].songs.map((song) => song.artist));
  assert.ok([...genreArtists].every((name) => regional.includes(name) && name !== 'Marília Mendonça'), [...genreArtists].join());
  assert.ok(genreArtists.size >= 2);
  const all = sections.flatMap((section) => section.songs.map((song) => song.videoId));
  assert.equal(new Set(all).size, all.length);
  assert.ok(!all.includes('heard000001'));
  // Mismo día y mismas canciones: de la caché.
  assert.ok(service.hasCachedSongsForYou('pt', ['heard000001']));
  const before = searches;
  await service.getSongsForYou('pt', ['heard000001']);
  assert.equal(searches, before);
  assert.deepEqual(await service.getSongsForYou('pt', ['no válido']), []);
});

test('artistas: catálogo del idioma con la imagen de su canción si ya se buscó', async () => {
  const searchStore = memoryStore();
  searchStore.data.set('v2:pt:anitta', [{ videoId: 'aaaaaaaaaaa', title: 'Envolver', artist: 'Anitta', thumbnail: 'anitta.jpg' }]);
  const service = createMusicService({ searchStore, lyricsStore: memoryStore(), unplayableStore: memoryStore(), fetchJson: async () => { throw new Error('sin cuota'); } });
  const artists = await service.getArtists('pt');
  assert.equal(artists.length, MUSIC_ARTISTS.pt.length);
  assert.equal(artists.find((item) => item.name === 'Anitta').thumbnail, 'anitta.jpg');
  assert.equal(artists.find((item) => item.name === 'Djavan').thumbnail, null);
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
