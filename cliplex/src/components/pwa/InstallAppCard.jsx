import { useState } from 'react';
import usePwaInstall from '../../hooks/usePwaInstall.js';
import { t } from '../../i18n/index.js';

// Texto traducido con **negritas**: cada frase es una sola clave de traducción.
function Rich({ text }) {
  return text.split(/\*\*(.+?)\*\*/g).map((part, index) =>
    index % 2 ? <b key={index} className="text-white">{part}</b> : part
  );
}

function InstallDialog({ id, title, intro, steps, ordered, warning, onClose }) {
  const List = ordered ? 'ol' : 'ul';
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={id}
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-5 mb-[env(safe-area-inset-bottom)]"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id={id} className="text-base font-black text-white">{title}</h2>
        {intro && <p className="mt-2 text-sm text-slate-300">{intro}</p>}
        <List className="mt-3 flex flex-col gap-2 text-sm text-slate-300">
          {steps.map((step, index) => (
            <li key={index}>{ordered ? `${index + 1}. ` : ''}<Rich text={step} /></li>
          ))}
        </List>
        {warning && <p className="mt-3 text-xs text-amber-300">{warning}</p>}
        <button
          type="button"
          onClick={onClose}
          className="mt-4 w-full rounded-xl bg-amber-400 py-2.5 text-sm font-bold text-black"
        >
          {t('Entendido')}
        </button>
      </div>
    </div>
  );
}

function IosInstructions({ onClose }) {
  return (
    <InstallDialog
      id="ios-install-title"
      ordered
      title={t('Instalar Lingua en tu iPhone')}
      steps={[
        t('Abre esta página en **Safari**.'),
        t('Toca **Compartir** ⬆︎ en la barra inferior.'),
        t('Elige **Añadir a pantalla de inicio** y confirma.')
      ]}
      warning={t('En iPhone, la app instalada no comparte datos con Safari. Si ya tienes palabras guardadas, exporta primero tu copia en Ajustes y luego impórtala dentro de la app.')}
      onClose={onClose}
    />
  );
}

function BrowserInstructions({ onClose }) {
  return (
    <InstallDialog
      id="browser-install-title"
      title={t('Instalar Lingua')}
      intro={t('Tu navegador no mostró su ventana de instalación. Puedes instalarla desde su menú:')}
      steps={[
        t('**Android (Chrome, Edge, Samsung):** menú **⋮** → **Instalar app** o **Añadir a pantalla de inicio**.'),
        t('**Ordenador (Chrome, Edge):** icono de instalar en la barra de direcciones, o menú → **Instalar Lingua**.'),
        t('**Firefox:** en Android, menú → **Instalar**; en ordenador no permite instalar apps web, usa Chrome o Edge.')
      ]}
      onClose={onClose}
    />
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
        <h2 className="text-sm font-bold text-white">{t('Descargar app')}</h2>
        <p className="text-xs text-slate-400 mt-1">
          {isInstalled
            ? t('Estás usando Lingua instalada en este dispositivo.')
            : t('Instala Lingua para abrirla desde tu pantalla de inicio, a pantalla completa y sin la barra del navegador.')}
        </p>
      </div>
      {isInstalled ? (
        <p className="rounded-xl border border-emerald-700/60 bg-emerald-950/40 py-2.5 text-center text-sm font-bold text-emerald-300">
          ✓ {t('App instalada')}
        </p>
      ) : (
        <button
          type="button"
          onClick={handleInstall}
          className="rounded-xl bg-amber-400 py-2.5 text-sm font-bold text-black"
        >
          📲 {t('Descargar app')}
        </button>
      )}
      {help === 'ios' && <IosInstructions onClose={() => setHelp(null)} />}
      {help === 'browser' && <BrowserInstructions onClose={() => setHelp(null)} />}
    </section>
  );
}
