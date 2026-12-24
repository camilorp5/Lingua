import { useEffect, useRef, useState } from 'react';
import { getSpeechErrorMessage, listenOnce } from '../utils/speechRecognition.js';
import { t } from '../i18n/index.js';

/** Botón de hablar: `status` es idle | starting | listening. `onResult(alternativas)` al entender algo. */
export default function useSpeechInput({ lang, onResult }) {
  const [status, setStatus] = useState('idle');
  const [partial, setPartial] = useState('');
  const [error, setError] = useState('');
  const sessionRef = useRef(null);

  useEffect(() => () => sessionRef.current?.abort(), []);

  function start() {
    // La voz sintética sonando haría que el micrófono se oyera a sí mismo.
    window.speechSynthesis?.cancel();
    sessionRef.current?.abort();
    setError('');
    setPartial('');
    setStatus('starting');
    sessionRef.current = listenOnce({
      lang,
      onStart: () => setStatus('listening'),
      onText: setPartial,
      onEnd: ({ alternatives, error: code }) => {
        setStatus('idle');
        setPartial('');
        if (alternatives.length) {
          onResult(alternatives);
          return;
        }
        const message = getSpeechErrorMessage(code);
        setError(message ? t(message) : t('No se pudo escuchar ({error}).', { error: code }));
      }
    });
  }

  return { status, partial, error, start, stop: () => sessionRef.current?.stop() };
}
