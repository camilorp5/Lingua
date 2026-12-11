import { useCallback, useEffect, useState } from 'react';
import { LANGUAGES } from '../config/languages.js';
import { CHALLENGE_FREQUENCIES, DEFAULT_CHALLENGE_EVERY } from '../utils/feedMix.js';
import { DAILY_GOALS, DEFAULT_DAILY_GOAL } from '../utils/dailyProgress.js';
import { tk } from '../i18n/index.js';

// Un único perfil por dispositivo, sin pantalla de inicio de sesión: el dispositivo ES el perfil.
// Sus datos (bóveda, repasos, evaluaciones…) viven en el localStorage de este navegador o de la
// app instalada, bajo el ID del perfil. Se guarda con el mismo formato que cuando había varios
// perfiles ({ profiles, activeProfileId }), así que los datos y las copias de seguridad
// anteriores siguen sirviendo: se usa el último perfil que se abrió en el dispositivo.
const STORAGE_KEY = 'clipLex_profiles';
const LEGACY_STORAGE_KEY = 'clipLex_profile_settings';
const LANGUAGE_CODES = LANGUAGES.map(({ code }) => code);
// Aprendizaje activo: retos en el feed cada N videos (0 = nunca), ocultar la palabra en los
// subtítulos para adivinarla, y meta diaria de actividad.
export const DEFAULT_LEARNING_SETTINGS = {
  challengeEvery: DEFAULT_CHALLENGE_EVERY,
  hideKeyword: false,
  dailyGoal: DEFAULT_DAILY_GOAL
};
const DEFAULT_SETTINGS = {
  learningLanguages: LANGUAGE_CODES,
  knownLanguages: LANGUAGE_CODES,
  learning: DEFAULT_LEARNING_SETTINGS
};

function normalizeLearningSettings(learning) {
  return {
    challengeEvery: CHALLENGE_FREQUENCIES.includes(learning?.challengeEvery)
      ? learning.challengeEvery
      : DEFAULT_LEARNING_SETTINGS.challengeEvery,
    hideKeyword: typeof learning?.hideKeyword === 'boolean' ? learning.hideKeyword : DEFAULT_LEARNING_SETTINGS.hideKeyword,
    dailyGoal: DAILY_GOALS.includes(learning?.dailyGoal) ? learning.dailyGoal : DEFAULT_LEARNING_SETTINGS.dailyGoal
  };
}
// Idiomas que existían antes de recordar `knownLanguages` en cada perfil.
const ORIGINAL_LANGUAGE_CODES = ['en', 'es', 'pt', 'it', 'de'];

// `knownLanguages`: idiomas que la app ya ofrecía cuando se guardó el perfil. Un idioma añadido
// después aparece marcado la primera vez (sin volver a marcar los que el usuario desmarcó).
function normalizeSettings(settings) {
  if (!Array.isArray(settings?.learningLanguages)) return DEFAULT_SETTINGS;
  const known = Array.isArray(settings.knownLanguages) ? settings.knownLanguages : ORIGINAL_LANGUAGE_CODES;
  const selected = settings.learningLanguages.filter((code) => LANGUAGE_CODES.includes(code));
  const added = LANGUAGE_CODES.filter((code) => !known.includes(code) && !selected.includes(code));
  const learningLanguages = LANGUAGE_CODES.filter((code) => selected.includes(code) || added.includes(code));

  return {
    learningLanguages: learningLanguages.length ? learningLanguages : LANGUAGE_CODES,
    knownLanguages: LANGUAGE_CODES,
    learning: normalizeLearningSettings(settings.learning)
  };
}

// ID aleatorio del dispositivo: identifica sus datos aquí y en el servidor (videos bloqueados).
function createDeviceId() {
  return globalThis.crypto?.randomUUID?.()
    || `device-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function readDeviceProfile() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    const profiles = Array.isArray(saved?.profiles)
      ? saved.profiles.filter((profile) => typeof profile?.id === 'string')
      : [];
    // Dispositivos que tenían varios perfiles: se queda el último que se usó. Los demás no se
    // borran (siguen en localStorage y en las copias de seguridad).
    const lastUsed = profiles.find((profile) => profile.id === saved.activeProfileId) || profiles[0];
    if (lastUsed) {
      return {
        profile: { ...lastUsed, settings: normalizeSettings(lastUsed.settings) },
        otherProfiles: profiles.filter((profile) => profile !== lastUsed),
        storageError: ''
      };
    }

    const legacySettings = JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY) || 'null');
    return {
      profile: { id: createDeviceId(), name: 'Este dispositivo', settings: normalizeSettings(legacySettings) },
      otherProfiles: [],
      storageError: ''
    };
  } catch (error) {
    console.error('Could not read profile data:', error);
    return {
      profile: { id: createDeviceId(), name: 'Este dispositivo', settings: DEFAULT_SETTINGS },
      otherProfiles: [],
      storageError: tk('No se pudieron cargar tus datos de este navegador.')
    };
  }
}

export default function useProfileSettings() {
  const [state, setState] = useState(readDeviceProfile);
  const [storageError, setStorageError] = useState(state.storageError);
  const { profile, otherProfiles } = state;

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        profiles: [profile, ...otherProfiles],
        activeProfileId: profile.id
      }));
      if (active) setStorageError('');
    }).catch((error) => {
      console.error('Could not save profile data:', error);
      if (active) setStorageError(tk('No se pudieron guardar tus ajustes en este navegador.'));
    });
    return () => {
      active = false;
    };
  }, [profile, otherProfiles]);

  const updateSettings = useCallback((patch) => {
    setState((current) => ({
      ...current,
      profile: { ...current.profile, settings: normalizeSettings({ ...current.profile.settings, ...patch }) }
    }));
  }, []);

  return {
    profileId: profile.id,
    settings: profile.settings,
    storageError,
    updateSettings
  };
}
