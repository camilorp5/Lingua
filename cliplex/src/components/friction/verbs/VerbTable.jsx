import { useEffect, useState } from 'react';
import { gameButton, gameSecondaryButton } from '../games/GameShell.jsx';
import { TENSE_USES } from './tenseUses.js';
import { fetchConjugation } from '../../../services/apiClient.js';
import { joinPronoun } from '../../../utils/verbs/verbPractice.js';
import { VERB_LANGUAGES } from '../../../../shared/verbTenses.js';
import { t } from '../../../i18n/index.js';

/** Tabla de un verbo, un tiempo cada vez: formas con audio y frases de ejemplo. */
export default function VerbTable({ verb, lang, onPlaySentence, onPractice }) {
  const [table, setTable] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [tenseId, setTenseId] = useState('present');
  const config = VERB_LANGUAGES[lang];

  useEffect(() => {
    let active = true;
    fetchConjugation({ verb, lang })
      .then((data) => { if (active) setTable(data); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt, lang, verb]);

  if (failed) {
    return (
      <div role="alert" className="flex items-center justify-between gap-2 px-3 pb-3 text-xs text-rose-300">
        {t('No se pudo construir la conjugación.')}
        <button type="button" onClick={() => { setFailed(false); setAttempt((value) => value + 1); }} className={gameSecondaryButton}>{t('Reintentar')}</button>
      </div>
    );
  }
  if (!table) return <p role="status" className="px-3 pb-3 text-xs text-indigo-300">✨ {t('La IA está construyendo los tiempos verbales…')}</p>;

  const tenses = config.tenses.filter(({ id }) => table.tenses.some((tense) => tense.id === id));
  const info = tenses.find(({ id }) => id === tenseId) || tenses[0];
  const tense = table.tenses.find(({ id }) => id === info.id);

  return (
    <div className="flex flex-col gap-3 border-t border-slate-800 p-3">
      <div className="flex flex-wrap gap-1.5">
        {tenses.map(({ id, name }) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === info.id}
            onClick={() => setTenseId(id)}
            className={`rounded-full px-3 py-1 text-[11px] font-bold ${id === info.id ? 'bg-amber-400 text-black' : 'bg-slate-800 text-slate-300'}`}
          >
            {name}
          </button>
        ))}
      </div>
      <p className="text-[11px] text-slate-400">
        {t(TENSE_USES[info.use])}
        {tense.irregular && <span className="ml-2 font-bold text-amber-300">⚠ {t('Irregular')}</span>}
      </p>
      <ul className="flex flex-col">
        {tense.forms.map((form, index) => form && (
          <li key={config.persons[index]} className="flex items-center gap-2 border-b border-slate-900 py-1 text-sm">
            <span className="w-28 shrink-0 text-xs text-slate-500">{config.persons[index]}</span>
            <span className="min-w-0 flex-1 break-words font-bold text-white">{form}</span>
            <button
              type="button"
              aria-label={t('Escuchar {word}', { word: form })}
              onClick={() => onPlaySentence(joinPronoun(form, config.persons[index], lang))}
              className="shrink-0 px-2 py-1"
            >
              🔊
            </button>
          </li>
        ))}
      </ul>
      {tense.examples.map(({ sentence }) => (
        <button key={sentence} type="button" onClick={() => onPlaySentence(sentence)} className="text-left text-xs italic text-slate-300">🔊 “{sentence}”</button>
      ))}
      <button type="button" onClick={onPractice} className={gameButton}>▶ {t('Practicar este verbo')}</button>
      <p className="text-[10px] text-slate-500">{t('Conjugación creada con IA: puede tener algún error.')}</p>
    </div>
  );
}
