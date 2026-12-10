// Límites de uso por IP, en memoria (sin dependencias). Protegen lo que cuesta cuota o dinero
// (búsquedas de YouTube, Groq) y lo que afecta a todos (prohibir videos, reportes).
//
// Ventana fija por clave: cada IP tiene `max` unidades cada `windowMs`. Al reiniciar el servidor
// los contadores empiezan de cero, lo cual es aceptable para frenar abusos.

const SWEEP_EVERY = 500; // limpia entradas caducadas cada N consumos

export function createRateLimiter({ name, windowMs, max, now = () => Date.now() }) {
  const buckets = new Map(); // key -> { used, resetAt }
  let operations = 0;

  function sweep(time) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= time) buckets.delete(key);
    }
  }

  /**
   * Intenta gastar `units` para la clave. Devuelve { allowed, remaining, retryAfterMs }.
   * Si no hay saldo suficiente no se gasta nada.
   */
  function consume(key, units = 1) {
    const time = now();
    operations += 1;
    if (operations % SWEEP_EVERY === 0) sweep(time);

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= time) {
      bucket = { used: 0, resetAt: time + windowMs };
      buckets.set(key, bucket);
    }
    const retryAfterMs = Math.max(0, bucket.resetAt - time);
    if (bucket.used + units > max) {
      return { allowed: false, remaining: Math.max(0, max - bucket.used), retryAfterMs };
    }
    bucket.used += units;
    return { allowed: true, remaining: max - bucket.used, retryAfterMs };
  }

  /** Middleware de Express: una unidad por petición. */
  function middleware(req, res, next) {
    const result = consume(getClientKey(req));
    if (result.allowed) return next();
    return sendRateLimited(res, result, name);
  }

  return { name, consume, middleware, reset: () => buckets.clear() };
}

/** IP del cliente (con `trust proxy` configurado, Express la toma de X-Forwarded-For). */
export function getClientKey(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function sendRateLimited(res, { retryAfterMs }, name = '') {
  const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  res.set('Retry-After', String(seconds));
  if (name) console.warn(`[Seguridad] Límite "${name}" alcanzado; reintento en ${seconds}s.`);
  return res.status(429).json({
    error: `Demasiadas peticiones. Vuelve a intentarlo en ${seconds < 120 ? `${seconds} segundos` : `${Math.ceil(seconds / 60)} minutos`}.`
  });
}
