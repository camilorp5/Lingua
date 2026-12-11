// Retos del feed: traducción, dictado y parejas (src/utils/feedMix.js) y corrección de
// frases (src/utils/challengeAnswers.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChallenge,
  buildFeedItems,
  buildPairs,
  buildSentenceBlocks,
  getClipSentence,
  seededRandom
} from '../../src/utils/feedMix.js';
import { areBlocksCorrect, gradeSentence, isSentenceGradeCorrect, sentenceWords } from '../../src/utils/challengeAnswers.js';

const clip = {
  keyword: 'saudade',
  videoId: 'abcdefghijk',
  startSec: 3,
  feedLang: 'pt',
  lines: [
    { text: '[Música] oi gente', startSec: 0, endSec: 1 },
    { text: 'Que saudade eu tenho de vocês!', startSec: 1, endSec: 3 },
    { text: 'tchau', startSec: 3, endSec: 4 }
  ]
};
const vaultWords = [
  { word: 'saudade', aiCard: { meaning: 'Sentir falta de alguém ou de algo.', example: '' } },
  { word: 'boné', aiCard: { meaning: 'Chapéu com aba na frente.', example: '' } },
  { word: 'rolê', aiCard: { meaning: 'Um passeio com amigos.', example: '' } },
  { word: 'soneca', aiCard: { meaning: 'Soneca: um cochilo curto depois do almoço.', example: '' } },
  { word: 'polvo', aiCard: { meaning: '', example: '' } }
];

test('getClipSentence elige la línea con la palabra, limpia y de 3 a 12 palabras', () => {
  assert.deepEqual(getClipSentence(clip), {
    sentence: 'Que saudade eu tenho de vocês!',
    lines: ['oi gente', 'Que saudade eu tenho de vocês!', 'tchau'],
    lineIndex: 1
  });
  assert.equal(getClipSentence({ ...clip, lines: [{ text: 'que saudade' }] }), null);
  assert.equal(getClipSentence({ ...clip, lines: [{ text: Array(13).fill('saudade').join(' ') }] }), null);
});

test('buildSentenceBlocks: palabras de la frase + 2 distractores, nunca en orden', () => {
  for (let seed = 0; seed < 10; seed += 1) {
    const blocks = buildSentenceBlocks('Que saudade eu tenho de vocês!', ['boné', 'saudade', 'dar uma volta', 'rolê'], seededRandom(`b${seed}`));
    assert.deepEqual(blocks.map((block) => block.text).sort(), ['Que', 'boné', 'de', 'eu', 'rolê', 'saudade', 'tenho', 'vocês'].sort());
    assert.notDeepEqual(blocks.slice(0, 6).map((block) => block.text), sentenceWords('Que saudade eu tenho de vocês!'));
  }
});

test('buildPairs: la palabra del reto primero, significados tapados y sin vacíos', () => {
  const pairs = buildPairs(vaultWords, ['soneca'], seededRandom('p'));
  assert.equal(pairs.length, 4);
  assert.equal(pairs[0].word, 'soneca');
  assert.equal(pairs[0].meaning.toLocaleLowerCase().includes('soneca'), false);
  assert.ok(pairs.every((pair) => pair.word !== 'polvo'));
  assert.equal(buildPairs(vaultWords.slice(0, 2), [], seededRandom('p')), null);
});

test('buildChallenge reparte las cuatro categorías y cada una trae su material', () => {
  const seen = new Set();
  for (let seed = 0; seed < 60; seed += 1) {
    const challenge = buildChallenge({
      recentClips: [clip],
      vaultWords,
      poolWords: ['saudade', 'boné', 'rolê', 'soneca'],
      uiLang: 'es',
      random: seededRandom(`c${seed}`)
    });
    seen.add(challenge.category);
    if (challenge.type === 'translate') {
      assert.equal(challenge.from, 'pt');
      assert.equal(challenge.to, 'es');
      assert.equal(challenge.lines[challenge.lineIndex], challenge.sentence);
      assert.ok(['blocks', 'write'].includes(challenge.mode));
    }
    if (challenge.type === 'dictation') assert.equal(challenge.sentence, 'Que saudade eu tenho de vocês!');
    if (challenge.type === 'pairs') {
      assert.equal(challenge.word, 'saudade');
      assert.deepEqual([...challenge.rightOrder].sort(), challenge.pairs.map((pair) => pair.id).sort());
      assert.ok(['meaning', 'audio'].includes(challenge.variant));
    }
  }
  assert.deepEqual([...seen].sort(), ['choice', 'dictation', 'pairs', 'translate']);
});

test('sin idioma de interfaz distinto no hay traducción; sin voz no hay dictado ni parejas de audio', () => {
  for (let seed = 0; seed < 30; seed += 1) {
    const challenge = buildChallenge({
      recentClips: [clip], vaultWords, poolWords: ['boné', 'rolê'], uiLang: 'pt', canListen: false, random: seededRandom(`n${seed}`)
    });
    assert.notEqual(challenge.type, 'translate');
    assert.notEqual(challenge.type, 'dictation');
    if (challenge.type === 'pairs') assert.equal(challenge.variant, 'meaning');
  }
});

test('las palabras dominadas (verdes) van siempre en nivel difícil', () => {
  for (let seed = 0; seed < 20; seed += 1) {
    const challenge = buildChallenge({
      recentClips: [clip], vaultWords, poolWords: ['boné'], uiLang: 'es', statuses: { saudade: 'green' },
      categories: ['dictation'], random: seededRandom(`g${seed}`)
    });
    assert.equal(challenge.mode, 'write');
  }
});

test('buildFeedItems pasa el idioma y los colores a los retos', () => {
  const clips = Array.from({ length: 6 }, (_, index) => ({ ...clip, videoId: `v${index}`.padEnd(11, 'x'), startSec: index }));
  const items = buildFeedItems(clips, { every: 5, vaultWords, uiLang: 'es' });
  assert.equal(items.filter((item) => item.kind === 'challenge').length, 1);
});

test('gradeSentence tolera mayúsculas, signos, tildes y una errata pequeña', () => {
  const target = 'Que saudade eu tenho de vocês!';
  assert.equal(gradeSentence('que saudade eu tenho de vocês', target), 'exact');
  assert.equal(gradeSentence('Que saudade eu tenho de voces', target), 'accents');
  assert.equal(gradeSentence('Que saudade eu tenho de vocêz', target), 'typo');
  assert.equal(gradeSentence('Que saudade eu tenho', target), 'wrong');
  assert.equal(gradeSentence('', target), 'wrong');
  assert.equal(isSentenceGradeCorrect('typo'), true);
  assert.equal(isSentenceGradeCorrect('wrong'), false);
});

test('areBlocksCorrect compara el orden sin tildes ni signos', () => {
  assert.equal(areBlocksCorrect(['Que', 'saudade', 'eu', 'tenho', 'de', 'vocês'], 'Que saudade eu tenho de vocês!'), true);
  assert.equal(areBlocksCorrect(['saudade', 'Que', 'eu', 'tenho', 'de', 'vocês'], 'Que saudade eu tenho de vocês!'), false);
});
