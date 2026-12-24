// Reconocimiento de voz: comportamientos reales de los celulares.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSpeechErrorMessage, listenOnce, readAlternatives } from '../../src/utils/speechRecognition.js';

const result = (...texts) => texts.map((transcript) => ({ transcript }));

/** `script(reconocedor)` se ejecuta al empezar a escuchar. */
function run(script, { onStop } = {}) {
  let ends = 0;
  let current;
  class Recognition {
    start() { current = this; this.onstart(); script(this); }
    stop() { onStop?.(this); }
    abort() { this.onerror?.({ error: 'aborted' }); this.onend?.(); }
  }
  const texts = [];
  const done = new Promise((resolve) => {
    listenOnce({ lang: 'pt-BR', Recognition, onText: (text) => texts.push(text), onEnd: (value) => { ends += 1; resolve(value); } });
  });
  return { done, texts, count: () => ends, recognition: () => current };
}

test('se cierra sin resultado final: vale el provisional', async () => {
  const { done } = run((r) => { r.onresult({ results: [result('saudade')] }); r.onend(); });
  assert.deepEqual(await done, { alternatives: ['saudade'], error: null });
});

test('un final vacío no borra lo entendido, y un error posterior tampoco', async () => {
  const { done } = run((r) => { r.onresult({ results: [result('saudade')] }); r.onresult({ results: [result('')] }); r.onerror({ error: 'no-speech' }); r.onend(); });
  assert.deepEqual((await done).alternatives, ['saudade']);
});

test('si se cierra en silencio, se avisa en vez de no decir nada', async () => {
  assert.deepEqual(await run((r) => r.onend()).done, { alternatives: [], error: 'no-speech' });
  assert.ok(getSpeechErrorMessage('no-speech'));
});

test('si nunca se cierra solo, se detiene tras el silencio y responde una sola vez', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let stops = 0;
  const listening = run((r) => r.onresult({ results: [result('oi')] }), { onStop: () => { stops += 1; } });
  context.mock.timers.tick(1800);
  assert.equal(stops, 1);
  context.mock.timers.tick(2500);
  assert.deepEqual(await listening.done, { alternatives: ['oi'], error: null });
  listening.recognition().onend();
  assert.equal(listening.count(), 1);
});

test('sin soporte o si start() falla también responde', async () => {
  const outcome = (Recognition) => new Promise((resolve) => { listenOnce({ lang: 'pt-BR', Recognition, onEnd: resolve }); });
  assert.equal((await outcome(null)).error, 'unsupported');
  class Broken { start() { throw new Error('InvalidStateError'); } }
  assert.equal((await outcome(Broken)).error, 'unknown');
});

test('une los trozos y conserva las alternativas sin repetir', () => {
  assert.deepEqual(readAlternatives([result('bom', 'bon'), result('dia')]), ['bom dia', 'bon dia']);
  assert.deepEqual(readAlternatives([result('oi', 'oi', '')]), ['oi']);
});
