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
          exporta primero tu copia en Ajustes y luego impórtala dentro de la app.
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

function BrowserInstructions({ onClose }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="browser-install-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-5 mb-[env(safe-area-inset-bottom)]"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="browser-install-title" className="text-base font-black text-white">Instalar Lingua</h2>
        <p className="mt-2 text-sm text-slate-300">
          Tu navegador no mostró su ventana de instalación. Puedes instalarla desde su menú:
        </p>
        <ul className="mt-3 flex flex-col gap-2 text-sm text-slate-300">
          <li>
            <b className="text-white">Android (Chrome, Edge, Samsung):</b> menú <b className="text-white">⋮</b> →{' '}
            <b className="text-white">Instalar app</b> o <b className="text-white">Añadir a pantalla de inicio</b>.
          </li>
          <li>
            <b className="text-white">Ordenador (Chrome, Edge):</b> icono de instalar en la barra de direcciones,
            o menú → <b className="text-white">Instalar Lingua</b>.
          </li>
          <li>
            <b className="text-white">Firefox:</b> en Android, menú → <b className="text-white">Instalar</b>; en
            ordenador no permite instalar apps web, usa Chrome o Edge.
          </li>
        </ul>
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

// Opción "Descargar app" en Ajustes. Siempre está visible:
// - con el diálogo del navegador cuando existe (Android, Chrome, Edge, escritorio);
// - en iOS, con los pasos para añadirla a la pantalla de inicio;
// - si el navegador no ofrece el diálogo, con instrucciones para instalarla desde su menú;
// - si ya está instalada, lo indica.
export default function InstallAppCard() {
  const { canPrompt, isIos, isInstalled, promptInstall } = usePwaInstall();
  const [help, setHelp] = useState(null);

  const handleInstall = () => {
    if (canPrompt) promptInstall();
    else setHelp(isIos ? 'ios' : 'browser');
  };

  return (
    <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3">
      <div>
        <h2 className="text-sm font-bold text-white">Descargar app</h2>
        <p className="text-xs text-slate-400 mt-1">
          {isInstalled
            ? 'Estás usando Lingua instalada en este dispositivo.'
            : 'Instala Lingua para abrirla desde tu pantalla de inicio, a pantalla completa y sin la barra del navegador.'}
        </p>
      </div>
      {isInstalled ? (
        <p className="rounded-xl border border-emerald-700/60 bg-emerald-950/40 py-2.5 text-center text-sm font-bold text-emerald-300">
          ✓ App instalada
        </p>
      ) : (
        <button
          type="button"
          onClick={handleInstall}
          className="rounded-xl bg-amber-400 py-2.5 text-sm font-bold text-black"
        >
          📲 Descargar app
        </button>
      )}
      {help === 'ios' && <IosInstructions onClose={() => setHelp(null)} />}
      {help === 'browser' && <BrowserInstructions onClose={() => setHelp(null)} />}
    </section>
  );
}
