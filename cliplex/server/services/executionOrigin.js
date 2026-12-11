// Origen de cada ejecución (petición HTTP, tarea en segundo plano o script), para saber en los
// logs QUIÉN disparó una búsqueda y POR QUÉ. Usa AsyncLocalStorage: el contexto viaja solo por
// todas las funciones asíncronas de esa ejecución, sin pasarlo de mano en mano.
//
// Con installOriginLogPrefix(), cada console.log/info/warn/error dentro de un contexto sale con
// una etiqueta: [origen=http:GET /api/clips cliente=feed-inicio motivo=sin-entrada id=3fa91c]
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { basename } from 'node:path';

const storage = new AsyncLocalStorage();

// Valor de la cabecera X-Lingua-Origin: corto y sin caracteres raros (va a los logs).
const CLIENT_ORIGIN_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

export function sanitizeClientOrigin(value) {
  const origin = String(value || '').trim().toLowerCase();
  return CLIENT_ORIGIN_PATTERN.test(origin) ? origin : '';
}

/** Ejecuta `fn` con un contexto de origen nuevo: { origen, cliente?, motivo? } + id. */
export function runWithOrigin(context, fn) {
  return storage.run({ id: randomBytes(3).toString('hex'), ...context }, fn);
}

export function getOrigin() {
  return storage.getStore() || null;
}

/** Anota por qué esta ejecución hace lo que hace (p. ej. 'sin-entrada', 'parcial'). */
export function setOriginReason(motivo) {
  const context = storage.getStore();
  if (context) context.motivo = motivo;
}

export function formatOrigin(context = getOrigin()) {
  if (!context) return '';
  const parts = [`origen=${context.origen || 'desconocido'}`];
  if (context.cliente) parts.push(`cliente=${context.cliente}`);
  if (context.motivo) parts.push(`motivo=${context.motivo}`);
  parts.push(`id=${context.id}`);
  return `[${parts.join(' ')}]`;
}

/** Origen por defecto fuera del servidor: `script:warmCache` para `node server/scripts/warmCache.js`. */
export function getScriptOrigin(argv = process.argv) {
  return `script:${basename(argv[1] || 'desconocido').replace(/\.[cm]?js$/, '')}`;
}

/** Ejecuta `fn` en el contexto actual o, si no hay ninguno (scripts), en uno de script. */
export function withDefaultOrigin(fn) {
  return getOrigin() ? fn() : runWithOrigin({ origen: getScriptOrigin(), motivo: 'script' }, fn);
}

const INSTALLED = Symbol('originLogPrefix');

/** Antepone la etiqueta de origen a los logs emitidos dentro de un contexto. Idempotente. */
export function installOriginLogPrefix(target = console) {
  if (target[INSTALLED]) return;
  target[INSTALLED] = true;
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
    const original = target[method].bind(target);
    target[method] = (...args) => {
      const tag = formatOrigin();
      return tag ? original(tag, ...args) : original(...args);
    };
  }
}
