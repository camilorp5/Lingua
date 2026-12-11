import { useState } from 'react';
import { areBlocksCorrect, gradeSentence, isSentenceGradeCorrect } from '../../../utils/challengeAnswers.js';
import { t } from '../../../i18n/index.js';

/**
 * Armar una frase en el idioma que se aprende: con bloques (nivel fácil) o escribiéndola
 * (nivel difícil). Se puede cambiar de nivel antes de comprobar.
 * Al comprobar llama a onSubmit({ correct, grade, given, mode }).
 * `result`: respuesta ya dada (el reto se muestra resuelto).
 */
export default function SentenceBuilder({ sentence, blocks, initialMode = 'blocks', lang, disabled = false, result, onSubmit }) {
  const [mode, setMode] = useState(initialMode);
  const [chosen, setChosen] = useState([]); // ids de bloques en orden
  const [text, setText] = useState('');
  const answered = Boolean(result);
  const shownMode = answered ? result.mode : mode;
  const byId = new Map(blocks.map((block) => [block.id, block]));

  function check() {
    if (answered || disabled) return;
    if (mode === 'blocks') {
      const words = chosen.map((id) => byId.get(id).text);
      const correct = areBlocksCorrect(words, sentence);
      onSubmit({ correct, grade: correct ? 'exact' : 'wrong', given: words.join(' '), mode });
    } else {
      const grade = gradeSentence(text, sentence);
      onSubmit({ correct: isSentenceGradeCorrect(grade), grade, given: text.trim(), mode });
    }
  }

  const canCheck = !disabled && (mode === 'blocks' ? chosen.length > 0 : text.trim().length > 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide ${
          shownMode === 'blocks' ? 'bg-sky-500/15 text-sky-200' : 'bg-fuchsia-500/15 text-fuchsia-200'
        }`}>
          {shownMode === 'blocks' ? t('Nivel fácil') : t('Nivel difícil')}
        </span>
        {!answered && (
          <button
            type="button"
            onClick={() => setMode(mode === 'blocks' ? 'write' : 'blocks')}
            className="text-[11px] font-bold text-indigo-300 underline-offset-2 hover:underline"
          >
            {mode === 'blocks' ? `✍️ ${t('Prefiero escribirla')}` : `🧱 ${t('Usar bloques')}`}
          </button>
        )}
      </div>

      {answered ? (
        <p className={`min-h-[3rem] rounded-2xl border px-3 py-2.5 text-sm font-semibold ${
          result.correct ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-100' : 'border-rose-500/50 bg-rose-500/10 text-rose-100'
        }`}>
          {result.given || '—'}
        </p>
      ) : mode === 'blocks' ? (
        <>
          {/* Frase en construcción: tocar un bloque lo devuelve a la reserva. */}
          <div
            aria-label={t('Tu respuesta')}
            className="flex min-h-[3.25rem] flex-wrap content-start gap-1.5 rounded-2xl border border-dashed border-slate-600 bg-slate-950 p-2"
          >
            {chosen.length === 0 && <span className="self-center px-1 text-xs text-slate-500">{t('Toca los bloques en orden…')}</span>}
            {chosen.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setChosen(chosen.filter((item) => item !== id))}
                className="rounded-lg border border-indigo-400/60 bg-indigo-500/20 px-2.5 py-1.5 text-sm font-semibold text-white"
              >
                {byId.get(id).text}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap justify-center gap-1.5">
            {blocks.map((block) => {
              const used = chosen.includes(block.id);
              return (
                <button
                  key={block.id}
                  type="button"
                  disabled={used || disabled}
                  onClick={() => setChosen([...chosen, block.id])}
                  className={`rounded-lg border px-2.5 py-1.5 text-sm font-semibold ${
                    used ? 'border-slate-800 bg-slate-900 text-transparent' : 'border-slate-600 bg-slate-800 text-slate-100 hover:border-indigo-400'
                  }`}
                >
                  {block.text}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              check();
            }
          }}
          disabled={disabled}
          rows={2}
          lang={lang}
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          placeholder={t('Escribe la frase…')}
          aria-label={t('Tu respuesta')}
          className="w-full resize-none rounded-2xl border border-slate-600 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
        />
      )}

      {!answered && (
        <button
          type="button"
          onClick={check}
          disabled={!canCheck}
          className="rounded-xl bg-indigo-500 py-2.5 text-sm font-black text-white disabled:opacity-40"
        >
          {t('Comprobar')}
        </button>
      )}
    </div>
  );
}
