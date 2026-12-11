import { useCallback, useEffect, useState } from 'react';
import { STARTER_WORDS, getMissingStarterWords } from '../config/starterWords.js';
import { tk } from '../i18n/index.js';

const STORAGE_KEY = 'clipLex_vaults_by_profile';
const LANGUAGE_STORAGE_KEY = 'clipLex_vault_by_language';
const LEGACY_STORAGE_KEY = 'clipLex_vault';
const EMPTY_VAULTS = {};
// Idiomas cuyas palabras iniciales ya se añadieron a cada perfil: { [profileId]: [idioma, ...] }
const STARTERS_STORAGE_KEY = 'clipLex_vault_starters';

function readSeededLanguages() {
  try {
    const saved = JSON.parse(localStorage.getItem(STARTERS_STORAGE_KEY) || '{}');
    return isPlainObject(saved) ? saved : {};
  } catch {
    return {};
  }
}

function createVaultEntry(wordObj, language, now = new Date()) {
  return {
    ...wordObj,
    word: wordObj.word.trim(),
    targetLang: language,
    savedAt: now.toISOString(),
    srsIntervalDays: 3,
    nextReviewDate: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString()
  };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Bóvedas antiguas (sin perfil): se migran al perfil indicado.
function readUnscopedVaults() {
  const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
  if (saved) {
    const vaults = JSON.parse(saved);
    if (!isPlainObject(vaults)) throw new Error('Saved vault data is invalid.');
    return vaults;
  }

  const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
  const legacyWords = legacy ? JSON.parse(legacy) : [];
  if (!Array.isArray(legacyWords)) throw new Error('Legacy saved vault data is not a list.');
  return legacyWords.reduce((current, word) => {
    if (!word?.word) return current;
    const language = word.targetLang || 'en';
    current[language] = [...(current[language] || []), word];
    return current;
  }, {});
}

function readVaultsByProfile(migrationProfileId) {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const vaultsByProfile = JSON.parse(saved);
      if (!isPlainObject(vaultsByProfile)) throw new Error('Saved vault data is invalid.');
      return { vaultsByProfile, error: '' };
    }

    const unscoped = readUnscopedVaults();
    return {
      vaultsByProfile: migrationProfileId && Object.keys(unscoped).length
        ? { [migrationProfileId]: unscoped }
        : {},
      error: ''
    };
  } catch (error) {
    console.error('Could not read the saved vault:', error);
    return { vaultsByProfile: {}, error: tk('No se pudo cargar tu bóveda de este navegador.') };
  }
}

export default function useVault(profileId, migrationProfileId = profileId) {
  const [initialState] = useState(() => readVaultsByProfile(migrationProfileId));
  const [vaultsByProfile, setVaultsByProfile] = useState(initialState.vaultsByProfile);
  const [storageError, setStorageError] = useState(initialState.error);
  const vaults = (profileId && vaultsByProfile[profileId]) || EMPTY_VAULTS;

  // Aplica un cambio solo a la bóveda del perfil activo.
  const setVaults = useCallback((update) => {
    if (!profileId) return;
    setVaultsByProfile((current) => {
      const profileVaults = current[profileId] || EMPTY_VAULTS;
      const nextVaults = update(profileVaults);
      return nextVaults === profileVaults ? current : { ...current, [profileId]: nextVaults };
    });
  }, [profileId]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(vaultsByProfile));
      localStorage.removeItem(LANGUAGE_STORAGE_KEY);
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      if (active) setStorageError('');
    }).catch((error) => {
      console.error('Could not save the vocabulary vault:', error);
      if (active) setStorageError(tk('No se pudieron guardar los cambios de tu bóveda.'));
    });
    return () => {
      active = false;
    };
  }, [vaultsByProfile]);

  // Palabras básicas iniciales: cada idioma empieza con al menos 10 palabras. Se añaden una vez
  // por perfil e idioma (detrás de las que el usuario ya tenga, y solo las que falten para
  // llegar a 10). Queda anotado para no volver a añadirlas si después las borra.
  // Se llama al entrar en un perfil.
  const seedStarterWords = useCallback((targetProfileId) => {
    if (!targetProfileId || initialState.error) return;
    const seeded = readSeededLanguages();
    const done = Array.isArray(seeded[targetProfileId]) ? seeded[targetProfileId] : [];
    const pending = Object.keys(STARTER_WORDS).filter((language) => !done.includes(language));
    if (!pending.length) return;
    setVaultsByProfile((current) => {
      const profileVaults = current[targetProfileId] || EMPTY_VAULTS;
      const nextVaults = { ...profileVaults };
      pending.forEach((language) => {
        const words = profileVaults[language] || [];
        const starters = getMissingStarterWords(language, words)
          .map((item) => createVaultEntry(item, language));
        if (starters.length) nextVaults[language] = [...words, ...starters];
      });
      return { ...current, [targetProfileId]: nextVaults };
    });
    try {
      localStorage.setItem(STARTERS_STORAGE_KEY, JSON.stringify({ ...seeded, [targetProfileId]: [...done, ...pending] }));
    } catch (error) {
      console.error('Could not save the starter words state:', error);
    }
  }, [initialState.error]);

  const toggleVault = useCallback((wordObj, language) => {
    if (!wordObj?.word) return;
    setVaults((current) => {
      const words = current[language] || [];
      const exists = words.some((word) => word.word.toLowerCase() === wordObj.word.toLowerCase());
      if (exists) {
        return {
          ...current,
          [language]: words.filter((word) => word.word.toLowerCase() !== wordObj.word.toLowerCase())
        };
      }

      const now = new Date();
      return {
        ...current,
        [language]: [{
          ...wordObj,
          targetLang: language,
          savedAt: now.toISOString(),
          srsIntervalDays: 3,
          nextReviewDate: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString()
        }, ...words]
      };
    });
  }, [setVaults]);

  const addWord = useCallback((wordObj, language) => {
    if (!wordObj?.word?.trim()) return;
    setVaults((current) => {
      const words = current[language] || [];
      if (words.some((item) => item.word.toLowerCase() === wordObj.word.trim().toLowerCase())) {
        return current;
      }
      const now = new Date();
      return {
        ...current,
        [language]: [{
          ...wordObj,
          word: wordObj.word.trim(),
          targetLang: language,
          savedAt: now.toISOString(),
          srsIntervalDays: 3,
          nextReviewDate: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString()
        }, ...words]
      };
    });
  }, [setVaults]);

  const removeWord = useCallback((word, language) => {
    setVaults((current) => ({
      ...current,
      [language]: (current[language] || []).filter(
        (item) => item.word.toLowerCase() !== word.toLowerCase()
      )
    }));
  }, [setVaults]);

  const isWordInVault = useCallback((word, language) => (
    (vaults[language] || []).some((item) => item.word.toLowerCase() === word?.toLowerCase())
  ), [vaults]);

  const rateRecall = useCallback((word, rating, language) => {
    const intervalDays = { easy: 7, medium: 3, hard: 1 }[rating];
    if (!intervalDays) return;

    setVaults((current) => ({
      ...current,
      [language]: (current[language] || []).map((item) => (
        item.word.toLowerCase() === word.toLowerCase()
          ? {
              ...item,
              srsIntervalDays: intervalDays,
              nextReviewDate: new Date(Date.now() + intervalDays * 24 * 60 * 60 * 1000).toISOString()
            }
          : item
      ))
    }));
  }, [setVaults]);

  // Guarda el contenido editado de la flashcard de una palabra (no cambia la palabra en sí).
  const updateWordCard = useCallback((word, language, card) => {
    setVaults((current) => ({
      ...current,
      [language]: (current[language] || []).map((item) => (
        item.word.toLowerCase() === word.toLowerCase()
          ? {
              ...item,
              card: {
                front: card.front.trim() || item.word,
                meaning: card.meaning.trim(),
                example: card.example.trim(),
                updatedAt: new Date().toISOString()
              }
            }
          : item
      ))
    }));
  }, [setVaults]);

  // Imagen de la tarjeta elegida por el usuario: { dataUrl } (subida o pegada), { url }
  // (dirección de una imagen pegada), { hidden: true } (sin
  // imagen) o null para volver a la de la app (public/word-images).
  const setWordImage = useCallback((word, language, image) => {
    setVaults((current) => ({
      ...current,
      [language]: (current[language] || []).map((item) => {
        if (item.word.toLowerCase() !== word.toLowerCase()) return item;
        if (image) return { ...item, image: { ...image, updatedAt: new Date().toISOString() } };
        const rest = { ...item };
        delete rest.image;
        return rest;
      })
    }));
  }, [setVaults]);

  // Guarda el contenido generado por IA (significado y ejemplo en el idioma de la palabra).
  // Va aparte de `card`: si el usuario ya editó la tarjeta, su versión sigue mandando.
  const setGeneratedCard = useCallback((word, language, content) => {
    setVaults((current) => {
      const words = current[language] || [];
      if (!words.some((item) => item.word.toLowerCase() === word.toLowerCase())) return current;
      return {
        ...current,
        [language]: words.map((item) => (
          item.word.toLowerCase() === word.toLowerCase()
            ? {
                ...item,
                aiCard: {
                  meaning: content.meaning,
                  example: content.example,
                  lang: language,
                  generatedAt: new Date().toISOString()
                }
              }
            : item
        ))
      };
    });
  }, [setVaults]);

  return {
    vaults,
    seedStarterWords,
    updateWordCard,
    setWordImage,
    setGeneratedCard,
    toggleVault,
    addWord,
    removeWord,
    isWordInVault,
    rateRecall,
    storageError
  };
}
