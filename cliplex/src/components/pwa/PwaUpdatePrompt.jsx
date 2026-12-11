import { useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { t } from '../../i18n/index.js';

// Cada hora se comprueba si hay una versión nueva desplegada (además de al abrir la app).
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
// Si el Service Worker nuevo no toma el control en este tiempo, se reinicia igualmente.
const RESTART_FALLBACK_MS = 4000;
// Debe coincidir con `start_url` del manifest (vite.config.js).
const START_URL = '/';
// Clave de SplashScreen: al borrarla, la animación de entrada vuelve a verse y el reinicio
// se siente como abrir la app de nuevo.
const SPLASH_SESSION_KEY = 'clipLex_splashShown';

let restarting = false;

// Ni iOS ni Android dejan que una PWA instalada se cierre a sí misma (window.close() se
// ignora), así que "cerrar y volver a abrir" se hace reiniciando la app desde su URL de inicio
// con la versión nueva ya activa: se descarta el estado en memoria y se vuelve a la pantalla
// inicial con el splash, igual que al abrirla desde el icono.
function restartApp() {
  if (restarting) return;
  restarting = true;
  try {
    sessionStorage.removeItem(SPLASH_SESSION_KEY);
  } catch {
    // Sin sessionStorage solo se pierde la animación.
  }
  window.location.replace(START_URL);
}

// Registra el Service Worker y, cuando hay una versión nueva lista, muestra un aviso para
// actualizar. No se recarga sola para no cortar un repaso o un clip a la mitad.
export default function PwaUpdatePrompt() {
  const [updating, setUpdating] = useState(false);
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker
  } = useRegisterSW({
    onRegisteredSW(swUrl, registration) {
      if (!registration) return;
      setInterval(() => {
        if (navigator.onLine) registration.update().catch(() => {});
      }, UPDATE_CHECK_INTERVAL_MS);
    },
    // Se llama cuando el Service Worker nuevo ya controla la página.
    onNeedReload: restartApp
  });

  function handleUpdate() {
    setUpdating(true);
    setTimeout(restartApp, RESTART_FALLBACK_MS);
    updateServiceWorker(true).catch(restartApp);
  }

  if (updating) {
    return (
      <div
        role="alert"
        aria-live="assertive"
        className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-4 bg-slate-950 px-8 text-center"
      >
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-slate-700 border-t-amber-400" aria-hidden="true" />
        <p className="text-lg font-bold text-slate-100">{t('Actualizando Lingua…')}</p>
        <p className="text-sm text-slate-400">{t('La app se reiniciará con la nueva versión.')}</p>
      </div>
    );
  }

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
        onClick={handleUpdate}
        className="rounded-xl bg-amber-400 px-3 py-1.5 text-sm font-bold text-black"
      >
        {t('Actualizar')}
      </button>
    </div>
  );
}
