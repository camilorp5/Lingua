import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTranscriptText } from '../../shared/transcriptText.js';

test('quita las anotaciones de sonido entre corchetes en cualquier idioma', () => {
  assert.equal(cleanTranscriptText('[Música] hola a todos'), 'hola a todos');
  assert.equal(cleanTranscriptText('olá [música] pessoal'), 'olá pessoal');
  assert.equal(cleanTranscriptText('[Music] [Applause] thank you'), 'thank you');
  assert.equal(cleanTranscriptText('[Musique] merci'), 'merci');
  assert.equal(cleanTranscriptText('[음악] 안녕하세요'), '안녕하세요');
  assert.equal(cleanTranscriptText('&#91;Música&#93; hola'), 'hola');
});

test('una línea que solo era la anotación queda vacía (y se descarta)', () => {
  assert.equal(cleanTranscriptText('[Música]'), '');
  assert.equal(cleanTranscriptText(' ♪ ♪ '), '');
  assert.equal(cleanTranscriptText('(música)'), '');
});

test('quita las notas musicales pero conserva la letra de la canción', () => {
  assert.equal(cleanTranscriptText('♪ eu sei que vou te amar ♪'), 'eu sei que vou te amar');
});

test('entre paréntesis solo quita las de sonido: el resto es habla', () => {
  assert.equal(cleanTranscriptText('(risas) qué bueno'), 'qué bueno');
  assert.equal(cleanTranscriptText('(Music playing) here we go'), 'here we go');
  assert.equal(cleanTranscriptText('fui a casa (de mi abuela) ayer'), 'fui a casa (de mi abuela) ayer');
  assert.equal(cleanTranscriptText('la música me encanta'), 'la música me encanta');
});
