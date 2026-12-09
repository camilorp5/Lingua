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

/**
 * Traducción de las líneas de un clip al idioma `to` (una por línea). Solo se pide cuando
 * `active` es true. Devuelve { translations, status }: 'idle' | 'loading' | 'ready' | 'error'.
 */
export function useLineTranslations({ active, lines, from, to }) {
  const [result, setResult] = useState({ key: null, translations: null, failed: false });
  const texts = active && from && to && from !== to ? lines.map((line) => line.text) : null;
  const key = texts?.length ? `${from}:${to}:${texts.join('\n')}` : null;

  useEffect(() => {
    if (!key) return undefined;
    let cancelled = false;
    const [keyFrom, keyTo, ...rest] = key.split(':');
    fetchLineTranslations({ lines: rest.join(':').split('\n'), from: keyFrom, to: keyTo })
      .then((translations) => {
        if (!cancelled) setResult({ key, translations, failed: false });
      })
      .catch((error) => {
        console.warn('[Lingua] No se pudieron traducir los subtítulos:', error.message);
        if (!cancelled) setResult({ key, translations: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  if (!key) return EMPTY;
  if (result.key !== key) return { translations: null, status: 'loading' };
  return { translations: result.translations, status: result.failed ? 'error' : 'ready' };
}
