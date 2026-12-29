// Lingua Team: salas, guardado, moderación y conexión en vivo entre dos dispositivos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createTeamChat, getAuthorId, MAX_MESSAGES, mergeMessages, sanitizeName, sanitizeText } from '../services/teamChat.js';
import { createTeamRouter } from '../services/teamRoutes.js';
import { applyTeamEvent, splitWords } from '../../src/utils/teamChat.js';

const ANA = 'a'.repeat(32);
const LEO = 'b'.repeat(32);
function memoryStore() {
  const store = { documents: new Map(), writes: 0, down: false };
  store.read = async (key) => { if (store.down) throw new Error('caído'); return structuredClone(store.documents.get(key) ?? null); };
  store.write = async (key, value) => { if (store.down) throw new Error('caído'); store.writes += 1; store.documents.set(key, structuredClone(value)); };
  return store;
}
let counter = 0;
const say = (chat, text, secret = ANA, lang = 'pt') => chat.post(lang, { authorId: getAuthorId(secret), name: 'Ana', text, clientId: `client-${counter += 1}` });
async function read(chat, lang = 'pt') {
  let snapshot;
  const leave = await chat.join(lang, (event, data) => { if (event === 'snapshot') snapshot = data; });
  leave();
  return snapshot.messages;
}

test('nombres y textos: se limpian y se rechaza lo inválido', () => {
  assert.equal(sanitizeName('  Ana   Lu\u202E '), 'Ana Lu');
  for (const bad of ['', 'a', '!!', 'x'.repeat(25), null, 5]) assert.equal(sanitizeName(bad), null);
  assert.equal(sanitizeText(' oi\r\n\n\n\ntudo\u0000 bem 👩‍👩‍👧 '), 'oi\n\ntudo  bem 👩‍👩‍👧');
  for (const bad of ['', ' \n ', 'x'.repeat(501), {}]) assert.equal(sanitizeText(bad), null);
  assert.equal(getAuthorId('corta'), null);
  assert.ok(!getAuthorId(ANA).includes('aaaa'));
});

test('los mensajes llegan en vivo solo a su grupo y sobreviven a un reinicio', async () => {
  const store = memoryStore();
  const chat = createTeamChat({ store });
  const received = [];
  await chat.join('pt', (event, data) => event === 'message' && received.push(data.text));
  await chat.join('it', (event, data) => event === 'message' && received.push(`it:${data.text}`));
  await say(chat, 'oi');
  await say(chat, 'tudo bem?', LEO);
  assert.deepEqual(received, ['oi', 'tudo bem?']);
  await chat.idle();
  assert.deepEqual((await read(createTeamChat({ store }))).map((message) => message.text), ['oi', 'tudo bem?']);
});

test('reenviar el mismo mensaje no lo duplica', async () => {
  const chat = createTeamChat({ store: memoryStore() });
  const message = { authorId: getAuthorId(ANA), name: 'Ana', text: 'oi', clientId: 'client-igual' };
  assert.equal((await chat.post('pt', message)).id, (await chat.post('pt', message)).id);
  assert.equal((await read(chat)).length, 1);
});

test('solo se conservan los últimos mensajes y se agrupan los guardados', async () => {
  const store = memoryStore();
  const { write } = store;
  store.write = async (...args) => { await new Promise((resolve) => { setTimeout(resolve, 5); }); return write(...args); };
  const chat = createTeamChat({ store });
  for (let index = 0; index < MAX_MESSAGES + 5; index += 1) await say(chat, `m${index}`);
  await chat.idle();
  const { messages } = store.documents.get('pt');
  assert.equal(messages.length, MAX_MESSAGES);
  assert.equal(messages.at(-1).text, `m${MAX_MESSAGES + 4}`);
  assert.ok(store.writes < MAX_MESSAGES);
});

test('si Qdrant falla al guardar, el chat sigue y se guarda cuando vuelve', async () => {
  const store = memoryStore();
  const chat = createTeamChat({ store, retryMs: 5 });
  await say(chat, 'uno');
  await chat.idle();
  store.down = true;
  await say(chat, 'dos');
  await chat.idle();
  assert.equal(store.documents.get('pt').messages.length, 1);
  store.down = false;
  await new Promise((resolve) => { setTimeout(resolve, 40); });
  await chat.idle();
  assert.equal(store.documents.get('pt').messages.length, 2);
});

test('dos servidores a la vez (despliegue) no se pisan', async () => {
  const store = memoryStore();
  const [before, after] = [createTeamChat({ store, now: () => 1000 }), createTeamChat({ store, now: () => 2000 })];
  await Promise.all([read(before), read(after)]);
  await say(before, 'viejo');
  await before.idle();
  await say(after, 'nuevo');
  await after.idle();
  assert.deepEqual(store.documents.get('pt').messages.map((message) => message.text), ['viejo', 'nuevo']);
});

test('cada quien borra solo lo suyo, el administrador todo, y lo borrado no vuelve', async () => {
  const store = memoryStore();
  const chat = createTeamChat({ store });
  const removed = [];
  await chat.join('pt', (event, data) => event === 'removed' && removed.push(data.id));
  const first = await say(chat, 'privado');
  const second = await say(chat, 'otro');
  assert.equal(await chat.remove('pt', first.id, { authorId: getAuthorId(LEO) }), false);
  assert.equal(await chat.remove('pt', first.id, { authorId: getAuthorId(ANA) }), true);
  assert.equal(await chat.remove('pt', second.id, { isAdmin: true }), true);
  assert.equal(await chat.remove('pt', 'nada', { isAdmin: true }), null);
  assert.deepEqual(removed, [first.id, second.id]);
  await chat.idle();
  assert.ok(!JSON.stringify(store.documents.get('pt')).includes('privado'));
  assert.deepEqual(mergeMessages([{ ...first }], store.documents.get('pt').messages).filter((message) => !message.deleted), []);
});

test('tres personas distintas ocultan un mensaje; una sola no puede', async () => {
  const chat = createTeamChat({ store: memoryStore() });
  const { id } = await say(chat, 'spam');
  for (const reporter of ['p1', 'p1', 'p1', getAuthorId(ANA)]) await chat.report('pt', id, reporter);
  assert.equal((await read(chat)).length, 1);
  await chat.report('pt', id, 'p2');
  assert.equal((await chat.report('pt', id, 'p3')).hidden, true);
  assert.equal((await read(chat)).length, 0);
  assert.equal((await chat.listRooms()).find((room) => room.lang === 'pt').last, null);
});

async function serve(options, run) {
  const app = express();
  app.use(express.json());
  app.use('/api/team', createTeamRouter({ chat: createTeamChat({ store: memoryStore() }), ...options }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/team/rooms`;
  try {
    await run(base, (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
// Conexión en vivo de un dispositivo, aplicada igual que en la app.
async function connect(base, lang) {
  const controller = new AbortController();
  const response = await fetch(`${base}/${lang}/stream`, { signal: controller.signal });
  const device = { state: { messages: [], online: 0 }, status: response.status, close: () => controller.abort() };
  (async () => {
    let buffer = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop();
      for (const block of blocks) {
        const match = /^event: (\w+)\ndata: (.*)$/.exec(block);
        if (match) device.state = applyTeamEvent(device.state, match[1], JSON.parse(match[2]));
      }
    }
  })().catch(() => {});
  return device;
}
async function until(check) {
  for (let tries = 0; tries < 200; tries += 1) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  assert.fail(`no ocurrió: ${check}`);
}

test('dos dispositivos conversan por HTTP y se ve quién está conectado', async () => {
  await serve({}, async (base, post) => {
    const phone = await connect(base, 'pt');
    const laptop = await connect(base, 'pt');
    await until(() => phone.state.online === 2 && laptop.state.online === 2);
    assert.equal((await post('/pt/messages', { secret: ANA, name: 'Ana', text: 'oi!', clientId: 'cliente-1' })).status, 201);
    await until(() => laptop.state.messages.length === 1);
    assert.equal((await post('/pt/messages', { secret: LEO, name: 'Leo', text: 'olá, Ana', clientId: 'cliente-2' })).status, 201);
    await until(() => phone.state.messages.length === 2);
    assert.deepEqual(phone.state.messages.map(({ name, text }) => [name, text]), [['Ana', 'oi!'], ['Leo', 'olá, Ana']]);
    assert.ok(!JSON.stringify(phone.state).includes(ANA));
    laptop.close();
    await until(() => phone.state.online === 1);
    phone.close();
  });
});

test('peticiones inválidas, límites e interruptor', async () => {
  const message = (index) => ({ secret: ANA, name: 'Ana', text: 'oi', clientId: `cliente-${index}` });
  await serve({ messagesPerMinute: 2, maxStreams: 1 }, async (base, post) => {
    assert.equal((await post('/xx/messages', message(1))).status, 404);
    for (const bad of [{ secret: 'x' }, { name: '' }, { text: '' }, { clientId: null }]) {
      assert.equal((await post('/pt/messages', { ...message(1), ...bad })).status, 400);
    }
    const { message: sent } = await (await post('/pt/messages', message(1))).json();
    assert.equal((await post(`/pt/messages/${sent.id}/delete`, { secret: LEO })).status, 403);
    await post('/pt/messages', message(2));
    assert.equal((await post('/pt/messages', message(3))).status, 429);
    const first = await connect(base, 'pt');
    assert.equal((await connect(base, 'pt')).status, 503);
    first.close();
  });
  await serve({ isEnabled: () => false }, async (base) => assert.equal((await fetch(base)).status, 503));
});

test('las palabras de un mensaje se pueden tocar sin sus signos', () => {
  const pieces = splitWords('«Olá», tudo bem? 😀 http://x.co');
  assert.equal(pieces.map((piece) => piece.text).join(''), '«Olá», tudo bem? 😀 http://x.co');
  assert.deepEqual(pieces.map((piece) => piece.word).filter(Boolean), ['Olá', 'tudo', 'bem']);
});
