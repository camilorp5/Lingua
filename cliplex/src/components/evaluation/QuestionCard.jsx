import { useEffect, useRef, useState } from 'react';
import { OPTION_LETTERS, QUESTION_TYPE_LABELS } from '../../utils/weeklyEvaluation.js';
import { t } from '../../i18n/index.js';
import T from '../../i18n/T.jsx';

const inputClass = 'w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white focus:border-amber-400 focus:outline-none';

function OptionList({ options, value, onChange }) {
  return (
    <div className="flex flex-col gap-2">
      {options.map((option, index) => (
        <button
          key={`${index}-${option}`}
          type="button"
          onClick={() => onChange(index)}
          aria-pressed={value === index}
          className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left text-sm transition-colors ${
            value === index
              ? 'border-amber-400 bg-amber-400/10 text-white'
              : 'border-slate-700 bg-slate-950 text-slate-200 hover:border-slate-500'
          }`}
        >
          <span className="font-black text-amber-400">{OPTION_LETTERS[index]}</span>
          <span className="break-words">{option}</span>
        </button>
      ))}
    </div>
  );
}

function TextAnswer({ value, onChange, placeholder }) {
  return (
    <input
      value={value || ''}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      className={inputClass}
    />
  );
}

/** Escribir la palabra: la corrección es exacta (tildes incluidas). */
function StrictTextAnswer(props) {
  return (
    <div className="flex flex-col gap-1">
      <TextAnswer {...props} />
      <p className="text-[11px] text-slate-500">{t('Se corrige exacta: las tildes y cada letra cuentan.')}</p>
    </div>
  );
}

function SpeakingAnswer({ question, value, onChange, speechLang }) {
  const [isListening, setIsListening] = useState(false);
  const [error, setError] = useState('');
  const recognitionRef = useRef(null);

  useEffect(() => () => recognitionRef.current?.abort?.(), []);

  function listen() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setError(t('Tu navegador no reconoce voz.'));
      return;
    }
    recognitionRef.current?.abort?.();
    const recognition = new SpeechRecognition();
    recognitionRef.current = recognition;
    recognition.lang = speechLang;
    recognition.interimResults = false;
    recognition.maxAlternatives = 3;
    recognition.onstart = () => {
      setError('');
      setIsListening(true);
    };
    recognition.onend = () => setIsListening(false);
    recognition.onerror = (event) => {
      setIsListening(false);
      setError(t('No se pudo escuchar ({error}).', { error: event.error }));
    };
    recognition.onresult = (event) => {
      // Se guardan todas las alternativas: basta con que una contenga la palabra.
      const alternatives = [...event.results[0]].map((result) => result.transcript);
      onChange(alternatives.join(' | '));
    };
    recognition.start();
  }

  return (
    <div className="flex flex-col gap-2">
      {/* Se muestra el significado, no la palabra: hay que recordarla y decirla. */}
      <p className="text-sm text-slate-300">{t('Di en voz alta la palabra que significa:')}</p>
      <p className="text-base font-semibold text-white">“{question.meaning}”</p>
      <button
        type="button"
        onClick={listen}
        disabled={isListening}
        className="rounded-xl bg-indigo-600 py-2.5 text-sm font-black text-white hover:bg-indigo-500 disabled:opacity-60"
      >
        🎙️ {t(isListening ? 'Escuchando…' : value ? 'Repetir' : 'Hablar')}
      </button>
      {value && <p className="text-xs text-slate-400">{t('Entendí: “{text}”', { text: value.split(' | ')[0] })}</p>}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </div>
  );
}

function MatchingAnswer({ question, value = {}, onChange }) {
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col gap-1.5 rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300">
        {question.meanings.map((meaning, index) => (
          <li key={meaning.key} className="flex gap-2">
            <span className="font-black text-amber-400">{OPTION_LETTERS[index]}</span>
            <span className="break-words">{meaning.text}</span>
          </li>
        ))}
      </ol>
      {question.pairs.map((pair) => (
        <label key={pair.key} className="flex items-center justify-between gap-3 text-sm font-bold text-white">
          <span className="min-w-0 break-words">{pair.word}</span>
          <select
            value={value[pair.key] ?? ''}
            onChange={(event) => onChange({
              ...value,
              [pair.key]: event.target.value === '' ? undefined : Number(event.target.value)
            })}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-white"
          >
            <option value="">—</option>
            {question.meanings.map((meaning, index) => (
              <option key={meaning.key} value={index}>{OPTION_LETTERS[index]}</option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

export default function QuestionCard({ question, value, onChange, onPlayWord, speechLang }) {
  let prompt = null;
  let answer = null;

  switch (question.type) {
    case 'true-false':
      prompt = (
        <p className="text-sm text-slate-300">
          <T k="¿{word} significa “{statement}”?" vars={{ word: <strong className="text-white">{question.word}</strong>, statement: question.statement }} />
        </p>
      );
      answer = (
        <div className="grid grid-cols-2 gap-2">
          {[[true, `✅ ${t('Verdadero')}`], [false, `❌ ${t('Falso')}`]].map(([option, label]) => (
            <button
              key={label}
              type="button"
              onClick={() => onChange(option)}
              aria-pressed={value === option}
              className={`rounded-xl border py-3 text-sm font-bold ${
                value === option ? 'border-amber-400 bg-amber-400/10 text-white' : 'border-slate-700 text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      );
      break;
    case 'multiple-choice':
      prompt = <p className="text-sm text-slate-300"><T k="¿Qué palabra significa “{meaning}”?" vars={{ meaning: <strong className="text-white">{question.meaning}</strong> }} /></p>;
      answer = <OptionList options={question.options} value={value} onChange={onChange} />;
      break;
    case 'reverse-choice':
      prompt = <p className="text-sm text-slate-300"><T k="¿Qué significa {word}?" vars={{ word: <strong className="text-xl text-white">{question.word}</strong> }} /></p>;
      answer = <OptionList options={question.options} value={value} onChange={onChange} />;
      break;
    case 'matching':
      prompt = <p className="text-sm text-slate-300">{t('Empareja cada palabra con su significado.')}</p>;
      answer = <MatchingAnswer question={question} value={value} onChange={onChange} />;
      break;
    case 'listening':
      prompt = (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-slate-300">{t('Escucha la palabra y escríbela.')}</p>
          <button
            type="button"
            onClick={() => onPlayWord(question.word)}
            className="rounded-xl bg-indigo-600 py-3 text-sm font-black text-white hover:bg-indigo-500"
          >
            🔊 {t('Escuchar')}
          </button>
        </div>
      );
      answer = <StrictTextAnswer value={value} onChange={onChange} placeholder={t('Escribe lo que oíste')} />;
      break;
    case 'speaking':
      answer = <SpeakingAnswer question={question} value={value} onChange={onChange} speechLang={speechLang} />;
      break;
    case 'recall':
      prompt = <p className="text-sm text-slate-300"><T k="¿Qué palabra significa “{meaning}”?" vars={{ meaning: <strong className="text-white">{question.meaning}</strong> }} /></p>;
      answer = <StrictTextAnswer value={value} onChange={onChange} placeholder={t('Palabra')} />;
      break;
    case 'translate':
      prompt = <p className="text-sm text-slate-300"><T k="Escribe en el idioma que estudias: “{text}”" vars={{ text: <strong className="text-white">{question.translation}</strong> }} /></p>;
      answer = <StrictTextAnswer value={value} onChange={onChange} placeholder={t('Palabra')} />;
      break;
    case 'correct-usage':
      prompt = <p className="text-sm text-slate-300"><T k="¿En qué frase está bien usada {word}?" vars={{ word: <strong className="text-xl text-white">{question.word}</strong> }} /></p>;
      answer = <OptionList options={question.options} value={value} onChange={onChange} />;
      break;
    case 'fill-blank':
      prompt = (
        <div className="flex flex-col gap-1">
          <p className="text-base font-semibold text-white">“{question.sentence}”</p>
          {question.hint && <p className="text-xs italic text-slate-400">{t('Pista:')} {question.hint}</p>}
        </div>
      );
      answer = <StrictTextAnswer value={value} onChange={onChange} placeholder={t('Palabra que falta')} />;
      break;
    case 'unscramble':
      prompt = (
        <div className="flex flex-col gap-1">
          <p className="text-sm text-slate-300">{t('Ordena las letras para formar la palabra.')}</p>
          <p className="text-2xl font-black uppercase tracking-[0.3em] text-amber-300">{question.letters}</p>
          {question.hint && <p className="text-xs italic text-slate-400">{t('Pista:')} {question.hint}</p>}
        </div>
      );
      answer = <StrictTextAnswer value={value} onChange={onChange} placeholder={t('Palabra')} />;
      break;
    default:
      prompt = <p className="text-sm text-slate-400">{t('Pregunta no disponible.')}</p>;
  }

  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4">
      <span className="text-[10px] font-bold uppercase tracking-widest text-amber-400">
        {QUESTION_TYPE_LABELS[question.type] ? t(QUESTION_TYPE_LABELS[question.type]) : question.type}
      </span>
      {prompt}
      {answer}
    </section>
  );
}
