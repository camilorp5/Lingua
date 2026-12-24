// Reconocimiento de voz pensado para celulares.
//
// En Chrome para Android y en Safari, al decir una sola palabra es frecuente que solo llegue el texto
// provisional y que el reconocedor se cierre sin resultado final ni error, o que no se cierre nunca.
// Por eso aquí se aceptan los provisionales, se detiene tras un silencio y siempre hay una respuesta.
import { tk } from '../i18n/index.js';

const SILENCE_MS = 1800; // tras el último texto
const MAX_LISTEN_MS = 10000;
const CLOSE_MS = 2500; // margen para que se cierre después de pedírselo

const MESSAGES = {
  unsupported: tk('Tu navegador no reconoce voz.'),
  'no-speech': tk('No se oyó ninguna palabra. Espera a que diga “Escuchando…”, acércate al micrófono y habla.'),
  'not-allowed': tk('El micrófono está bloqueado. Permítelo en los ajustes del navegador para esta página y vuelve a intentarlo.'),
  'service-not-allowed': tk('Este navegador no permite reconocer voz. En iPhone activa Siri y Dictado y abre la app en Safari; en Android ábrela en Chrome.'),
  'audio-capture': tk('No se encontró un micrófono, o lo está usando otra app (una llamada, una grabación…). Ciérrala y repite.'),
  network: tk('El reconocimiento de voz necesita internet y no se pudo conectar. Si tienes conexión, prueba con Chrome o Safari.'),
  'language-not-supported': tk('Tu celular no puede reconocer voz en este idioma.')
};
MESSAGES['bad-grammar'] = MESSAGES['language-not-supported'];

/** Texto (sin traducir) que explica un fallo, o null si es un código desconocido. */
export const getSpeechErrorMessage = (code) => MESSAGES[code] || null;

export function getSpeechRecognition() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

/** Alternativas de lo dicho, la más probable primero. Une los trozos en que llegue partido. */
export function readAlternatives(results) {
  const list = Array.from(results || []);
  const most = Math.max(0, ...list.map((result) => result.length));
  const texts = Array.from({ length: most }, (_, index) => (
    list.map((result) => (result[index] || result[0])?.transcript || '').join(' ').replace(/\s+/g, ' ').trim()
  ));
  return [...new Set(texts.filter(Boolean))];
}

/**
 * Escucha una vez. `onStart`: ya se puede hablar; `onText(texto)`: lo que va entendiendo.
 * `onEnd({ alternatives, error })` se llama siempre una sola vez, salvo si se cancela con `abort()`.
 * Hay que llamarla directamente desde un toque del usuario. Devuelve { stop, abort }.
 */
export function listenOnce({ lang, onStart, onText, onEnd, Recognition = getSpeechRecognition() }) {
  let settled = false;
  let error = null;
  let alternatives = [];
  let silenceTimer;
  let limitTimer;
  let closeTimer;
  let recognition = null;

  function settle(notify = true) {
    if (settled) return;
    settled = true;
    [silenceTimer, limitTimer, closeTimer].forEach(clearTimeout);
    if (notify) onEnd({ alternatives, error: alternatives.length ? null : error || 'no-speech' });
  }
  function stop() {
    if (settled) return;
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      try { recognition?.abort(); } catch { /* ya estaba cerrado */ }
      settle();
    }, CLOSE_MS);
    try { recognition?.stop(); } catch { /* ya estaba cerrado */ }
  }
  function abort() {
    settle(false);
    try { recognition?.abort(); } catch { /* ya estaba cerrado */ }
  }

  if (!Recognition) {
    error = 'unsupported';
    settle();
    return { stop, abort };
  }
  try {
    recognition = new Recognition();
    recognition.lang = lang;
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 3;
    recognition.onstart = () => {
      if (settled) return;
      limitTimer = setTimeout(stop, MAX_LISTEN_MS);
      onStart?.();
    };
    recognition.onresult = (event) => {
      if (settled) return;
      const heard = readAlternatives(event.results);
      // Android a veces manda un resultado final vacío: se conserva lo último que se entendió.
      if (!heard.length) return;
      alternatives = heard;
      onText?.(heard[0]);
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(stop, SILENCE_MS);
    };
    recognition.onerror = (event) => {
      if (settled) return;
      error = event.error || 'unknown';
      // Normalmente llega `onend` después; si no, se cierra igual.
      clearTimeout(closeTimer);
      closeTimer = setTimeout(settle, CLOSE_MS);
    };
    recognition.onend = () => settle();
    recognition.start();
  } catch (startError) {
    error = startError?.name === 'NotAllowedError' ? 'not-allowed' : 'unknown';
    settle();
  }
  return { stop, abort };
}
