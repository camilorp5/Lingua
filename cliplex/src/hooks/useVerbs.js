import { useCallback, useEffect, useMemo, useState } from 'react';
import { detectVerbs, MAX_DETECT_WORDS } from '../services/apiClient.js';
import { getCoreTenses, getItemKey, getVaultVerbs, updateItem } from '../utils/verbs/verbPractice.js';

// Qué palabras son verbos, igual para todos los perfiles: { [idioma]: { [palabra]: infinitivo | '' } }
const LEMMAS_KEY = 'clipLex_verb_lemmas';
// { [perfil]: { [idioma]: { tenses: [ids], items: { 'verbo|tiempo': { box, due } } } } }
const PRACTICE_KEY = 'clipLex_verb_practice';
const EMPTY = {};

function read(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

function useStored(key) {
  const [value, setValue] = useState(() => read(key));
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.warn('[Lingua] No se pudo guardar el progreso de los verbos:', error);
    }
  }, [key, value]);
  return [value, setValue];
}

const wordKey = (word) => word.trim().toLocaleLowerCase();

/** Verbos de la bóveda (los detecta la IA, una vez por palabra) y su repaso espaciado. */
export default function useVerbs({ profileId, lang, vaultWords }) {
  const [lemmaStore, setLemmaStore] = useStored(LEMMAS_KEY);
  const [practiceStore, setPracticeStore] = useStored(PRACTICE_KEY);
  const [status, setStatus] = useState('idle'); // idle | detecting | error
  const [attempt, setAttempt] = useState(0);
  const lemmas = lemmaStore[lang] || EMPTY;
  const practice = practiceStore[profileId]?.[lang] || EMPTY;

  const saveLemmas = useCallback((entries) => {
    const known = Object.fromEntries(Object.entries(entries).map(([word, lemma]) => [wordKey(word), lemma]));
    setLemmaStore((current) => ({ ...current, [lang]: { ...current[lang], ...known } }));
  }, [lang, setLemmaStore]);

  // Se clasifican las palabras de la bóveda al abrir la sección (o al reintentar). Las que se añaden
  // desde aquí ya llegan clasificadas.
  useEffect(() => {
    const known = read(LEMMAS_KEY)[lang] || {};
    const unknown = [...new Set(vaultWords.map(({ word }) => wordKey(word)))].filter((word) => word && !Object.hasOwn(known, word));
    if (!unknown.length) return undefined;
    const controller = new AbortController();
    (async () => {
      try {
        setStatus('detecting');
        for (let index = 0; index < unknown.length; index += MAX_DETECT_WORDS) {
          saveLemmas(await detectVerbs({ words: unknown.slice(index, index + MAX_DETECT_WORDS), lang, signal: controller.signal }));
        }
        setStatus('idle');
      } catch (error) {
        if (controller.signal.aborted) return;
        console.warn('[Lingua] No se pudieron detectar los verbos:', error.message);
        setStatus('error');
      }
    })();
    return () => controller.abort();
    // Sin `vaultWords`: solo al abrir la sección.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, lang, saveLemmas]);

  const verbs = useMemo(() => getVaultVerbs(vaultWords, lemmas), [lemmas, vaultWords]);

  const updatePractice = useCallback((update) => {
    setPracticeStore((current) => ({
      ...current,
      [profileId]: { ...current[profileId], [lang]: update(current[profileId]?.[lang] || {}) }
    }));
  }, [lang, profileId, setPracticeStore]);

  const setTenses = useCallback((tenses) => updatePractice((current) => ({ ...current, tenses })), [updatePractice]);

  const recordAnswer = useCallback((verb, tenseId, grade) => updatePractice((current) => {
    const key = getItemKey(verb, tenseId);
    return { ...current, items: { ...current.items, [key]: updateItem(current.items?.[key], grade) } };
  }), [updatePractice]);

  /** Infinitivo de lo que escribe el usuario («fui» → «ir»), o '' si no es un verbo. */
  const findVerb = useCallback(async (text) => {
    const key = wordKey(text);
    if (lemmas[key]) return lemmas[key];
    const lemma = Object.values(await detectVerbs({ words: [key], lang }))[0] || '';
    if (lemma) saveLemmas({ [key]: lemma, [lemma]: lemma });
    return lemma;
  }, [lang, lemmas, saveLemmas]);

  /** Verbo de la lista de frecuentes: ya se sabe que lo es. */
  const markVerb = useCallback((verb) => saveLemmas({ [verb]: verb }), [saveLemmas]);

  return {
    verbs,
    status,
    retryDetection: () => setAttempt((value) => value + 1),
    tenses: practice.tenses?.length ? practice.tenses : getCoreTenses(lang),
    items: practice.items || EMPTY,
    setTenses,
    recordAnswer,
    findVerb,
    markVerb
  };
}
