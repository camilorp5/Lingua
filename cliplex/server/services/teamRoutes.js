// Rutas de Lingua Team (/api/team). Los mensajes llegan en vivo por Server-Sent Events: una conexión
// HTTP normal que se queda abierta, sin dependencias nuevas. Todo lo del chat está aquí y en
// teamChat.js; TEAM_CHAT_ENABLED=0 lo apaga sin tocar el resto de la app.
import { Router } from 'express';
import { createRateLimiter, getClientKey, sendRateLimited } from '../security/rateLimit.js';
import { createTeamChat, getAuthorId, sanitizeName, sanitizeText } from './teamChat.js';

const CLIENT_ID_PATTERN = /^[\w-]{8,64}$/;
// Mantiene viva la conexión a través de los proxies.
const HEARTBEAT_MS = 25 * 1000;
// Un cliente que no lee se desconecta en vez de acumular mensajes en memoria.
const MAX_BUFFERED_BYTES = 512 * 1024;

export function createTeamRouter({
  chat = createTeamChat(),
  isAdmin = () => false,
  isEnabled = () => process.env.TEAM_CHAT_ENABLED !== '0',
  maxStreams = 200,
  maxStreamsPerClient = 10,
  messagesPerMinute = 15,
  reportsPerHour = 10,
  heartbeatMs = HEARTBEAT_MS
} = {}) {
  const router = Router();
  const limits = {
    messages: createRateLimiter({ name: 'mensajes de Team', windowMs: 60 * 1000, max: messagesPerMinute }),
    reports: createRateLimiter({ name: 'reportes de Team', windowMs: 60 * 60 * 1000, max: reportsPerHour })
  };
  const streams = new Map(); // IP → conexiones abiertas
  let totalStreams = 0;

  const handle = (task) => async (req, res) => {
    try {
      await task(req, res);
    } catch (error) {
      console.error('[Team] Error:', error.message);
      if (!res.headersSent) res.status(503).json({ error: 'El chat no está disponible ahora mismo.' });
      else res.end();
    }
  };

  router.use((req, res, next) => (isEnabled() ? next() : res.status(503).json({ error: 'El chat está desactivado.', disabled: true })));
  router.param('lang', (req, res, next, lang) => (chat.hasRoom(lang) ? next() : res.status(404).json({ error: 'No existe ese grupo' })));

  router.get('/rooms', handle(async (req, res) => {
    res.set('Cache-Control', 'no-store').json({ rooms: await chat.listRooms() });
  }));

  router.get('/rooms/:lang/stream', handle(async (req, res) => {
    const client = getClientKey(req);
    if (totalStreams >= maxStreams || (streams.get(client) || 0) >= maxStreamsPerClient) {
      return res.status(503).json({ error: 'El chat está lleno en este momento.' });
    }
    totalStreams += 1;
    streams.set(client, (streams.get(client) || 0) + 1);
    let leave = null;
    let closed = false;
    let heartbeat;
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      leave?.();
      totalStreams -= 1;
      if (streams.get(client) > 1) streams.set(client, streams.get(client) - 1);
      else streams.delete(client);
    };
    res.on('close', close);
    const write = (chunk) => {
      if (closed) return;
      if (res.writableLength > MAX_BUFFERED_BYTES) res.destroy();
      else res.write(chunk);
    };
    const begin = () => {
      if (closed || res.headersSent) return;
      res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
      res.flushHeaders();
      heartbeat = setInterval(() => write(': ping\n\n'), heartbeatMs);
    };
    try {
      leave = await chat.join(req.params.lang, (event, data) => {
        begin();
        write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      });
    } catch (error) {
      close();
      throw error;
    }
    // Se fue mientras se cargaba la sala.
    if (closed) leave();
    return undefined;
  }));

  router.post('/rooms/:lang/messages', handle(async (req, res) => {
    const authorId = getAuthorId(req.body?.secret);
    const name = sanitizeName(req.body?.name);
    const text = sanitizeText(req.body?.text);
    const { clientId } = req.body || {};
    if (!authorId || typeof clientId !== 'string' || !CLIENT_ID_PATTERN.test(clientId)) return res.status(400).json({ error: 'Identidad inválida' });
    if (!name) return res.status(400).json({ error: 'Nombre inválido' });
    if (!text) return res.status(400).json({ error: 'Mensaje inválido' });
    const allowance = limits.messages.consume(getClientKey(req));
    if (!allowance.allowed) return sendRateLimited(res, allowance, limits.messages.name);
    return res.status(201).json({ message: await chat.post(req.params.lang, { authorId, name, text, clientId }) });
  }));

  router.post('/rooms/:lang/messages/:id/delete', handle(async (req, res) => {
    const authorId = getAuthorId(req.body?.secret);
    const admin = isAdmin(req);
    if (!authorId && !admin) return res.status(400).json({ error: 'Identidad inválida' });
    const removed = await chat.remove(req.params.lang, req.params.id, { authorId, isAdmin: admin });
    if (removed === null) return res.status(404).json({ error: 'Ese mensaje ya no existe' });
    if (!removed) return res.status(403).json({ error: 'Solo puedes borrar tus mensajes' });
    return res.json({ ok: true });
  }));

  router.post('/rooms/:lang/messages/:id/report', handle(async (req, res) => {
    if (!getAuthorId(req.body?.secret)) return res.status(400).json({ error: 'Identidad inválida' });
    const allowance = limits.reports.consume(getClientKey(req));
    if (!allowance.allowed) return sendRateLimited(res, allowance, limits.reports.name);
    const result = await chat.report(req.params.lang, req.params.id, getAuthorId(req.body.secret));
    if (!result) return res.status(404).json({ error: 'Ese mensaje ya no existe' });
    return res.json({ ok: true, ...result });
  }));

  return router;
}
