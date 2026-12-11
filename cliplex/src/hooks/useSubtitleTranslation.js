import { useEffect, useState, useSyncExternalStore } from 'react';
import { fetchLineTranslations } from '../services/apiClient.js';

// Interruptor "traducir subtítulos", compartido por todos los reels y recordado en este navegador.
const STORAGE_KEY = 'clipLex_subtitle_translation';
const listeners = new Set();
let enabled = null;

function isEnabled() {
  if (enabled === null) {
    try {
      enabled = localStorage.getItem(STORAGE_KEY) === 'on';
    } catch {
      enabled = false;
    }
  }
  return enabled;
}

function setEnabled(next) {
  if (Boolean(next) === isEnabled()) return;
  enabled = Boolean(next);
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Sin almacenamiento: el cambio vale hasta recargar la página.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** [activado, cambiar]: si se muestran los subtítulos traducidos bajo los originales. */
export function useSubtitleTranslationToggle() {
  return [useSyncExternalStore(subscribe, isEnabled, () => false), setEnabled];
}

const EMPTY = { translations: null, status: 'idle' };
// Errores pasajeros (cuota de Groq, servidor ocupado o reiniciándose): se reintenta con espera creciente.
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const RETRY_DELAYS_MS = [4_000, 15_000, 45_000];
const MAX_RETRY_WAIT_MS = 90_000;

function getRetryDelay(error, attempt) {
  if (attempt >= RETRY_DELAYS_MS.length) return null;
  // Sin status es un fallo de red: también se reintenta.
  if (error?.status && !RETRYABLE_STATUSES.has(error.status)) return null;
  const suggested = error?.retryAfterMs;
  if (suggested > MAX_RETRY_WAIT_MS) return null;
  return Math.max(RETRY_DELAYS_MS[attempt], suggested || 0);
}

/**
 * Traducción de las líneas de un clip al idioma `to` (una por línea; "" si una línea no se pudo
 * traducir). Solo se pide cuando `active` es true. Devuelve { translations, status }:
 * 'idle' | 'loading' | 'ready' | 'error'.
 */
export function useLineTranslations({ active, lines, from, to }) {
  const [result, setResult] = useState({ key: null, translations: null, failed: false });
  const [retry, setRetry] = useState({ key: null, attempt: 0 });
  const texts = active && from && to && from !== to ? lines.map((line) => line.text) : null;
  const key = texts?.length ? `${from}:${to}:${texts.join('\n')}` : null;
  const attempt = retry.key === key ? retry.attempt : 0;

  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    let timer;
    const [keyFrom, keyTo, ...rest] = key.split(':');
    fetchLineTranslations({ lines: rest.join(':').split('\n'), from: keyFrom, to: keyTo })
      .then((translations) => {
        if (!cancelled) setResult({ key, translations, failed: false });
      })
      .catch((error) => {
        if (cancelled) return;
        const wait = getRetryDelay(error, attempt);
        if (wait !== null) {
          // Sigue en "Traduciendo…" mientras espera el reintento (solo si el clip sigue activo).
          timer = setTimeout(() => setRetry({ key, attempt: attempt + 1 }), wait);
          return;
        }
        console.warn('[Lingua] No se pudieron traducir los subtítulos:', error.message);
        setResult({ key, translations: null, failed: true });
      });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, attempt]);

  if (!key) return EMPTY;
  if (result.key !== key) return { translations: null, status: 'loading' };
  return { translations: result.translations, status: result.failed ? 'error' : 'ready' };
}
