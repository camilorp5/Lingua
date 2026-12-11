import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatOrigin,
  getOrigin,
  getScriptOrigin,
  installOriginLogPrefix,
  runWithOrigin,
  sanitizeClientOrigin,
  setOriginReason,
  withDefaultOrigin
} from '../services/executionOrigin.js';

test('la cabecera X-Lingua-Origin solo admite valores cortos y simples', () => {
  assert.equal(sanitizeClientOrigin(' Feed-Inicio '), 'feed-inicio');
  assert.equal(sanitizeClientOrigin('feed inicio'), '');
  assert.equal(sanitizeClientOrigin('a'.repeat(41)), '');
  assert.equal(sanitizeClientOrigin('x\n[origen=falso]'), '');
  assert.equal(sanitizeClientOrigin(undefined), '');
});

test('el origen viaja por las funciones asíncronas y se puede anotar el motivo', async () => {
  assert.equal(getOrigin(), null);
  await runWithOrigin({ origen: 'http:GET /api/clips', cliente: 'feed-inicio' }, async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    setOriginReason('sin-entrada');
    assert.match(formatOrigin(), /^\[origen=http:GET \/api\/clips cliente=feed-inicio motivo=sin-entrada id=[0-9a-f]{6}\]$/);
  });
  assert.equal(getOrigin(), null);
});

test('fuera del servidor, el origen es el script que se está ejecutando', async () => {
  assert.equal(getScriptOrigin(['node', '/x/server/scripts/warmCache.js']), 'script:warmCache');
  const inScript = await withDefaultOrigin(async () => getOrigin());
  assert.equal(inScript.motivo, 'script');
  const inRequest = await runWithOrigin({ origen: 'http:GET /api/clips' }, () => withDefaultOrigin(async () => getOrigin()));
  assert.equal(inRequest.origen, 'http:GET /api/clips');
});

test('los logs dentro de un contexto llevan la etiqueta de origen', () => {
  const lines = [];
  const fake = { log: (...args) => lines.push(args.join(' ')), info() {}, warn() {}, error() {}, debug() {} };
  installOriginLogPrefix(fake);
  installOriginLogPrefix(fake); // idempotente: una sola etiqueta
  fake.log('fuera');
  runWithOrigin({ origen: 'fondo:completar-parcial', motivo: 'parcial' }, () => fake.log('dentro'));
  assert.equal(lines[0], 'fuera');
  assert.match(lines[1], /^\[origen=fondo:completar-parcial motivo=parcial id=\w+\] dentro$/);
});
