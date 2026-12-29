import { LANGUAGES, UI_LANGUAGES } from '../../config/languages.js';
import { t } from '../../i18n/index.js';

const ACTIVE_MODE_COLORS = {
  videos: 'bg-amber-400 text-slate-950',
  music: 'bg-emerald-500 text-slate-950',
  team: 'bg-violet-500 text-white'
};

export default function Header({
  targetLang,
  uiLang,
  availableLanguages = LANGUAGES,
  onTargetLanguageChange,
  onUiLanguageChange,
  title,
  // Lingua Videos, Lingua Music o Lingua Team (solo cambia la pestaña de inmersión).
  appMode = 'videos',
  onAppModeChange,
  // Meta diaria y racha (useDailyProgress).
  progress,
  onOpenProgress
}) {
  const goalReached = progress && progress.todayPoints >= progress.goal;
  return (
    <header className="px-[max(clamp(0.75rem,4cqw,1rem),calc((100%_-_48rem)/2))] py-[clamp(0.375rem,1.4cqh,0.75rem)] bg-slate-900/80 backdrop-blur-md border-b border-slate-800/80 flex items-center justify-between gap-2 z-30 shrink-0">
      <div className="flex shrink-0 items-center gap-2">
        <span className="text-[clamp(1.05rem,3cqh,1.25rem)] font-black bg-gradient-to-r from-amber-400 via-pink-500 to-indigo-400 bg-clip-text text-transparent">
          {title}
        </span>
        {onAppModeChange && (
          <div role="radiogroup" aria-label={t('Modo de Lingua')} className="flex rounded-lg border border-slate-700 bg-slate-800 p-0.5">
            {[['videos', '🎬', 'Videos'], ['music', '🎵', 'Music'], ['team', '💬', 'Team']].map(([mode, icon, label]) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={appMode === mode}
                onClick={() => onAppModeChange(mode)}
                title={`Lingua ${label}`}
                className={`rounded-md px-1.5 py-0.5 text-[10px] max-[480px]:px-1 max-[480px]:text-xs font-black transition-colors ${
                  appMode === mode
                    ? ACTIVE_MODE_COLORS[mode]
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <span aria-hidden="true">{icon}</span><span className="ml-0.5 max-[480px]:sr-only">{label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        {progress && (
          <button
            type="button"
            onClick={onOpenProgress}
            title={t(progress.streak === 1 ? 'Meta diaria: {points}/{goal} · racha de {streak} día' : 'Meta diaria: {points}/{goal} · racha de {streak} días', { points: progress.todayPoints, goal: progress.goal, streak: progress.streak })}
            aria-label={t('Progreso de hoy {points} de {goal}, racha de {streak} días', { points: progress.todayPoints, goal: progress.goal, streak: progress.streak })}
            className={`flex shrink-0 items-center gap-1 rounded-lg border px-1.5 py-1 text-[11px] font-black tabular-nums ${
              goalReached ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300' : 'border-slate-700 bg-slate-800 text-slate-200'
            }`}
          >
            <span className={progress.streak ? '' : 'grayscale opacity-60'}>🔥</span>
            {progress.streak}
            <span className="font-bold text-slate-400">·</span>
            {goalReached ? '✓' : `${Math.min(progress.todayPoints, progress.goal)}/${progress.goal}`}
          </button>
        )}
        <select
          aria-label="Language to learn"
          value={targetLang}
          onChange={(event) => onTargetLanguageChange(event.target.value)}
          className="min-w-14 max-w-[48cqw] truncate bg-slate-800 text-xs font-bold px-2 max-[480px]:px-1 py-1 rounded-lg border border-slate-700 text-amber-300 focus:outline-none cursor-pointer"
        >
          {availableLanguages.map((language) => (
            <option key={language.code} value={language.code}>{language.flag} {language.name}</option>
          ))}
        </select>
        <select
          aria-label="Interface language"
          value={uiLang}
          onChange={(event) => onUiLanguageChange(event.target.value)}
          className="bg-slate-800 text-[11px] font-medium px-1.5 py-1 rounded-lg border border-slate-700 text-slate-300 focus:outline-none cursor-pointer"
        >
          {UI_LANGUAGES.map((language) => (
            <option key={language.code} value={language.code}>{language.flag}</option>
          ))}
        </select>
      </div>
    </header>
  );
}
