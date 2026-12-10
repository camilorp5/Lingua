import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../security/rateLimit.js';
import { getEndpointCost, getQuotaDay, reserveYouTubeQuota, resetYouTubeQuotaUsage } from '../security/youtubeQuota.js';
import { isAcceptableWord } from '../security/validation.js';

test('rate limiter: respeta el máximo por clave y se reinicia con la ventana', () => {
  let time = 0;
  const limiter = createRateLimiter({ name: 't', windowMs: 1000, max: 3, now: () => time });
  assert.equal(limiter.consume('a').allowed, true);
  assert.equal(limiter.consume('a', 2).allowed, true);
  const blocked = limiter.consume('a');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterMs, 1000);
  assert.equal(limiter.consume('b').allowed, true, 'otra IP tiene su propio saldo');
  time = 1000;
  assert.equal(limiter.consume('a').allowed, true, 'nueva ventana');
});

test('rate limiter: si no hay saldo suficiente no gasta nada', () => {
  const limiter = createRateLimiter({ name: 't', windowMs: 1000, max: 5, now: () => 0 });
  limiter.consume('a', 3);
  const result = limiter.consume('a', 4);
  assert.equal(result.allowed, false);
  assert.equal(result.remaining, 2);
  assert.equal(limiter.consume('a', 2).allowed, true);
});

test('cuota diaria de YouTube: search cuesta 100, el resto 1, y se corta al superar el presupuesto', () => {
  assert.equal(getEndpointCost('https://www.googleapis.com/youtube/v3/search'), 100);
  assert.equal(getEndpointCost('https://www.googleapis.com/youtube/v3/videos'), 1);
  process.env.YOUTUBE_DAILY_QUOTA_BUDGET = '250';
  resetYouTubeQuotaUsage();
  const day = new Date('2026-12-10T12:00:00Z');
  try {
    reserveYouTubeQuota('https://www.googleapis.com/youtube/v3/search', day);
    reserveYouTubeQuota('https://www.googleapis.com/youtube/v3/search', day);
    assert.throws(() => reserveYouTubeQuota('https://www.googleapis.com/youtube/v3/search', day), { status: 429 });
    // Las llamadas baratas aún caben.
    reserveYouTubeQuota('https://www.googleapis.com/youtube/v3/videos', day);
    // Al día siguiente (hora del Pacífico) vuelve a haber saldo.
    reserveYouTubeQuota('https://www.googleapis.com/youtube/v3/search', new Date('2026-12-11T12:00:00Z'));
  } finally {
    delete process.env.YOUTUBE_DAILY_QUOTA_BUDGET;
    resetYouTubeQuotaUsage();
  }
});

test('el día de la cuota se cuenta en hora del Pacífico', () => {
  // 05:00 UTC del 11 = 21:00 del 10 en California.
  assert.equal(getQuotaDay(new Date('2026-12-11T05:00:00Z')), '2026-12-10');
});

test('validación de palabras', () => {
  for (const word of ['saudade', 'boné', "c'est", 'well-being', 'Aujourd’hui', '사랑', 'Fernweh', 'dar uma volta', 'São Paulo']) {
    assert.equal(isAcceptableWord(word), true, word);
  }
  for (const word of ['', '   ', '<script>', 'a'.repeat(61), '123', '-hola', 'hola;DROP', 'x\u0000y', 42, null]) {
    assert.equal(isAcceptableWord(word), false, String(word));
  }
});
