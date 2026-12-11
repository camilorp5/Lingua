import test from 'node:test';
import assert from 'node:assert/strict';
import { hideWordInText, revealsWord } from '../../src/utils/games/hideWord.js';
import { getClue } from '../../src/utils/games/gameWords.js';
import { buildMemoryDeck } from '../../src/utils/games/miniGames.js';
import { buildClueLadder } from '../../src/utils/games/guessWord.js';

test('quita la palabra cuando la pista empieza por ella como título', () => {
  assert.equal(hideWordInText('Saudade: nostalgia profunda por algo ausente', 'saudade'), 'Nostalgia profunda por algo ausente');
  assert.equal(hideWordInText('Polvo (sustantivo) — animal marino con ocho brazos', 'polvo'), 'Animal marino con ocho brazos');
  assert.equal(hideWordInText('“Rolê” = salir a dar una vuelta', 'rolê'), 'Salir a dar una vuelta');
  assert.equal(hideWordInText('Wardrobe - a tall cupboard for clothes', 'wardrobe'), 'A tall cupboard for clothes');
});

test('tapa la palabra y sus formas dentro de la pista, sin importar mayúsculas ni tildes', () => {
  assert.equal(hideWordInText('Saudade es ese sentimiento de echar de menos', 'saudade'), '___ es ese sentimiento de echar de menos');
  assert.equal(hideWordInText('Usar chapéus no verão', 'chapéu'), 'Usar ___ no verão');
  assert.equal(hideWordInText('Hoy MADRUGAMOS mucho', 'madrugar'), 'Hoy ___ mucho');
  assert.equal(hideWordInText('Tener sobremesa larga', 'Sobremesa'), 'Tener ___ larga');
  assert.equal(hideWordInText('Dar uma volta pela cidade', 'dar uma volta'), '___ pela cidade');
  assert.equal(hideWordInText('사랑은 마음이에요', '사랑'), '___ 마음이에요');
});

test('no tapa palabras distintas que solo empiezan igual', () => {
  assert.equal(hideWordInText('Una gorra bonita', 'boné'), 'Una gorra bonita');
  assert.equal(hideWordInText('Un color amarillo', 'mar'), 'Un color amarillo');
  assert.equal(hideWordInText('Animal marino', 'polvo'), 'Animal marino');
});

test('si la pista solo era la palabra, no queda pista', () => {
  assert.equal(hideWordInText('Saudade.', 'saudade'), '');
  assert.equal(revealsWord('Saudade: nostalgia', 'saudade'), true);
  assert.equal(revealsWord('nostalgia', 'saudade'), false);
});

test('los juegos nunca muestran la palabra en la pista', () => {
  const entry = { key: 'pt:saudade', word: 'saudade', meaning: 'Saudade: nostalgia de algo', example: 'Tenho saudade de casa.' };
  assert.equal(getClue(entry), 'Nostalgia de algo');
  assert.equal(getClue({ ...entry, meaning: 'Saudade' }), 'Tenho ____ de casa.');
  const meaningCard = buildMemoryDeck([entry]).find((card) => card.kind === 'meaning');
  assert.equal(meaningCard.text, 'Nostalgia de algo');
  const ladder = buildClueLadder(entry, {
    associations: ['saudades', 'mar'], category: 'Saudade: un sentimiento', synonyms: ['nostalgia'],
    opposite: '', definition: 'La saudade es echar de menos', sentence: 'Sinto saudade.'
  });
  for (const clue of ladder.filter((item) => !['letters', 'pattern'].includes(item.type))) {
    assert.equal(revealsWord(clue.text, 'saudade'), false, clue.text);
  }
  assert.equal(ladder.find((item) => item.type === 'associations').text, 'mar');
});
