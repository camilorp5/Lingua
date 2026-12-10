import { useState } from 'react';
import BackupCard from '../pwa/BackupCard.jsx';
import InstallAppCard from '../pwa/InstallAppCard.jsx';

// Pantalla inicial: obliga a elegir un perfil existente o crear uno nuevo.
export default function ProfileGate({ profiles, lastProfileId, onSelectProfile, onCreateProfile }) {
  const [newProfileName, setNewProfileName] = useState('');

  function handleCreateProfile(event) {
    event.preventDefault();
    const name = newProfileName.trim();
    if (!name) return;
    onCreateProfile(name);
    setNewProfileName('');
  }

  return (
    // Contenedor con scroll + hijo min-h-full centrado: centra si cabe y, si no, permite
    // desplazarse hasta arriba (justify-center directo en un contenedor con scroll lo recortaría).
    <div className="w-full h-full overflow-y-auto bg-slate-950">
      <div className="app-view min-h-full p-5 flex flex-col justify-center gap-5">
        <header className="text-center">
          <span className="text-4xl">👋</span>
          <h1 className="text-2xl font-black text-white mt-3">¿Quién está aprendiendo?</h1>
          <p className="text-xs text-slate-400 mt-1">
            Cada perfil tiene su propia bóveda de palabras y sus propios videos.
          </p>
        </header>

        {profiles.length > 0 && (
          <section className="flex flex-col gap-2" aria-label="Perfiles disponibles">
            {profiles.map((profile) => (
              <button
                key={profile.id}
                type="button"
                onClick={() => onSelectProfile(profile.id)}
                className="flex items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900 px-4 py-3 text-left transition-colors hover:border-amber-400 focus:border-amber-400 focus:outline-none"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-400 text-lg font-black text-black">
                  {profile.name.trim().charAt(0).toUpperCase() || '?'}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-white">{profile.name}</span>
                  {profile.id === lastProfileId && (
                    <span className="block text-[10px] text-slate-400">Último usado</span>
                  )}
                </span>
              </button>
            ))}
          </section>
        )}

        <form
          onSubmit={handleCreateProfile}
          className="flex flex-col gap-2 rounded-2xl border border-slate-800 bg-slate-900 p-4"
        >
          <label htmlFor="new-profile-name" className="text-sm font-bold text-white">
            Crear nuevo usuario
          </label>
          <div className="flex gap-2">
            <input
              id="new-profile-name"
              value={newProfileName}
              onChange={(event) => setNewProfileName(event.target.value)}
              maxLength={40}
              placeholder="Nombre del perfil"
              className="min-w-0 flex-1 rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
            />
            <button
              type="submit"
              disabled={!newProfileName.trim()}
              className="rounded-xl bg-amber-400 px-3 py-2 text-sm font-bold text-black disabled:opacity-50"
            >
              Crear
            </button>
          </div>
        </form>

        <InstallAppCard compact />
        <BackupCard compact hasExistingData={profiles.length > 0} />
      </div>
    </div>
  );
}
