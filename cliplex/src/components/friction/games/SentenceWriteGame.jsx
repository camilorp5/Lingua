import { useEffect, useMemo, useRef, useState } from 'react';
import GameShell, { GameOver, gameButton, gameSecondaryButton } from './GameShell.jsx';
import { LANGUAGES } from '../../../config/languages.js';
import { reviewSentence } from '../../../services/apiClient.js';
import { t, tk } from '../../../i18n/index.js';

const ROUNDS = 5;
const MAX_LENGTH = 300;
const VERDICTS = {
  natural: { icon: '✅', label: tk('Suena natural'), style: 'border-emerald-400/50 bg-emerald-500/10 text-emerald-200' },
  understandable: { icon: '🙂', label: tk('Se entiende, pero un nativo lo diría distinto'), style: 'border-sky-400/50 bg-sky-500/10 text-sky-200' },
  unnatural: { icon: '🤔', label: tk('Suena raro'), style: 'border-amber-400/50 bg-amber-500/10 text-amber-200' },
  wrong: { icon: '❌', label: tk('Hay que corregirla'), style: 'border-rose-400/50 bg-rose-500/10 text-rose-200' }
};

function getSpeechRecognition() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function sameSentence(left, right) {
  const clean = (value) => String(value || '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return clean(left) === clean(right);
}

/**
 * Tu frase: escribe (o dicta) una frase completa con la palabra. La IA dice si es correcta, si
 * suena natural y cómo lo diría un nativo; se puede escuchar cada versión.
 */
export default function SentenceWriteGame({ entries, lang, uiLang = 'es', onResult, onBack, onPlaySentence, onPlayWord }) {
  const rounds = useMemo(() => entries.slice(0, ROUNDS), [entries]);
  const [round, setRound] = useState(0);
  const [sentence, setSentence] = useState('');
  const [review, setReview] = useState(null);
  const [status, setStatus] = useState('idle'); // idle | reviewing | error
  const [error, setError] = useState('');
  const [listening, setListening] = useState(false);
  const [showMeaning, setShowMeaning] = useState(false);
  const [good, setGood] = useState(0);
  const recognitionRef = useRef(null);
  const entry = rounds[round];
  const finished = round >= rounds.length;
  const canDictate = Boolean(getSpeechRecognition());

  useEffect(() => () => recognitionRef.current?.abort?.(), []);

  function dictate() {
    const SpeechRecognition = getSpeechRecognition();
    if (!SpeechRecognition) return;
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = LANGUAGES.find((language) => language.code === lang)?.speechLang || 'en-US';
    recognition.interimResults = true;
    recognition.continuous = false;
    const base = sentence.trim();
    recognition.onstart = () => {
      setListening(true);
      setError('');
    };
    recognition.onresult = (event) => {
      const spoken = [...event.results].map((result) => result[0].transcript).join(' ').trim();
      setSentence(`${base ? `${base} ` : ''}${spoken}`.slice(0, MAX_LENGTH));
    };
    recognition.onerror = (event) => {
      if (event.error !== 'aborted' && event.error !== 'no-speech') {
        setError(event.error === 'not-allowed' ? t('Permite el micrófono para dictar.') : t('No se pudo usar el micrófono.'));
      }
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    recognition.start();
  }

  async function check() {
    if (!sentence.trim() || status === 'reviewing') return;
    recognitionRef.current?.stop();
    setStatus('reviewing');
    setError('');
    try {
      const result = await reviewSentence({ word: entry.word, sentence: sentence.trim(), lang, uiLang });
      setReview(result);
      setStatus('idle');
      const ok = result.usesWord && (result.verdict === 'natural' || result.verdict === 'understandable');
      if (ok) setGood((value) => value + 1);
      onResult?.(entry.key, ok);
    } catch (requestError) {
      setStatus('error');
      setError(requestError.status === 429
        ? t('Has revisado muchas frases seguidas. Espera un poco y vuelve a intentarlo.')
        : t('No se pudo revisar la frase. Inténtalo otra vez.'));
    }
  }

  function retry() {
    setReview(null);
  }

  function next() {
    setRound((value) => value + 1);
    setSentence('');
    setReview(null);
    setStatus('idle');
    setError('');
    setShowMeaning(false);
  }

  function restart() {
    setRound(0);
    setSentence('');
    setReview(null);
    setStatus('idle');
    setError('');
    setShowMeaning(false);
    setGood(0);
  }

  const verdict = review ? VERDICTS[review.verdict] || VERDICTS.understandable : null;
  const corrected = review && !sameSentence(review.corrected, sentence) ? review.corrected : '';

  return (
    <GameShell icon="✍️" title={t('Tu frase')} subtitle={finished ? t('Partida terminada') : t('Palabra {n} de {total}', { n: round + 1, total: rounds.length })} onBack={onBack} onRestart={restart}>
      {finished ? (
        <GameOver title={t('{score} de {total} frases bien usadas', { score: good, total: rounds.length })} onRestart={restart} onBack={onBack} />
      ) : (
        <section className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4">
          <div className="flex items-center gap-2">
            <p className="flex-1 text-2xl font-black text-white">{entry.word}</p>
            {onPlayWord && <button type="button" onClick={() => onPlayWord(entry.word)} className={gameSecondaryButton} aria-label={t('Escuchar la palabra')}>🔊</button>}
          </div>
          {entry.meaning && (
            showMeaning
              ? <p className="text-xs text-slate-400">{entry.meaning}</p>
              : <button type="button" onClick={() => setShowMeaning(true)} className="self-start text-[11px] font-bold text-indigo-300">{t('Ver significado')}</button>
          )}
          <p className="text-xs text-slate-400">{t('Escribe o dicta una frase completa que usarías de verdad con esta palabra.')}</p>

          <div className="relative">
            <textarea
              value={sentence}
              onChange={(event) => setSentence(event.target.value.slice(0, MAX_LENGTH))}
              disabled={Boolean(review) || status === 'reviewing'}
              rows={3}
              placeholder={t('Tu frase…')}
              spellCheck={false}
              className="w-full resize-none rounded-xl border border-slate-700 bg-slate-950 p-3 pr-12 text-base text-white outline-none focus:border-amber-400 disabled:opacity-70"
            />
            {canDictate && !review && (
              <button
                type="button"
                onClick={dictate}
                aria-label={listening ? t('Parar de dictar') : t('Dictar la frase')}
                className={`absolute bottom-3 right-2 flex h-9 w-9 items-center justify-center rounded-full text-lg ${listening ? 'animate-pulse bg-rose-500 text-white' : 'bg-slate-800 text-slate-200'}`}
              >
                🎙️
              </button>
            )}
          </div>
          {listening && <p className="text-xs font-bold text-rose-300">{t('Escuchando… habla en el idioma que aprendes.')}</p>}
          {error && <p className="text-xs text-rose-300">{error}</p>}

          {review ? (
            <div className="flex flex-col gap-2">
              <div className={`rounded-xl border p-3 ${verdict.style}`}>
                <p className="text-sm font-black">{verdict.icon} {t(verdict.label)}</p>
                {!review.usesWord && <p className="mt-1 text-xs font-bold">{t('No usaste «{word}».', { word: entry.word })}</p>}
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/30">
                  <div className="h-full rounded-full bg-current" style={{ width: `${review.score}%` }} />
                </div>
                <p className="mt-2 text-sm text-slate-100">{review.feedback}</p>
              </div>
              {corrected && (
                <SentenceLine label={t('Corregida')} text={corrected} onPlay={onPlaySentence} />
              )}
              {review.alternatives.map((alternative) => (
                <SentenceLine key={alternative} label={t('Como lo diría un nativo')} text={alternative} onPlay={onPlaySentence} />
              ))}
              <div className="flex gap-2">
                <button type="button" onClick={retry} className={gameSecondaryButton}>{t('Intentar otra')}</button>
                <button type="button" onClick={next} className={`${gameButton} flex-1`}>
                  {round + 1 < rounds.length ? t('Siguiente palabra →') : t('Ver resultado')}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={check} disabled={!sentence.trim() || status === 'reviewing'} className={gameButton}>
              {status === 'reviewing' ? t('Revisando…') : `✨ ${t('Revisar con IA')}`}
            </button>
          )}
        </section>
      )}
    </GameShell>
  );
}

function SentenceLine({ label, text, onPlay }) {
  return (
    <div className="flex items-start gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3">
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-black uppercase tracking-wide text-indigo-300">{label}</p>
        <p className="mt-0.5 text-sm text-white">{text}</p>
      </div>
      {onPlay && <button type="button" onClick={() => onPlay(text)} className={gameSecondaryButton} aria-label={t('Escuchar: {text}', { text })}>🔊</button>}
    </div>
  );
}
