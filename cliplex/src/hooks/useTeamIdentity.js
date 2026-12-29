import { useCallback, useState } from 'react';

// Quién es este dispositivo en Lingua Team. `secret` no se muestra a nadie: sirve para demostrar que
// un mensaje es tuyo (el servidor solo publica un identificador derivado, `authorId`).
// `read`: última hora leída de cada grupo. `blocked`: personas que este dispositivo no quiere ver.
const STORAGE_KEY = 'clipLex_team';

function createSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function readIdentity() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  } catch {
    // Sin almacenamiento o datos dañados: identidad nueva.
  }
  return {
    secret: typeof saved?.secret === 'string' ? saved.secret : createSecret(),
    name: typeof saved?.name === 'string' ? saved.name : '',
    authorId: typeof saved?.authorId === 'string' ? saved.authorId : null,
    read: saved?.read && typeof saved.read === 'object' ? saved.read : {},
    blocked: Array.isArray(saved?.blocked) ? saved.blocked : []
  };
}

export default function useTeamIdentity() {
  const [identity, setIdentity] = useState(readIdentity);

  const update = useCallback((change) => {
    setIdentity((current) => {
      const next = { ...current, ...change(current) };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Sin almacenamiento: vale hasta cerrar la app.
      }
      return next;
    });
  }, []);

  return {
    identity,
    setName: useCallback((name) => update(() => ({ name })), [update]),
    setAuthorId: useCallback((authorId) => update(() => ({ authorId })), [update]),
    markRead: useCallback((lang, at) => update((current) => (
      (current.read[lang] || 0) >= at ? {} : { read: { ...current.read, [lang]: at } }
    )), [update]),
    block: useCallback((id, name) => update((current) => ({
      blocked: [...current.blocked.filter((person) => person.id !== id), { id, name }]
    })), [update]),
    unblockAll: useCallback(() => update(() => ({ blocked: [] })), [update])
  };
}
