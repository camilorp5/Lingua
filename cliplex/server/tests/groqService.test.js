import { after, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLessonFromTranscript,
  evaluateSentence,
  explainWord,
  generateLearningClips,
  getInflectedForms,
  getGroqModel,
  getTranslationModels,
  resetModelCooldowns,
  translateSubtitleLines,
  translateText,
  validateAgainstSchema
} from '../services/groqService.js';

const originalFetch = globalThis.fetch;
let requests;
let responses;

function groqResponse(content, { status = 200, headers = {} } = {}) {
  const body = status === 200
    ? { choices: [{ message: { role: 'assistant', content: typeof content === 'string' ? content : JSON.stringify(content) } }] }
    : content;
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function queue(...items) {
  responses = items;
}

beforeEach(() => {
  requests = [];
  responses = [];
  process.env.GROQ_API_KEY = 'test-key';
  delete process.env.GROQ_MODEL;
  delete process.env.GROQ_TRANSLATION_MODELS;
  resetModelCooldowns();
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), options, body: JSON.parse(options.body) });
    const next = responses.shift();
    if (!next) throw new Error('No hay respuesta simulada');
    return next;
  };
});

after(() => {
  globalThis.fetch = originalFetch;
});

function collectTypes(schema, types = []) {
  if (!schema || typeof schema !== 'object') return types;
  if (typeof schema.type === 'string') types.push(schema.type);
  Object.values(schema.properties || {}).forEach((child) => collectTypes(child, types));
  if (schema.items) collectTypes(schema.items, types);
  return types;
}

describe('formato de la petición', () => {
  test('modelo por defecto: gpt-oss-20b (Groq retiró llama-3.3-70b-versatile)', () => {
    assert.equal(getGroqModel(), 'openai/gpt-oss-20b');
  });

  test('modelo sin json_schema: endpoint, autenticación y JSON Object Mode con el esquema en el sistema', async () => {
    process.env.GROQ_MODEL = 'llama-3.3-70b-versatile';
    queue(groqResponse({ translation: 'hola' }));
    await translateText('hello', 'en', 'es');

    const [{ url, options, body }] = requests;
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer test-key');
    assert.equal(body.model, 'llama-3.3-70b-versatile');
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.equal(body.messages[0].role, 'system');
    assert.match(body.messages[0].content, /JSON Schema/);
    assert.match(body.messages[0].content, /"translation"/);
    assert.equal(body.messages[1].role, 'user');
    assert.match(body.messages[1].content, /hello/);
  });

  test('GROQ_MODEL con soporte json_schema: usa response_format json_schema con tipos en minúsculas', async () => {
    process.env.GROQ_MODEL = 'openai/gpt-oss-20b';
    queue(groqResponse({ partOfSpeech: 'verb', inflects: true, forms: [] }));
    await getInflectedForms({ word: 'acuar', lang: 'pt' });

    const [{ body }] = requests;
    assert.equal(body.model, 'openai/gpt-oss-20b');
    assert.equal(body.response_format.type, 'json_schema');
    assert.equal(body.response_format.json_schema.name, 'inflected_forms');
    assert.equal(body.response_format.json_schema.strict, false);
    assert.equal(body.temperature, 0);
    const types = collectTypes(body.response_format.json_schema.schema);
    assert.ok(types.length > 0);
    assert.ok(types.every((type) => type === type.toLowerCase()), `tipos: ${types}`);
  });
});

describe('mismas funciones y salidas', () => {
  test('translateText devuelve el texto traducido', async () => {
    queue(groqResponse({ translation: 'Olá' }));
    assert.equal(await translateText('Hola', 'es', 'pt'), 'Olá');
  });

  test('evaluateSentence devuelve score, feedback y alternative', async () => {
    const expected = { score: 82, feedback: 'Bien', alternative: 'I was overwhelmed.' };
    queue(groqResponse(expected));
    assert.deepEqual(await evaluateSentence({ sentence: 'I overwhelmed', word: 'overwhelmed', targetLang: 'en', uiLang: 'es' }), expected);
  });

  test('explainWord devuelve definition', async () => {
    queue(groqResponse({ definition: 'Armario' }));
    assert.deepEqual(await explainWord({ word: 'wardrobe', sentenceContext: '', targetLang: 'en', uiLang: 'es' }), { definition: 'Armario' });
  });

  test('buildLessonFromTranscript devuelve la lección completa', async () => {
    const lesson = { keyword: 'saudade', targetSentence: 'Que saudade.', translation: 'Qué nostalgia.', slangNote: 'Muy común.' };
    queue(groqResponse(lesson));
    assert.deepEqual(await buildLessonFromTranscript({ transcript: 'Que saudade.', targetLang: 'pt', uiLang: 'es' }), lesson);
  });

  test('generateLearningClips devuelve clips (phonetic y slangContext opcionales)', async () => {
    const clips = { clips: [{ creator: '@a', accent: 'US', contextName: 'Vlog', targetSentence: 'Hi', translation: 'Hola' }] };
    queue(groqResponse(clips));
    assert.deepEqual(await generateLearningClips({ word: 'hi', targetLang: 'en', uiLang: 'es' }), clips);
  });

  test('getInflectedForms devuelve partOfSpeech, inflects y forms', async () => {
    const forms = { partOfSpeech: 'verb', inflects: true, forms: [{ form: 'acuado', ambiguous: false }] };
    queue(groqResponse(forms));
    assert.deepEqual(await getInflectedForms({ word: 'acuar', lang: 'pt' }), forms);
  });
});

describe('errores y reintentos', () => {
  test('sin GROQ_API_KEY: error 503 sin llamar a la API', async () => {
    delete process.env.GROQ_API_KEY;
    await assert.rejects(translateText('x', 'en', 'es'), { status: 503 });
    assert.equal(requests.length, 0);
  });

  test('429 con retry-after corto: espera y reintenta una vez', async () => {
    queue(
      groqResponse({ error: { message: 'Rate limit' } }, { status: 429, headers: { 'retry-after': '0' } }),
      groqResponse({ translation: 'ok' })
    );
    assert.equal(await translateText('x', 'en', 'es'), 'ok');
    assert.equal(requests.length, 2);
  });

  test('429 con retry-after largo: error 429 con retryAfterMs, sin esperar', async () => {
    queue(groqResponse({ error: { message: 'Rate limit' } }, { status: 429, headers: { 'retry-after': '30' } }));
    await assert.rejects(translateText('x', 'en', 'es'), (error) => {
      assert.equal(error.status, 429);
      assert.equal(error.retryAfterMs, 30_000);
      assert.match(error.message, /retry in 30s/);
      return true;
    });
    assert.equal(requests.length, 1);
  });

  test('429 repetido tras reintentar: error 429', async () => {
    queue(
      groqResponse({ error: { message: 'Rate limit' } }, { status: 429, headers: { 'retry-after': '0' } }),
      groqResponse({ error: { message: 'Rate limit' } }, { status: 429, headers: { 'retry-after': '0' } })
    );
    await assert.rejects(translateText('x', 'en', 'es'), { status: 429 });
  });

  test('400 json_validate_failed: reintenta una vez', async () => {
    queue(
      groqResponse({ error: { message: 'Failed to generate JSON', code: 'json_validate_failed' } }, { status: 400 }),
      groqResponse({ translation: 'ok' })
    );
    assert.equal(await translateText('x', 'en', 'es'), 'ok');
  });

  test('JSON inválido: reintenta una vez y luego falla con 502', async () => {
    queue(groqResponse('no es json'), groqResponse('{roto'));
    await assert.rejects(translateText('x', 'en', 'es'), { status: 502, message: 'Groq returned invalid JSON.' });
    assert.equal(requests.length, 2);
  });

  test('JSON que no cumple el esquema: reintenta y acepta la respuesta corregida', async () => {
    queue(groqResponse({ translations: 'mal' }), groqResponse({ translation: 'bien' }));
    assert.equal(await translateText('x', 'en', 'es'), 'bien');
  });

  test('JSON que nunca cumple el esquema: error 502 con el campo que falla', async () => {
    queue(groqResponse({ score: '80', feedback: 'x', alternative: 'y' }), groqResponse({ score: '80', feedback: 'x', alternative: 'y' }));
    await assert.rejects(
      evaluateSentence({ sentence: 's', word: 'w', targetLang: 'en', uiLang: 'es' }),
      { status: 502, message: /respuesta\.score debe ser un número/ }
    );
  });

  test('acepta JSON envuelto en bloque de código', async () => {
    queue(groqResponse('```json\n{"translation":"ok"}\n```'));
    assert.equal(await translateText('x', 'en', 'es'), 'ok');
  });

  test('otros errores HTTP: 502 con el mensaje de Groq', async () => {
    queue(groqResponse({ error: { message: 'Invalid API Key' } }, { status: 401 }));
    await assert.rejects(translateText('x', 'en', 'es'), { status: 502, message: 'Invalid API Key' });
  });
});

describe('traducción de subtítulos: cadena de modelos', () => {
  const lines = ['bom dia', 'tudo bem'];

  test('usa su propia cadena de modelos (Qwen primero) y no GROQ_MODEL', async () => {
    process.env.GROQ_MODEL = 'openai/gpt-oss-120b';
    queue(groqResponse({ translations: ['buen día', 'todo bien'] }));
    assert.deepEqual(await translateSubtitleLines({ lines, from: 'pt', to: 'es' }), ['buen día', 'todo bien']);
    assert.equal(requests[0].body.model, getTranslationModels()[0]);
    assert.equal(requests[0].body.model, 'qwen/qwen3.8-27b');
    assert.equal(requests[0].body.reasoning_effort, undefined);
  });

  test('GROQ_TRANSLATION_MODELS cambia la cadena; gpt-oss razona con esfuerzo bajo', async () => {
    process.env.GROQ_TRANSLATION_MODELS = ' openai/gpt-oss-20b , qwen/qwen3.8-27b ';
    assert.deepEqual(getTranslationModels(), ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b']);
    queue(groqResponse({ translations: ['a', 'b'] }));
    await translateSubtitleLines({ lines, from: 'pt', to: 'es' });
    assert.equal(requests[0].body.model, 'openai/gpt-oss-20b');
    assert.equal(requests[0].body.reasoning_effort, 'low');
  });

  test('429 por cuota agotada: pasa al siguiente modelo y recuerda la pausa', async () => {
    queue(
      groqResponse({ error: { message: 'Rate limit reached (TPD)' } }, { status: 429, headers: { 'retry-after': '400' } }),
      groqResponse({ translations: ['a', 'b'] }),
      groqResponse({ translations: ['c', 'd'] })
    );
    assert.deepEqual(await translateSubtitleLines({ lines, from: 'pt', to: 'es' }), ['a', 'b']);
    assert.deepEqual(requests.map((request) => request.body.model), ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b']);
    // La siguiente traducción no vuelve a probar el modelo en pausa.
    await translateSubtitleLines({ lines, from: 'pt', to: 'es' });
    assert.equal(requests[2].body.model, 'openai/gpt-oss-20b');
  });

  test('modelo retirado (404): se salta', async () => {
    queue(
      groqResponse({ error: { message: 'does not exist', code: 'model_not_found' } }, { status: 404 }),
      groqResponse({ translations: ['a', 'b'] })
    );
    assert.deepEqual(await translateSubtitleLines({ lines, from: 'pt', to: 'es' }), ['a', 'b']);
    assert.equal(requests.length, 2);
  });

  test('todos los modelos sin cuota: 429 con la espera más corta', async () => {
    queue(
      groqResponse({ error: { message: 'x' } }, { status: 429, headers: { 'retry-after': '400' } }),
      groqResponse({ error: { message: 'x' } }, { status: 429, headers: { 'retry-after': '90' } }),
      groqResponse({ error: { message: 'x' } }, { status: 429, headers: { 'retry-after': '600' } })
    );
    await assert.rejects(translateSubtitleLines({ lines, from: 'pt', to: 'es' }), (error) => {
      assert.equal(error.status, 429);
      assert.ok(error.retryAfterMs > 80_000 && error.retryAfterMs <= 90_000, String(error.retryAfterMs));
      return true;
    });
  });
});

describe('validateAgainstSchema', () => {
  const schema = {
    type: 'object',
    properties: { kind: { type: 'string', enum: ['a', 'b'] }, items: { type: 'array', items: { type: 'boolean' } } },
    required: ['kind']
  };
  test('acepta valores válidos', () => {
    assert.equal(validateAgainstSchema({ kind: 'a', items: [true] }, schema), null);
  });
  test('rechaza enum, tipos y campos obligatorios', () => {
    assert.match(validateAgainstSchema({ kind: 'c' }, schema), /kind debe ser uno de/);
    assert.match(validateAgainstSchema({ kind: 'a', items: ['x'] }, schema), /items\[0\]/);
    assert.match(validateAgainstSchema({}, schema), /kind es obligatorio/);
  });
});
