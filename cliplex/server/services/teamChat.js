// Lingua Team: una sala de chat por idioma. No usa ningún servicio nuevo: los mensajes salen en vivo
// desde la memoria del servidor y se guardan en Qdrant, un documento por sala con los últimos
// MAX_MESSAGES (los antiguos se van borrando, así que el espacio ocupado no crece).
import { createHash, randomUUID } from 'node:crypto';
import { CONVERSATION_QUESTIONS } from '../config/conversationQuestions.js';
import { createPayloadStore } from './payloadStore.js';

export const TEAM_LANGUAGES = ['en', 'es', 'pt', 'it', 'de', 'fr', 'ko'];
export const MAX_MESSAGES = 200;
export const MAX_TEXT_LENGTH = 500;
export const MIN_NAME_LENGTH = 2;
export const MAX_NAME_LENGTH = 24;
// Personas distintas que deben reportar un mensaje para ocultarlo.
export const REPORTS_TO_HIDE = 3;
// Sin nadie conectado, la sala se vuelve a leer pasado este tiempo (por si otro servidor escribió).
const STALE_MS = 30 * 1000;
const RETRY_MS = 30 * 1000;
// Con la clave secreta de su dispositivo cada persona demuestra que un mensaje es suyo.
const SECRET_PATTERN = /^[\w-]{20,100}$/;
// Caracteres de control y los que invierten el sentido del texto (sirven para engañar).
const UNSAFE = /[\p{Cc}\u061C\u200E\u200F\u2028-\u202E\u2066-\u2069]/gu;

/** Texto de una sola línea sin caracteres peligrosos ('' si no es texto). */
export function cleanLine(value) {
  return typeof value === 'string' ? value.normalize('NFC').replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim() : '';
}

export function sanitizeName(value) {
  const name = cleanLine(value);
  const { length } = [...name];
  return length >= MIN_NAME_LENGTH && length <= MAX_NAME_LENGTH && /[\p{L}\p{N}]/u.test(name) ? name : null;
}

export function sanitizeText(value) {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFC').replace(/\r\n?/g, '\n')
    .split('\n').map((line) => line.replace(UNSAFE, ' ').trimEnd()).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
  return text && text.length <= MAX_TEXT_LENGTH ? text : null;
}

/** Identificador público de una persona: no permite averiguar su clave. */
export function getAuthorId(secret) {
  if (typeof secret !== 'string' || !SECRET_PATTERN.test(secret)) return null;
  return createHash('sha256').update(`lingua-team:${secret}`).digest('hex').slice(0, 16);
}

/** Une dos versiones de una sala; un mensaje borrado u oculto en una de ellas lo sigue estando. */
export function mergeMessages(left, right) {
  const messages = new Map();
  for (const message of [...left, ...right]) {
    if (!message?.id || !Number.isFinite(message.at)) continue;
    const other = messages.get(message.id);
    if (!other) messages.set(message.id, message);
    else if (other.deleted || message.deleted) messages.set(message.id, other.deleted ? other : message);
    else {
      const reporters = [...new Set([...(other.reporters || []), ...(message.reporters || [])])];
      messages.set(message.id, {
        ...other,
        ...(reporters.length ? { reporters } : {}),
        ...(other.hidden || message.hidden ? { hidden: true } : {})
      });
    }
  }
  return [...messages.values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)).slice(-MAX_MESSAGES);
}

const isVisible = (message) => !message.deleted && !message.hidden;
const toPublic = ({ id, authorId, name, text, at, clientId, kind }) => ({ id, authorId, name, text, at, clientId, ...(kind ? { kind } : {}) });
// Una pregunta no se repite hasta que hayan salido estas otras.
const QUESTIONS_BEFORE_REPEAT = 7;

export function createTeamChat({ store = createPayloadStore('team-chat'), now = Date.now, retryMs = RETRY_MS, random = Math.random } = {}) {
  const rooms = new Map(TEAM_LANGUAGES.map((lang) => [lang, {
    lang, messages: [], loadedAt: -Infinity, loading: null, listeners: new Set(), saving: null, dirty: false, retryTimer: null
  }]));

  async function load(room) {
    const isFresh = room.loadedAt !== -Infinity && (room.listeners.size || now() - room.loadedAt < STALE_MS);
    if (isFresh) return;
    room.loading ??= (async () => {
      const saved = await store.read(room.lang);
      room.messages = mergeMessages(Array.isArray(saved?.messages) ? saved.messages : [], room.messages);
      room.loadedAt = now();
    })().finally(() => { room.loading = null; });
    await room.loading;
  }

  // Se guarda en segundo plano y de uno en uno; lo que llega mientras tanto va en el siguiente. Antes
  // se vuelve a leer, para no pisar lo que escribiera otro servidor (p. ej. durante un despliegue).
  function save(room) {
    room.dirty = true;
    room.saving ??= (async () => {
      try {
        while (room.dirty) {
          room.dirty = false;
          const saved = await store.read(room.lang);
          room.messages = mergeMessages(Array.isArray(saved?.messages) ? saved.messages : [], room.messages);
          await store.write(room.lang, { messages: room.messages });
        }
      } catch (error) {
        room.dirty = true;
        console.warn(`[Team] No se pudo guardar la sala ${room.lang}; se reintentará: ${error.message}`);
        clearTimeout(room.retryTimer);
        room.retryTimer = setTimeout(() => save(room), retryMs);
        room.retryTimer.unref?.();
      } finally {
        // Aquí mismo, sin esperar: un mensaje que llegue justo ahora debe iniciar otro guardado.
        room.saving = null;
      }
    })();
  }

  function emit(room, event, data) {
    for (const listener of [...room.listeners]) listener(event, data);
  }

  function replace(room, message) {
    room.messages = room.messages.map((other) => (other.id === message.id ? message : other));
    save(room);
    if (!isVisible(message)) emit(room, 'removed', { id: message.id });
  }

  const api = {
    hasRoom: (lang) => rooms.has(lang),

    /** Avisa a los conectados de algo que no es un mensaje (la partida de Stop). */
    broadcast: (lang, event, data) => emit(rooms.get(lang), event, data),

    async listRooms() {
      return Promise.all([...rooms.values()].map(async (room) => {
        await load(room);
        const last = room.messages.findLast(isVisible);
        return { lang: room.lang, online: room.listeners.size, last: last ? toPublic(last) : null };
      }));
    },

    /** Entra en una sala: `listener(evento, datos)` recibe el historial y lo que pase después. */
    async join(lang, listener) {
      const room = rooms.get(lang);
      await load(room);
      room.listeners.add(listener);
      listener('snapshot', { messages: room.messages.filter(isVisible).map(toPublic), online: room.listeners.size });
      emit(room, 'online', { online: room.listeners.size });
      return () => {
        if (room.listeners.delete(listener)) emit(room, 'online', { online: room.listeners.size });
      };
    },

    /**
     * `clientId` lo pone la app: reenviar el mismo mensaje tras un corte de red no lo duplica.
     * `kind`: 'question' (pregunta al azar) o 'stop' (resultado de una partida); sin él, un mensaje normal.
     */
    async post(lang, { authorId, name, text, clientId, kind }) {
      const room = rooms.get(lang);
      await load(room);
      const repeated = room.messages.find((message) => message.authorId === authorId && message.clientId === clientId);
      if (repeated) return toPublic(repeated);
      // Siempre después del último, aunque el reloj retroceda.
      const at = Math.max(now(), (room.messages.at(-1)?.at || 0) + 1);
      const message = { id: randomUUID(), authorId, name, text, at, clientId, ...(kind ? { kind } : {}) };
      room.messages = [...room.messages, message].slice(-MAX_MESSAGES);
      save(room);
      emit(room, 'message', toPublic(message));
      return toPublic(message);
    },

    /** Publica en el grupo una pregunta al azar en su idioma, evitando las últimas que salieron. */
    async ask(lang, { authorId, name, clientId }) {
      const room = rooms.get(lang);
      await load(room);
      const recent = room.messages.filter((message) => message.kind === 'question').slice(-QUESTIONS_BEFORE_REPEAT).map((message) => message.text);
      const options = CONVERSATION_QUESTIONS[lang].filter((question) => !recent.includes(question));
      return api.post(lang, { authorId, name, clientId, kind: 'question', text: options[Math.floor(random() * options.length)] });
    },

    /** Borra un mensaje: solo su autor o el administrador. Devuelve null si no existe. */
    async remove(lang, id, { authorId, isAdmin = false }) {
      const room = rooms.get(lang);
      await load(room);
      const message = room.messages.find((other) => other.id === id);
      if (!message) return null;
      if (!isAdmin && message.authorId !== authorId) return false;
      // Se borra el contenido; queda la marca para que no reaparezca al unir versiones.
      if (!message.deleted) replace(room, { id, at: message.at, deleted: true });
      return true;
    },

    async report(lang, id, reporterId) {
      const room = rooms.get(lang);
      await load(room);
      const message = room.messages.find((other) => other.id === id);
      if (!message) return null;
      const reporters = message.reporters || [];
      if (!isVisible(message) || message.authorId === reporterId || reporters.includes(reporterId)) return { hidden: !isVisible(message) };
      const next = { ...message, reporters: [...reporters, reporterId] };
      if (next.reporters.length >= REPORTS_TO_HIDE) next.hidden = true;
      console.warn(`[Team] Mensaje reportado (${next.reporters.length}/${REPORTS_TO_HIDE}) en ${lang}: id=${id}`);
      replace(room, next);
      return { hidden: Boolean(next.hidden) };
    },

    /** Espera a que se guarde lo pendiente (pruebas). */
    async idle() {
      await Promise.all([...rooms.values()].map((room) => room.saving));
    }
  };
  return api;
}
