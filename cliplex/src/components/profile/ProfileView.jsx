import { LANGUAGES } from '../../config/languages.js';
import BackupCard from '../pwa/BackupCard.jsx';
import InstallAppCard from '../pwa/InstallAppCard.jsx';

// Ajustes del dispositivo (ya no hay perfiles: el dispositivo es el perfil).
export default function ProfileView({ settings, onUpdate, onOpenImport }) {
  function toggleLearningLanguage(code) {
    const learningLanguages = settings.learningLanguages.includes(code)
      ? settings.learningLanguages.filter((language) => language !== code)
      : [...settings.learningLanguages, code];
    if (learningLanguages.length) onUpdate({ learningLanguages });
  }

  return (
    <div className="app-view w-full h-full p-4 overflow-y-auto flex flex-col gap-5 bg-slate-950">
      <header className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
        <span className="text-2xl">⚙️</span>
        <h1 className="text-xl font-black text-white mt-2">Ajustes</h1>
        <p className="text-xs text-slate-400 mt-1">
          Tus palabras, repasos y ajustes se guardan en este dispositivo. No necesitas cuenta.
        </p>
      </header>

      {onOpenImport && (
        <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3">
          <div>
            <h2 className="text-sm font-bold text-white">Importar video</h2>
            <p className="text-xs text-slate-400 mt-1">Crea una lección a partir de un enlace de YouTube o Shorts.</p>
          </div>
          <button
            type="button"
            onClick={onOpenImport}
            className="rounded-xl border border-slate-700 py-2.5 text-sm font-bold text-slate-200 hover:border-amber-400 hover:text-amber-300"
          >
            🔗 Importar desde YouTube
          </button>
        </section>
      )}

      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3">
        <div>
          <h2 className="text-sm font-bold text-white">Idiomas en aprendizaje</h2>
          <p className="text-xs text-slate-400 mt-1">El selector principal solo mostrará los idiomas marcados.</p>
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
