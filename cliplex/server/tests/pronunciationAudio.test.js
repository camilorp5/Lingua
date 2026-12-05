import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  findPronunciationFile,
  listPronunciationWords,
  normalizePronunciationKey
} from '../services/pronunciationAudio.js';

let root;

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'pronunciations-'));
  process.env.PRONUNCIATIONS_DIR = root;
  await mkdir(join(root, 'pt'));
  await mkdir(join(root, 'en'));
  await Promise.all([
    writeFile(join(root, 'pt', 'Saudade.wav'), 'wav'),
    writeFile(join(root, 'pt', 'saudade.mp3'), 'mp3'),
    writeFile(join(root, 'pt', 'bom_dia.mp3'), 'x'),
    writeFile(join(root, 'pt', 'avó.mp3'), 'x'),
    writeFile(join(root, 'pt', 'notas.txt'), 'no es audio'),
    writeFile(join(root, 'secret.mp3'), 'fuera de la carpeta del idioma')
  ]);
});

after(async () => {
  delete process.env.PRONUNCIATIONS_DIR;
  await rm(root, { recursive: true, force: true });
});

test('normaliza mayúsculas, separadores, Unicode y puntuación de los bordes', () => {
  assert.equal(normalizePronunciationKey('  Bom-Dia '), 'bom dia');
  assert.equal(normalizePronunciationKey('bom_dia'), 'bom dia');
  assert.equal(normalizePronunciationKey('¿Saudade?'), 'saudade');
  assert.equal(normalizePronunciationKey('avó'), 'avó');
  assert.notEqual(normalizePronunciationKey('avó'), normalizePronunciationKey('avô'));
});

test('encuentra el audio de la palabra sin importar mayúsculas ni separadores', async () => {
  assert.equal(await findPronunciationFile('pt', 'SAUDADE'), join(root, 'pt', 'saudade.mp3'));
  assert.equal(await findPronunciationFile('pt', 'bom dia'), join(root, 'pt', 'bom_dia.mp3'));
  assert.equal(await findPronunciationFile('pt', 'avó'), join(root, 'pt', 'avó.mp3'));
});

test('devuelve null si no hay audio, el idioma no está soportado o la carpeta no existe', async () => {
  assert.equal(await findPronunciationFile('pt', 'avô'), null);
  assert.equal(await findPronunciationFile('pt', 'notas'), null);
  assert.equal(await findPronunciationFile('fr', 'bonjour'), null);
  assert.equal(await findPronunciationFile('de', 'hallo'), null);
  assert.equal(await findPronunciationFile('pt', ''), null);
});

test('no permite salir de la carpeta del idioma', async () => {
  assert.equal(await findPronunciationFile('pt', '../secret'), null);
  assert.equal(await findPronunciationFile('pt', '../../secret.mp3'), null);
  assert.equal(await findPronunciationFile('..', 'secret'), null);
});

test('detecta audios nuevos sin reiniciar y lista las palabras disponibles', async () => {
  assert.deepEqual(await listPronunciationWords('en'), []);
  await writeFile(join(root, 'en', 'wardrobe.ogg'), 'x');
  assert.equal(await findPronunciationFile('en', 'wardrobe'), join(root, 'en', 'wardrobe.ogg'));
  assert.deepEqual(await listPronunciationWords('pt'), ['avó', 'bom dia', 'saudade']);
});
