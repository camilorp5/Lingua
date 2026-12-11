// Marco común de los juegos: cabecera con volver, título y nueva partida, y pantalla final.
import { t } from '../../../i18n/index.js';
export const gameButton = 'rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-black text-black disabled:opacity-50';
export const gameSecondaryButton = 'rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-800';

export default function GameShell({ icon, title, subtitle, onBack, onRestart, children }) {
  return (
    <div className="app-view flex h-full w-full flex-col gap-3 overflow-y-auto bg-slate-950 p-4">
      <header className="flex items-center gap-3">
        <button type="button" onClick={onBack} aria-label={t('Volver a Fricción')} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-800 text-slate-200">
          ←
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-black text-white">{icon} {title}</h2>
          {subtitle && <p className="truncate text-[11px] text-slate-400">{subtitle}</p>}
        </div>
        {onRestart && (
          <button type="button" onClick={onRestart} className={gameSecondaryButton}>↻ {t('Nueva')}</button>
        )}
      </header>
      {children}
    </div>
  );
}

/** Resultado al terminar una partida. */
export function GameOver({ title, detail, onRestart, onBack }) {
  return (
    <section className="flex flex-col items-center gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5 text-center">
      <span className="text-4xl">🏆</span>
      <h3 className="text-lg font-black text-white">{title}</h3>
      {detail && <p className="text-sm text-slate-300">{detail}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onBack} className={gameSecondaryButton}>{t('Otros juegos')}</button>
        <button type="button" onClick={onRestart} className={gameButton}>{t('Jugar otra vez')}</button>
      </div>
    </section>
  );
}
