import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
let flashcards;

before(async () => {
  // La caché lee CLIP_CACHE_FILE al importarse: se usa un archivo temporal.
  dir = await mkdtemp(join(tmpdir(), 'flashcards-'));
  process.env.CLIP_CACHE_FILE = join(dir, 'cache.json');
  flashcards = await import('../services/flashcardContent.js');
});

after(async () => {
  delete process.env.CLIP_CACHE_FILE;
  await rm(dir, { recursive: true, force: true });
});

test('clampText limpia comillas y espacios y respeta el límite sin partir palabras', () => {
  const { clampText } = flashcards;
  assert.equal(clampText('  "Sentir  falta de alguém"  ', 200), 'Sentir falta de alguém');
  const long = 'palavra '.repeat(40).trim();
  const clamped = clampText(long, 150);
  assert.ok(clamped.length <= 150, `longitud ${clamped.length}`);
  assert.match(clamped, /palavra…$/);
  assert.equal(clampText(undefined, 10), '');
});

test('valida la palabra', () => {
  assert.equal(flashcards.isValidFlashcardWord('  saudade '), true);
  assert.equal(flashcards.isValidFlashcardWord(''), false);
  assert.equal(flashcards.isValidFlashcardWord('a'.repeat(81)), false);
  assert.equal(flashcards.isValidFlashcardWord(42), false);
});

test('genera con los límites pedidos, recorta y guarda en caché', async () => {
  const calls = [];
  const generate = async (params) => {
    calls.push(params);
    return { meaning: `«${'É quando você sente falta de alguém. '.repeat(10)}»`, example: 'Tô morrendo de saudade da minha mãe.' };
  };
  const first = await flashcards.getFlashcardContent(' Saudade ', 'pt', { generate, store: null });
  assert.equal(calls.length, 1);
  assert.deepEqual(
    { word: calls[0].word, lang: calls[0].lang, maxMeaningLength: calls[0].maxMeaningLength, maxExampleLength: calls[0].maxExampleLength },
    { word: 'Saudade', lang: 'pt', maxMeaningLength: 200, maxExampleLength: 150 }
  );
  assert.ok(first.meaning.length <= 200);
  assert.ok(!first.meaning.startsWith('«'));
  assert.equal(first.example, 'Tô morrendo de saudade da minha mãe.');

  // Misma palabra (mayúsculas distintas) e idioma: sale de la caché, sin llamar al modelo.
  const second = await flashcards.getFlashcardContent('saudade', 'pt', { generate, store: null });
  assert.equal(calls.length, 1);
  assert.deepEqual(second, first);

  // Otro idioma: no comparte caché.
  await flashcards.getFlashcardContent('saudade', 'es', { generate, store: null });
  assert.equal(calls.length, 2);
});

test('falla (sin guardar en caché) si el modelo no devuelve significado y ejemplo', async () => {
  let calls = 0;
  const generate = async () => {
    calls += 1;
    return { meaning: '  ', example: 'Algo.' };
  };
  await assert.rejects(flashcards.getFlashcardContent('vacío', 'es', { generate, store: null }), { status: 502 });
  await assert.rejects(flashcards.getFlashcardContent('vacío', 'es', { generate, store: null }), { status: 502 });
  assert.equal(calls, 2);
});

test('si el modelo no conoce la palabra no inventa contenido y recuerda el resultado', async () => {
  let calls = 0;
  const generate = async () => {
    calls += 1;
    return { known: false, meaning: 'algo inventado', example: 'Una frase inventada.' };
  };
  await assert.rejects(flashcards.getFlashcardContent('acuar', 'pt', { generate, store: null }), { status: 422 });
  await assert.rejects(flashcards.getFlashcardContent('acuar', 'pt', { generate, store: null }), { status: 422 });
  assert.equal(calls, 1);
});

function createMemoryStore() {
  const data = new Map();
  return {
    data,
    reads: 0,
    async read(key) { this.reads += 1; return data.get(key) || null; },
    async write(key, entry) { data.set(key, { meaning: entry.meaning, example: entry.example }); }
  };
}

test('guarda lo generado en el almacén permanente y lo reutiliza tras perder la caché en disco', async () => {
  const store = createMemoryStore();
  let calls = 0;
  const generate = async () => {
    calls += 1;
    return { meaning: 'Quando algo dá muito trabalho.', example: 'Foi um perrengue chegar aqui.' };
  };
  const first = await flashcards.getFlashcardContent('perrengue', 'pt', { generate, store });
  assert.equal(calls, 1);
  assert.equal(store.data.size, 1);

  // Simula un deploy de Render: la caché en disco desaparece, pero Qdrant no.
  const [key] = store.data.keys();
  const otherStore = { ...store, read: async (k) => store.data.get(k) || null };
  const { setCachedValue } = await import('../cache/cacheStore.js');
  await setCachedValue('flashcards', key, null, { ttlMs: -1, maxEntries: 100 });

  const second = await flashcards.getFlashcardContent('perrengue', 'pt', { generate, store: otherStore });
  assert.equal(calls, 1, 'no debe volver a llamar a Groq');
  assert.deepEqual(second, first);
});

test('sirve lo guardado aunque Groq no esté disponible, y da 503 si la palabra no está', async () => {
  const store = createMemoryStore();
  await flashcards.getFlashcardContent('boné', 'pt', {
    generate: async () => ({ meaning: 'Chapéu com aba na frente.', example: 'Esqueci meu boné no ônibus.' }),
    store
  });
  const { setCachedValue } = await import('../cache/cacheStore.js');
  const [key] = store.data.keys();
  await setCachedValue('flashcards', key, null, { ttlMs: -1, maxEntries: 100 });

  const generate = async () => { throw new Error('no debería llamarse'); };
  const content = await flashcards.getFlashcardContent('boné', 'pt', { generate, store, canGenerate: false });
  assert.equal(content.example, 'Esqueci meu boné no ônibus.');
  await assert.rejects(
    flashcards.getFlashcardContent('parafuso', 'pt', { generate, store, canGenerate: false }),
    { status: 503 }
  );
});

test('peticiones simultáneas por la misma palabra comparten una sola llamada a Groq', async () => {
  let calls = 0;
  const generate = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { meaning: 'Fechar com tampa.', example: 'Tampa a panela, por favor.' };
  };
  const results = await Promise.all(
    Array.from({ length: 5 }, () => flashcards.getFlashcardContent('tampar', 'pt', { generate, store: createMemoryStore() }))
  );
  assert.equal(calls, 1);
  assert.ok(results.every((result) => result.meaning === 'Fechar com tampa.'));
});

test('si Qdrant falla se sigue generando con Groq', async () => {
  const store = {
    read: async () => { throw new Error('Qdrant caído'); },
    write: async () => { throw new Error('Qdrant caído'); }
  };
  const content = await flashcards.getFlashcardContent('escoar', 'pt', {
    generate: async () => ({ meaning: 'Quando a água vai embora.', example: 'A água não escoa do ralo.' }),
    store
  });
  assert.equal(content.meaning, 'Quando a água vai embora.');
});
