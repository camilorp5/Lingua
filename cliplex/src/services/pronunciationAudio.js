// Reproduce el audio de pronunciación local de una palabra (servido por el backend desde
// server/audio/pronunciations/<idioma>/<palabra>.<ext>). Si no existe, quien llama usa la
// voz del navegador como respaldo.
import { API_BASE_URL } from '../config/api.js';
import { normalizePronunciationKey } from '../../shared/pronunciationKey.js';

// Si el audio no empieza a sonar en este tiempo (servidor dormido, red lenta), se usa la voz del navegador.
const START_TIMEOUT_MS = 2500;
// La lista de palabras con audio se vuelve a pedir pasado este tiempo, por si se añadieron audios.
const MANIFEST_TTL_MS = 5 * 60 * 1000;

// lang -> { words: Set | null, loadedAt, promise }
const manifests = new Map();
// `${lang}:${clave}` de audios que fallaron en esta sesión (no se vuelven a intentar).
const failedKeys = new Set();
let currentAudio = null;
let playbackId = 0;

export function getPronunciationUrl(word, lang) {
  return `${API_BASE_URL}/api/pronunciations/${encodeURIComponent(lang)}/${encodeURIComponent(word.trim())}`;
}

/**
 * Pide (en segundo plano) la lista de palabras con audio de un idioma. Con ella, las palabras
 * sin audio pasan directo a la voz del navegador sin esperar un 404. Si falla, no pasa nada:
 * se intenta reproducir el audio igualmente.
 */
export function preloadPronunciations(lang) {
  if (!lang) return;
  const current = manifests.get(lang);
  if (current?.promise || (current?.words && Date.now() - current.loadedAt < MANIFEST_TTL_MS)) return;

  const entry = { words: current?.words || null, loadedAt: current?.loadedAt || 0, promise: null };
  entry.promise = fetch(`${API_BASE_URL}/api/pronunciations/${encodeURIComponent(lang)}`)
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (Array.isArray(data?.words)) {
        entry.words = new Set(data.words);
        entry.loadedAt = Date.now();
      }
    })
    .catch(() => {})
    .finally(() => {
      entry.promise = null;
    });
  manifests.set(lang, entry);
}

/** false solo si se sabe que no hay audio local (lista cargada o intento fallido en esta sesión). */
function mayHaveLocalAudio(word, lang) {
  const key = normalizePronunciationKey(word);
  if (!key || failedKeys.has(`${lang}:${key}`)) return false;
  const manifest = manifests.get(lang);
  preloadPronunciations(lang);
  return manifest?.words ? manifest.words.has(key) : true;
}

export function stopPronunciation() {
  playbackId += 1;
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.removeAttribute('src');
    currentAudio.load();
    currentAudio = null;
  }
}

/**
 * Intenta reproducir el audio local. Resuelve:
 * - 'played'    : el audio sonó (onEnd se llama al terminar o si falla a mitad).
 * - 'missing'   : no hay audio o no se pudo reproducir → usar la voz del navegador.
 * - 'cancelled' : otra reproducción lo reemplazó → no hacer nada.
 * `audio.play()` se llama de inmediato (dentro del toque del usuario) para que los navegadores
 * móviles no lo bloqueen.
 */
export function playLocalPronunciation(word, lang, { onStart, onEnd } = {}) {
  stopPronunciation();
  if (typeof word !== 'string' || !mayHaveLocalAudio(word, lang)) return Promise.resolve('missing');

  const id = playbackId;
  const key = `${lang}:${normalizePronunciationKey(word)}`;
  const audio = new Audio(getPronunciationUrl(word, lang));
  audio.preload = 'auto';
  currentAudio = audio;

  return new Promise((resolve) => {
    let settled = false;
    let started = false;
    const isCurrent = () => id === playbackId && currentAudio === audio;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (result !== 'played' && currentAudio === audio) {
        audio.pause();
        currentAudio = null;
      }
      resolve(result);
    };
    const timeout = setTimeout(() => finish(isCurrent() ? 'missing' : 'cancelled'), START_TIMEOUT_MS);

    audio.addEventListener('playing', () => {
      if (!isCurrent()) return finish('cancelled');
      started = true;
      onStart?.();
      finish('played');
    }, { once: true });
    audio.addEventListener('ended', () => {
      if (currentAudio === audio) currentAudio = null;
      onEnd?.();
    }, { once: true });
    audio.addEventListener('error', () => {
      if (started) {
        // Falló a mitad de la reproducción (si se detuvo a propósito, ya no es el audio actual).
        if (currentAudio === audio) {
          currentAudio = null;
          onEnd?.();
        }
        return;
      }
      if (!isCurrent()) return finish('cancelled');
      // 404 o formato no soportado: no se vuelve a intentar en esta sesión.
      if (audio.error) failedKeys.add(key);
      finish('missing');
    }, { once: true });

    audio.play().catch((error) => {
      // AbortError: se detuvo para reproducir otra cosa.
      if (error?.name === 'AbortError') return finish('cancelled');
      finish(isCurrent() ? 'missing' : 'cancelled');
    });
  });
}
