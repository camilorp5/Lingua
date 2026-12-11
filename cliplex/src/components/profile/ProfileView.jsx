import { useState } from 'react';
import { LANGUAGES } from '../../config/languages.js';
import BackupCard from '../pwa/BackupCard.jsx';
import { CHALLENGE_FREQUENCIES } from '../../utils/feedMix.js';
import { DAILY_GOALS } from '../../utils/dailyProgress.js';
import InstallAppCard from '../pwa/InstallAppCard.jsx';
import StatsView from '../stats/StatsView.jsx';
import { getUiLocale, t } from '../../i18n/index.js';

// Ajustes del dispositivo (ya no hay perfiles: el dispositivo es el perfil).
const challengeLabel = (value) => (value ? t('Cada {count} videos', { count: value }) : t('Nunca'));
const sectionClass = 'bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3';

function ProgressCard({ progress }) {
  const { goal, todayPoints, today, streak, recentDays } = progress;
  const percent = Math.min(100, Math.round((todayPoints / goal) * 100));
  const accuracy = today.challenges ? Math.round((today.correct / today.challenges) * 100) : null;
  const maxPoints = Math.max(goal, ...recentDays.map((day) => day.points));
  return (
    <section className={sectionClass}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white">{t('Tu progreso de hoy')}</h2>
          <p className="text-xs text-slate-400 mt-1">
            {todayPoints >= goal ? `${t('¡Meta cumplida!')} 🎉` : t('Te faltan {count} para tu meta.', { count: goal - todayPoints })}
          </p>
        </div>
        <div className="text-right">
          <p className="text-2xl font-black text-amber-300">🔥 {streak}</p>
          <p className="text-[10px] text-slate-500">{t(streak === 1 ? 'día seguido' : 'días seguidos')}</p>
        </div>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full ${percent >= 100 ? 'bg-emerald-400' : 'bg-amber-400'}`} style={{ width: `${percent}%` }} />
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-slate-950 p-2"><p className="text-lg font-black text-white">{today.clips}</p><p className="text-[10px] text-slate-500">{t('videos vistos')}</p></div>
        <div className="rounded-xl bg-slate-950 p-2"><p className="text-lg font-black text-white">{today.challenges}</p><p className="text-[10px] text-slate-500">{t('retos')}</p></div>
        <div className="rounded-xl bg-slate-950 p-2"><p className="text-lg font-black text-white">{accuracy === null ? '–' : `${accuracy}%`}</p><p className="text-[10px] text-slate-500">{t('aciertos')}</p></div>
      </div>
      <div className="flex h-16 items-end justify-between gap-1.5" aria-label={t('Actividad de los últimos 7 días')}>
        {recentDays.map((day) => {
          const [year, month, date] = day.key.split('-').map(Number);
          const weekday = new Date(year, month - 1, date).toLocaleDateString(getUiLocale(), { weekday: 'narrow' });
          return (
            <div key={day.key} className="flex flex-1 flex-col items-center gap-1">
              <div
                className={`w-full rounded-t ${day.points >= goal ? 'bg-emerald-400' : day.points ? 'bg-amber-400/70' : 'bg-slate-800'}`}
                style={{ height: `${Math.max(4, Math.round((day.points / maxPoints) * 44))}px` }}
                title={t('{count} puntos', { count: day.points })}
              />
              <span className="text-[9px] text-slate-500">{weekday}</span>
            </div>
          );
        })}
      </div>
      <p className="text-[10px] text-slate-500">{t('Cada video visto y cada reto respondido suma 1 punto.')}</p>
    </section>
  );
}

export default function ProfileView({ settings, onUpdate, onOpenImport, progress, statsData }) {
  const [showStats, setShowStats] = useState(false);
  const learning = settings.learning;
  const updateLearning = (patch) => onUpdate({ learning: { ...learning, ...patch } });

  function toggleLearningLanguage(code) {
    const learningLanguages = settings.learningLanguages.includes(code)
      ? settings.learningLanguages.filter((language) => language !== code)
      : [...settings.learningLanguages, code];
    if (learningLanguages.length) onUpdate({ learningLanguages });
  }

  if (showStats) {
    return <StatsView progress={progress} {...statsData} onBack={() => setShowStats(false)} />;
  }

  return (
    <div className="app-view w-full h-full p-4 overflow-y-auto flex flex-col gap-5 bg-slate-950">
      <header className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
        <span className="text-2xl">⚙️</span>
        <h1 className="text-xl font-black text-white mt-2">{t('Ajustes')}</h1>
        <p className="text-xs text-slate-400 mt-1">
          {t('Tus palabras, repasos y ajustes se guardan en este dispositivo. No necesitas cuenta.')}
        </p>
      </header>

      {progress && <ProgressCard progress={progress} />}
      {progress && (
        <button
          type="button"
          onClick={() => setShowStats(true)}
          className="-mt-2 flex items-center justify-between rounded-2xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-left hover:border-sky-400/60"
        >
          <span>
            <span className="block text-sm font-bold text-white">📊 {t('Ver estadísticas')}</span>
            <span className="block text-[11px] text-slate-400">{t('Tendencias, constancia, horarios, juegos y evaluaciones.')}</span>
          </span>
          <span aria-hidden="true" className="text-lg text-sky-200">→</span>
        </button>
      )}

      <section className={sectionClass}>
        <div>
          <h2 className="text-sm font-bold text-white">{t('Aprendizaje activo')}</h2>
          <p className="text-xs text-slate-400 mt-1">{t('Ver no basta: recordar, adivinar y producir es lo que fija las palabras.')}</p>
        </div>
        <label className="flex flex-col gap-1.5 text-xs text-slate-300">
          🧩 {t('Retos rápidos en el feed')}
          <select
            value={learning.challengeEvery}
            onChange={(event) => updateLearning({ challengeEvery: Number(event.target.value) })}
            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          >
            {CHALLENGE_FREQUENCIES.map((value) => <option key={value} value={value}>{challengeLabel(value)}</option>)}
          </select>
          <span className="text-[10px] text-slate-500">{t('Preguntas de un toque sobre las palabras que acabas de ver. Si fallas, la palabra vuelve a salir pronto.')}</span>
        </label>
        <label className="flex items-start gap-3 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2.5 text-sm text-slate-200">
          <input
            type="checkbox"
            checked={learning.hideKeyword}
            onChange={(event) => updateLearning({ hideKeyword: event.target.checked })}
            className="mt-1 accent-amber-400"
          />
          <span>
            🙈 {t('Ocultar la palabra en los subtítulos')}
            <span className="block text-[10px] text-slate-500">{t('Escúchala e intenta adivinarla antes de tocar el hueco para verla.')}</span>
          </span>
        </label>
        <label className="flex flex-col gap-1.5 text-xs text-slate-300">
          🎯 {t('Meta diaria')}
          <select
            value={learning.dailyGoal}
            onChange={(event) => updateLearning({ dailyGoal: Number(event.target.value) })}
            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          >
            {DAILY_GOALS.map((value) => <option key={value} value={value}>{t('{count} puntos al día', { count: value })}</option>)}
          </select>
        </label>
      </section>

      {onOpenImport && (
        <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3">
          <div>
            <h2 className="text-sm font-bold text-white">{t('Importar video')}</h2>
            <p className="text-xs text-slate-400 mt-1">{t('Crea una lección a partir de un enlace de YouTube o Shorts.')}</p>
          </div>
          <button
            type="button"
            onClick={onOpenImport}
            className="rounded-xl border border-slate-700 py-2.5 text-sm font-bold text-slate-200 hover:border-amber-400 hover:text-amber-300"
          >
            🔗 {t('Importar desde YouTube')}
          </button>
        </section>
      )}

      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3">
        <div>
          <h2 className="text-sm font-bold text-white">{t('Idiomas en aprendizaje')}</h2>
          <p className="text-xs text-slate-400 mt-1">{t('El selector principal solo mostrará los idiomas marcados.')}</p>
        </div>
        <div className="flex flex-col gap-2">
          {LANGUAGES.map((language) => {
            const checked = settings.learningLanguages.includes(language.code);
            return (
              <label
                key={language.code}
                className="flex items-center gap-3 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-sm text-slate-200"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={checked && settings.learningLanguages.length === 1}
                  onChange={() => toggleLearningLanguage(language.code)}
                  className="accent-amber-400"
                />
                <span>{language.flag} {language.name}</span>
              </label>
            );
          })}
        </div>
      </section>

      <InstallAppCard />
      <BackupCard />
    </div>
  );
}
