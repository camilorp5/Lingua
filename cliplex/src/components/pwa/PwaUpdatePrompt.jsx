import { useRegisterSW } from 'virtual:pwa-register/react';
import { t } from '../../i18n/index.js';

// Cada hora se comprueba si hay una versión nueva desplegada (además de al abrir la app).
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

// Registra el Service Worker y, cuando hay una versión nueva lista, muestra un aviso para
// actualizar. No se recarga sola para no cortar un repaso o un clip a la mitad.
export default function PwaUpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker
  } = useRegisterSW({
    onRegisteredSW(swUrl, registration) {
      if (!registration) return;
      setInterval(() => {
        if (navigator.onLine) registration.update().catch(() => {});
      }, UPDATE_CHECK_INTERVAL_MS);
    }
  });

  if (!needRefresh) return null;

  return (
    <div
      role="status"
      className="fixed left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 items-center gap-3 rounded-2xl border border-slate-700 bg-slate-900 px-4 py-3 shadow-xl"
      style={{ bottom: 'calc(env(safe-area-inset-bottom) + 5rem)' }}
    >
      <span className="flex-1 text-sm text-slate-200">{t('Hay una nueva versión de Lingua.')}</span>
      <button
        type="button"
        onClick={() => setNeedRefresh(false)}
        className="text-xs text-slate-400"
      >
        {t('Luego')}
      </button>
      <button
        type="button"
        onClick={() => updateServiceWorker(true)}
        className="rounded-xl bg-amber-400 px-3 py-1.5 text-sm font-bold text-black"
      >
        {t('Actualizar')}
      </button>
    </div>
  );
}
