import { useState } from 'react';
import GameShell, { gameButton, gameSecondaryButton } from '../games/GameShell.jsx';
import VerbPractice from './VerbPractice.jsx';
import VerbTable from './VerbTable.jsx';
import { TENSE_USES } from './tenseUses.js';
import useVerbs from '../../../hooks/useVerbs.js';
import { countDue, getItemKey, MAX_BOX, planSession } from '../../../utils/verbs/verbPractice.js';
import { VERB_LANGUAGES } from '../../../../shared/verbTenses.js';
import { t } from '../../../i18n/index.js';

const cardClass = 'flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4';

/** Qué tan aprendido está un verbo (0-100) en los tiempos elegidos. */
function getProgress(verb, tenses, items) {
  const total = tenses.reduce((sum, id) => sum + (items[getItemKey(verb, id)]?.box || 0), 0);
  return Math.round((total / (tenses.length * MAX_BOX)) * 100);
}

/**
 * Verbos: conjugación de los verbos de la bóveda. Se detectan solos; los que se añaden aquí también
 * se guardan en la bóveda, así que tendrán videos, tarjeta y juegos como cualquier otra palabra.
 */
export default function VerbsView({ profileId, lang, vaultWords, onAddWord, onBack, onResult, onPlaySentence }) {
  const { verbs, status, retryDetection, tenses, items, setTenses, recordAnswer, findVerb, markVerb } = useVerbs({ profileId, lang, vaultWords });
  const [session, setSession] = useState(null); // { id, plan }
  const [openVerb, setOpenVerb] = useState('');
  const [newVerb, setNewVerb] = useState('');
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState(null); // { ok, text }
  const config = VERB_LANGUAGES[lang];
  const names = verbs.map(({ verb }) => verb);
  const due = countDue(names, tenses, items);
  const suggestions = config.common.filter((verb) => !names.includes(verb)).slice(0, 8);

  function startSession(only = names) {
    setSession((current) => ({ id: (current?.id || 0) + 1, only, plan: planSession(only, tenses, items) }));
  }

  if (session) {
    return (
      <VerbPractice
        key={session.id}
        plan={session.plan}
        lang={lang}
        onAnswer={(question, grade) => {
          // El segundo intento de un fallo es para corregirse: no cambia el repaso.
          if (question.retry) return;
          recordAnswer(question.verb, question.tenseId, grade);
          onResult(question.verb, grade !== 'wrong');
        }}
        onPlaySentence={onPlaySentence}
        onNewSession={() => startSession(session.only)}
        onBack={() => setSession(null)}
      />
    );
  }

  function save(verb) {
    if (names.includes(verb)) {
      setNotice({ ok: true, text: t('“{verb}” ya está en tu lista.', { verb }) });
    } else {
      markVerb(verb);
      onAddWord(verb);
      setNotice({ ok: true, text: t('“{verb}” añadido. También está en tu bóveda.', { verb }) });
    }
    setOpenVerb(verb);
  }

  async function add(event) {
    event.preventDefault();
    const text = newVerb.trim();
    if (!text || adding) return;
    setAdding(true);
    setNotice(null);
    try {
      const verb = await findVerb(text);
      if (verb) {
        save(verb);
        setNewVerb('');
      } else {
        setNotice({ ok: false, text: t('“{text}” no parece un verbo de este idioma. Prueba con el infinitivo.', { text }) });
      }
    } catch (error) {
      setNotice({
        ok: false,
        text: error.status === 400 ? t('“{text}” no parece un verbo de este idioma. Prueba con el infinitivo.', { text }) : t('La IA no está disponible ahora. Inténtalo en un momento.')
      });
    } finally {
      setAdding(false);
    }
  }

  function toggleTense(id) {
    const next = tenses.includes(id) ? tenses.filter((item) => item !== id) : [...tenses, id];
    if (next.length) setTenses(config.tenses.map((tense) => tense.id).filter((item) => next.includes(item)));
  }

  return (
    <GameShell icon="🔁" title={t('Verbos')} subtitle={t('Conjugación · repaso espaciado')} onBack={onBack}>
      <section className={cardClass}>
        <h3 className="text-sm font-black text-white">
          {due > 0 ? t(due === 1 ? '{count} forma para repasar hoy' : '{count} formas para repasar hoy', { count: due }) : t('Practica tus verbos')}
        </h3>
        <p className="text-xs text-slate-400">{t('Elige los tiempos que quieres practicar. Empieza por presente, pasado y futuro, y suma los demás cuando te salgan.')}</p>
        <div className="flex flex-wrap gap-2">
          {config.tenses.map((tense) => (
            <button
              key={tense.id}
              type="button"
              aria-pressed={tenses.includes(tense.id)}
              onClick={() => toggleTense(tense.id)}
              className={`rounded-xl border px-3 py-1.5 text-left ${tenses.includes(tense.id) ? 'border-amber-400 bg-amber-400/10' : 'border-slate-700 bg-slate-950'}`}
            >
              <span className="block text-xs font-bold text-white">{tense.name}</span>
              <span className="block text-[10px] text-slate-400">{t(TENSE_USES[tense.use])}</span>
            </button>
          ))}
        </div>
        <button type="button" disabled={!names.length} onClick={() => startSession()} className={gameButton}>▶ {t('Practicar')}</button>
      </section>

      <section className={cardClass}>
        <h3 className="text-sm font-black text-white">{t('Añadir un verbo')}</h3>
        <form onSubmit={add} className="flex gap-2">
          <input
            value={newVerb}
            onChange={(event) => setNewVerb(event.target.value)}
            placeholder={t('En infinitivo o conjugado')}
            aria-label={t('Añadir un verbo')}
            maxLength={60}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
          <button type="submit" disabled={!newVerb.trim() || adding} className={gameButton}>{adding ? '…' : t('Añadir')}</button>
        </form>
        {notice && <p role="status" className={`text-xs ${notice.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{notice.text}</p>}
        {suggestions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-slate-400">{t('Los más usados:')}</span>
            {suggestions.map((verb) => (
              <button key={verb} type="button" onClick={() => save(verb)} className="rounded-full border border-slate-700 px-3 py-1 text-xs font-bold text-slate-200 hover:border-amber-400">
                + {verb}
              </button>
            ))}
          </div>
        )}
      </section>

      <section className={cardClass}>
        <h3 className="text-sm font-black text-white">{t('Tus verbos')} ({names.length})</h3>
        {status === 'detecting' && <p role="status" className="text-xs text-indigo-300">✨ {t('Buscando verbos en tu bóveda…')}</p>}
        {status === 'error' && (
          <p role="alert" className="flex items-center justify-between gap-2 text-xs text-rose-300">
            {t('No se pudieron buscar los verbos de tu bóveda.')}
            <button type="button" onClick={retryDetection} className={gameSecondaryButton}>{t('Reintentar')}</button>
          </p>
        )}
        {!names.length && status === 'idle' && <p className="text-xs text-slate-400">{t('Aún no hay verbos en tu bóveda. Añade uno para empezar.')}</p>}
        <ul className="flex flex-col gap-2">
          {verbs.map(({ verb }) => {
            const open = openVerb === verb;
            const progress = getProgress(verb, tenses, items);
            return (
              <li key={verb} className="rounded-xl border border-slate-800 bg-slate-950">
                <button type="button" aria-expanded={open} onClick={() => setOpenVerb(open ? '' : verb)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left">
                  <span className="min-w-0 flex-1 truncate text-sm font-bold text-white">{verb}</span>
                  <span className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-800" title={`${progress}%`}>
                    <span className="block h-full bg-emerald-400" style={{ width: `${progress}%` }} />
                  </span>
                  <span aria-hidden="true" className="text-xs text-slate-400">{open ? '▲' : '▼'}</span>
                </button>
                {open && <VerbTable verb={verb} lang={lang} onPlaySentence={onPlaySentence} onPractice={() => startSession([verb])} />}
              </li>
            );
          })}
        </ul>
      </section>
    </GameShell>
  );
}
