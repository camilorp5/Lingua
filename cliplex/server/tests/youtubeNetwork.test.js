import test from 'node:test';
import assert from 'node:assert/strict';
import { buildYtDlpSubtitleArgs, getProxyUrl } from '../services/youtubeNetwork.js';

const base = { videoId: 'abc123def45', subtitleLanguages: 'pt-BR,pt', outputTemplate: '/tmp/x/%(id)s.%(ext)s' };

test('PROXY_URL es la variable principal; YOUTUBE_PROXY_URL sigue valiendo', () => {
  assert.equal(getProxyUrl({ PROXY_URL: ' http://u:p@proxy:8000 ', YOUTUBE_PROXY_URL: 'http://old:1' }), 'http://u:p@proxy:8000');
  assert.equal(getProxyUrl({ YOUTUBE_PROXY_URL: 'http://old:1' }), 'http://old:1');
  assert.equal(getProxyUrl({}), '');
});

test('yt-dlp usa el proxy con --proxy y solo baja subtítulos', () => {
  const args = buildYtDlpSubtitleArgs({ ...base, proxy: 'http://u:p@proxy:8000', cookies: '/tmp/c.txt' });
  assert.equal(args[args.indexOf('--proxy') + 1], 'http://u:p@proxy:8000');
  assert.equal(args[args.indexOf('--cookies') + 1], '/tmp/c.txt');
  assert.ok(args.includes('--skip-download'));
  assert.ok(args.includes('--write-subs') && args.includes('--write-auto-subs'));
  // Nada que descargue video o audio.
  for (const flag of ['-f', '--format', '-x', '--extract-audio', '--write-thumbnail', '--keep-video']) {
    assert.ok(!args.includes(flag), flag);
  }
  assert.equal(args.at(-1), 'https://www.youtube.com/watch?v=abc123def45');
});

test('sin proxy, yt-dlp va directo', () => {
  const args = buildYtDlpSubtitleArgs(base);
  assert.ok(!args.includes('--proxy'));
  assert.ok(args.includes('--skip-download'));
});
