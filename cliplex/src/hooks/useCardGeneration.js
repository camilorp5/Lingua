import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchFlashcardContent } from '../services/apiClient.js';

// Pocas peticiones a la vez para no chocar con el límite de uso de Groq.
const MAX_CONCURRENT = 2;

// Cola simple: ejecuta como máximo `limit` tareas (funciones que devuelven una promesa) a la vez.
function createTaskQueue(limit) {
  const waiting = [];
  const keys = new Set();
  let active = 0;
  const next = () => {
    while (active < limit && waiting.length) {
      const { key, run } = waiting.shift();
      active += 1;
      Promise.resolve()
        .then(run)
        .catch(() => {})
        .finally(() => {
          active -= 1;
          keys.delete(key);
          next();
        });
    }
  };
  return {
    has: (key) => keys.has(key),
    push(key, run) {
      keys.add(key);
      waiting.push({ key, run });
      next();
    }
  };
}

const getJobKey = (scope, word, language) => `${scope}:${language}:${word.toLocaleLowerCase()}`;

/**
 * Genera (con Groq, vía backend) el significado y el ejemplo por defecto de las flashcards.
 * Cada palabra se pide una sola vez por sesión, salvo que se reintente a mano.
 * `onGenerated(word, language, content)` guarda el resultado en la bóveda; `scope` (el perfil)
 * separa las palabras de cada perfil.
 */
export default function useCardGeneration(onGenerated, scope = '') {
  const onGeneratedRef = useRef(onGenerated);
  useEffect(() => {
    onGeneratedRef.current = onGenerated;
  }, [onGenerated]);
  const requestedRef = useRef(new Set());
  const [queue] = useState(() => createTaskQueue(MAX_CONCURRENT));
  const [pendingKeys, setPendingKeys] = useState(() => new Set());
  const [failedKeys, setFailedKeys] = useState(() => new Set());
  // La IA no conoce la palabra (422): no se inventa nada; el usuario la completa a mano.
  const [unknownKeys, setUnknownKeys] = useState(() => new Set());

  const updateSet = (setter, key, present) => setter((current) => {
    if (current.has(key) === present) return current;
    const next = new Set(current);
    if (present) next.add(key);
    else next.delete(key);
    return next;
  });

  /** Pide el contenido de una palabra (si no se pidió ya en esta sesión, o con `retry`). */
  const requestCard = useCallback((word, language, { retry = false } = {}) => {
    const cleanWord = word?.trim();
    if (!cleanWord || !language) return;
    const key = getJobKey(scope, cleanWord, language);
    if (requestedRef.current.has(key) && (!retry || queue.has(key))) return;
    requestedRef.current.add(key);
    // Fuera del render/efecto actual: las actualizaciones de estado van en una microtarea.
    queueMicrotask(() => {
      updateSet(setFailedKeys, key, false);
      updateSet(setUnknownKeys, key, false);
      updateSet(setPendingKeys, key, true);
    });
    queue.push(key, () => fetchFlashcardContent({ word: cleanWord, lang: language })
      .then((content) => {
        onGeneratedRef.current(cleanWord, language, content);
      })
      .catch((error) => {
        console.warn(`[Lingua] No se pudo generar la tarjeta de "${cleanWord}":`, error.message);
        updateSet(error?.status === 422 ? setUnknownKeys : setFailedKeys, key, true);
      })
      .finally(() => {
        updateSet(setPendingKeys, key, false);
      }));
  }, [queue, scope]);

  const getCardStatus = useCallback((word, language) => {
    if (!word) return null;
    const key = getJobKey(scope, word, language);
    if (pendingKeys.has(key)) return 'generating';
    if (unknownKeys.has(key)) return 'unknown';
    if (failedKeys.has(key)) return 'failed';
    return null;
  }, [pendingKeys, failedKeys, unknownKeys, scope]);

  return { requestCard, getCardStatus };
}
