import { useState } from 'react';
import usePwaInstall from '../../hooks/usePwaInstall.js';

function IosInstructions({ onClose }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ios-install-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-5 mb-[env(safe-area-inset-bottom)]"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="ios-install-title" className="text-base font-black text-white">Instalar Lingua en tu iPhone</h2>
        <ol className="mt-3 flex flex-col gap-2 text-sm text-slate-300">
          <li>1. Abre esta página en <b className="text-white">Safari</b>.</li>
          <li>
            2. Toca <b className="text-white">Compartir</b>{' '}
            <span aria-hidden="true" className="inline-block rounded border border-slate-500 px-1 text-xs">⬆︎</span>{' '}
            en la barra inferior.
          </li>
          <li>3. Elige <b className="text-white">Añadir a pantalla de inicio</b> y confirma.</li>
        </ol>
        <p className="mt-3 text-xs text-amber-300">
          En iPhone, la app instalada no comparte datos con Safari. Si ya tienes palabras guardadas,
          exporta primero tu copia en Perfil y luego impórtala dentro de la app.
        </p>
        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full rounded-xl bg-amber-400 py-2.5 text-sm font-bold text-black"
        >
          Entendido
        </button>
      </div>
    </div>
  );
}

// Botón "Instalar app": usa el diálogo del navegador cuando existe (Android, Chrome, Edge,
// escritorio) y, en iOS, muestra cómo añadirla a la pantalla de inicio. Si la app ya está
// instalada o el navegador no permite instalarla, no se muestra nada.
export default function InstallAppCard({ compact = false }) {
  const { canPrompt, isIos, isInstalled, promptInstall } = usePwaInstall();
  const [showIosHelp, setShowIosHelp] = useState(false);

  if (isInstalled || (!canPrompt && !isIos)) return null;

  const handleInstall = () => (canPrompt ? promptInstall() : setShowIosHelp(true));

  const button = (
    <button
      type="button"
      onClick={handleInstall}
      className={compact
        ? 'mx-auto rounded-full border border-slate-700 px-4 py-2 text-xs font-bold text-slate-200 hover:border-amber-400 hover:text-amber-300'
        : 'rounded-xl bg-amber-400 py-2.5 text-sm font-bold text-black'}
    >
      📲 Instalar app
    </button>
  );

  return (
    <>
      {compact ? button : (
        <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3">
          <div>
            <h2 className="text-sm font-bold text-white">Instalar Lingua</h2>
            <p className="text-xs text-slate-400 mt-1">
              Ábrela desde tu pantalla de inicio, a pantalla completa y sin la barra del navegador.
            </p>
          </div>
          {button}
        </section>
      )}
      {showIosHelp && <IosInstructions onClose={() => setShowIosHelp(false)} />}
    </>
  );
}
