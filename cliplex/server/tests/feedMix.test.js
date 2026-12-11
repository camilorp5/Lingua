// Orden del feed (palabras intercaladas) y retos de aprendizaje activo (src/utils/feedMix.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bringWordCloser,
  buildChallenge,
  buildFeedItems,
  createClipBlank,
  interleaveByWord,
  isChallengeAnswerCorrect,
  seededRandom
} from '../../src/utils/feedMix.js';

const clip = (keyword, index, extra = {}) => ({
  keyword,
  videoId: `${keyword}-${index}`.padEnd(11, 'x').slice(0, 11),
  startSec: index,
  lines: [{ text: `Eu falei ${keyword} ontem ${index}`, startSec: 0, endSec: 2 }],
  feedLang: 'pt',
  ...extra
});
const many = (keyword, count) => Array.from({ length: count }, (_, index) => clip(keyword, index));

test('intercala por rondas: con N palabras, los N primeros videos son de palabras distintas', () => {
  const words = ['chapéu', 'boné', 'saudade', 'rolê', 'soneca'];
  const clips = words.flatMap((word) => many(word, 15));
  const mixed = interleaveByWord(clips, { random: seededRandom('a') });
  assert.equal(mixed.length, clips.length);
  assert.deepEqual(new Set(mixed.slice(0, 5).map((item) => item.keyword)), new Set(words));
  // Dentro de cada palabra se respeta el orden.
  const boneOrder = mixed.filter((item) => item.keyword === 'boné').map((item) => item.startSec);
  assert.deepEqual(boneOrder, [...boneOrder].sort((left, right) => left - right));
});

test('las rojas salen dos veces por ronda', () => {
  const clips = [...many('rojo', 6), ...many('azul', 6)];
  const mixed = interleaveByWord(clips, { statuses: { rojo: 'red' }, random: seededRandom('b') });
  const firstRound = mixed.slice(0, 3).map((item) => item.keyword);
  assert.equal(firstRound.filter((word) => word === 'rojo').length, 2);
});

test('bringWordCloser adelanta el siguiente clip de la palabra fallada', () => {
  const clips = [...many('a', 1), ...many('b', 1), ...many('c', 1), ...many('d', 1), ...many('e', 1), ...many('a', 1).map((item) => ({ ...item, startSec: 9 }))];
  const moved = bringWordCloser(clips, 'a', 0, 2);
  assert.equal(moved[2].keyword, 'a');
  assert.equal(moved.length, clips.length);
  assert.equal(bringWordCloser(clips, 'zzz', 0, 2), clips, 'sin clips de esa palabra no cambia nada');
});

test('tapa la palabra (o su variante) en la frase del clip', () => {
  assert.deepEqual(createClipBlank(clip('boné', 1)), { text: 'Eu falei _____ ontem 1', answer: 'boné' });
  const variant = { keyword: 'acuar', keywordForms: ['acuou'], lines: [{ text: 'O gato acuou o rato.' }] };
  assert.deepEqual(createClipBlank(variant), { text: 'O gato _____ o rato.', answer: 'acuou' });
  assert.equal(createClipBlank({ keyword: 'casa', lines: [{ text: 'nada aqui' }] }), null);
});

test('construye retos con una sola respuesta correcta', () => {
  const vaultWords = [
    { word: 'boné', aiCard: { meaning: 'Chapéu com aba na frente.', example: '' } },
    { word: 'saudade', aiCard: { meaning: 'Sentir falta de alguém.', example: '' } },
    { word: 'rolê', aiCard: { meaning: 'Um passeio.', example: '' } }
  ];
  for (let seed = 0; seed < 20; seed += 1) {
    const challenge = buildChallenge({
      recentClips: [clip('saudade', 1), clip('boné', 2)],
      vaultWords,
      poolWords: ['boné', 'saudade', 'rolê', 'soneca'],
      categories: ['choice'],
      random: seededRandom(`s${seed}`)
    });
    assert.ok(challenge, 'hay material para un reto');
    assert.ok(['cloze', 'meaning', 'listening'].includes(challenge.type));
    assert.equal(challenge.options.filter((option) => option === challenge.answer).length, 1);
    assert.equal(isChallengeAnswerCorrect(challenge, challenge.correctIndex), true);
    assert.equal(isChallengeAnswerCorrect(challenge, (challenge.correctIndex + 1) % challenge.options.length), false);
  }
});

test('inserta un reto cada N videos, estable aunque se añadan más clips al final', () => {
  const clips = ['a', 'b', 'c', 'd', 'e', 'f'].flatMap((word) => many(word, 2));
  const items = buildFeedItems(clips, { every: 5 });
  const challengePositions = items.map((item, index) => (item.kind === 'challenge' ? index : -1)).filter((index) => index >= 0);
  assert.deepEqual(challengePositions, [5, 11]);
  assert.equal(items.filter((item) => item.kind === 'clip').length, clips.length);
  assert.equal(items[5].clipIndex, 4);

  const longer = buildFeedItems([...clips, ...many('g', 5)], { every: 5 });
  assert.deepEqual(longer[5], items[5], 'el reto ya visto no cambia');
  assert.equal(buildFeedItems(clips, { every: 0 }).some((item) => item.kind === 'challenge'), false);
});
