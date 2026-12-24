import { useEffect, useRef, useState } from 'react';
import useSpeechInput from '../../hooks/useSpeechInput.js';
import { getSpeechErrorMessage, getSpeechRecognition } from '../../utils/speechRecognition.js';
import { t } from '../../i18n/index.js';

const unsupportedMessage = getSpeechErrorMessage('unsupported');
const LEVEL_MS = 6000;
// Volumen (0-1) a partir del cual se considera que alguien está hablando.
const HEARD_LEVEL = 0.04;

const button = 'rounded-xl bg-indigo-600 py-3 text-sm font-black text-white hover:bg-indigo-500 disabled:opacity-60';

/** Paso 1: ¿llega sonido? Suelta el micrófono al terminar: el celular no lo comparte con el paso 2. */
function useMicrophoneLevel() {
  const [state, setState] = useState({ status: 'idle', level: 0, error: '' });
  const cleanupRef = useRef(null);
  const runRef = useRef(0);

  useEffect(() => () => {
    runRef.current += 1;
    cleanupRef.current?.();
  }, []);

  async function start() {
    const run = runRef.current + 1;
    runRef.current = run;
    setState({ status: 'starting', level: 0, error: '' });
    let stream = null;
    let context = null;
    let timer;
    const cleanup = () => {
      clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
      context?.close().catch(() => {});
      cleanupRef.current = null;
    };
    try {
      // Se crea antes de esperar el permiso: iOS exige que sea durante el toque.
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      context = new AudioContext();
      context.resume().catch(() => {});
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (runRef.current !== run) {
        cleanup();
        return;
      }
      cleanupRef.current = cleanup;
      const analyser = context.createAnalyser();
      // Unos 85 ms: cubre todo el tiempo entre dos lecturas, sin perder sonidos cortos.
      analyser.fftSize = 4096;
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      const startedAt = Date.now();
      let loud = 0;
      setState({ status: 'listening', level: 0, error: '' });
      timer = setInterval(() => {
        analyser.getByteTimeDomainData(samples);
        const level = samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample - 128) / 128), 0);
        if (level >= HEARD_LEVEL) loud += 1;
        if (loud >= 4) {
          cleanup();
          setState({ status: 'ok', level: 1, error: '' });
        } else if (Date.now() - startedAt > LEVEL_MS) {
          cleanup();
          setState({ status: 'idle', level: 0, error: t('El micrófono está permitido, pero no llega sonido. Sube la voz, quita la funda o los audífonos Bluetooth y repite.') });
        } else {
          setState({ status: 'listening', level, error: '' });
        }
      }, 80);
    } catch (error) {
      cleanup();
      if (runRef.current !== run) return;
      const code = error?.name === 'NotAllowedError' ? 'not-allowed' : 'audio-capture';
      setState({ status: 'idle', level: 0, error: t(getSpeechErrorMessage(code)) });
    }
  }

  return { ...state, start };
}

/**
 * Antes de empezar la prueba (el tiempo aún no corre): comprueba que llega sonido y que el navegador
 * entiende lo que se dice. Si no, se puede hacer la prueba sin preguntas de hablar.
 */
export default function MicrophoneCheck({ speechLang, languageName, onStart, onBack }) {
  const [heard, setHeard] = useState('');
  const sound = useMicrophoneLevel();
  const speech = useSpeechInput({ lang: speechLang, onResult: ([text]) => setHeard(text) });
  const supported = Boolean(getSpeechRecognition());
  const busy = speech.status !== 'idle';

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <div>
        <h3 className="text-sm font-black text-white">🎙️ {t('Probemos tu micrófono')}</h3>
        <p className="mt-1 text-xs text-slate-400">{t('La prueba tiene preguntas para responder hablando. El tiempo no empieza hasta que pulses “Comenzar prueba”.')}</p>
      </div>

      {supported ? (
        <>
          <div className="flex flex-col gap-2">
            <p className="text-xs font-bold text-slate-200">{sound.status === 'ok' ? '✅' : '1.'} {t('¿Llega sonido?')}</p>
            <div className="h-3 overflow-hidden rounded-full bg-slate-800" aria-hidden="true">
              <div className="h-full bg-emerald-400 transition-all" style={{ width: `${Math.min(100, Math.round(sound.level * 250))}%` }} />
            </div>
            <button type="button" onClick={sound.start} disabled={busy || sound.status === 'starting' || sound.status === 'listening'} className={button}>
              {sound.status === 'listening' ? t('Di algo: la barra debe moverse') : sound.status === 'ok' ? t('Repetir') : t('Probar el sonido')}
            </button>
            {sound.error && <p role="alert" className="text-xs text-rose-300">{sound.error}</p>}
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-xs font-bold text-slate-200">{heard ? '✅' : '2.'} {t('¿Entiende lo que dices? Di cualquier palabra en este idioma: {language}', { language: languageName })}</p>
            <button
              type="button"
              onClick={speech.status === 'listening' ? speech.stop : speech.start}
              disabled={speech.status === 'starting' || sound.status === 'starting' || sound.status === 'listening'}
              className={button}
            >
              🎙️ {speech.status === 'listening' ? t('Escuchando…') : speech.status === 'starting' ? t('Preparando…') : t(heard ? 'Repetir' : 'Hablar')}
            </button>
            {(speech.partial || heard) && <p role="status" className="text-xs text-emerald-300">{t('Entendí: “{text}”', { text: speech.partial || heard })}</p>}
            {speech.error && <p role="alert" className="text-xs text-rose-300">{speech.error}</p>}
          </div>
        </>
      ) : (
        <p role="alert" className="text-xs text-rose-300">{t(unsupportedMessage)}</p>
      )}

      <button type="button" onClick={() => onStart(true)} disabled={!heard || busy} className="rounded-xl bg-amber-400 py-3 text-sm font-black text-black disabled:opacity-50">
        {t('Comenzar prueba')}
      </button>
      <button type="button" onClick={() => onStart(false)} disabled={busy} className="rounded-xl border border-slate-700 py-2.5 text-xs font-bold text-slate-200 hover:bg-slate-800">
        {t('Comenzar sin preguntas de hablar')}
      </button>
      <button type="button" onClick={onBack} className="text-xs font-bold text-slate-400 hover:text-white">{t('Cancelar')}</button>
    </section>
  );
}
