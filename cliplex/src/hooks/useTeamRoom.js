import { useEffect, useState } from 'react';
import { openTeamStream } from '../services/teamApi.js';
import { applyTeamEvent } from '../utils/teamChat.js';

const RETRY_DELAYS_MS = [1000, 3000, 8000, 20000];

/**
 * Mensajes y partida de Stop de un grupo, en vivo. Se desconecta con la app en segundo plano y se vuelve a conectar al
 * volver o si se corta. `status`: 'connecting' | 'live' | 'retrying'.
 */
export default function useTeamRoom(lang) {
  const [room, setRoom] = useState({ messages: [], online: 0, game: null });
  const [status, setStatus] = useState('connecting');

  useEffect(() => {
    let close = null;
    let timer = null;
    let failures = 0;

    function connect() {
      clearTimeout(timer);
      close?.();
      close = openTeamStream(lang, {
        onEvent: (event, data) => {
          failures = 0;
          setStatus('live');
          setRoom((current) => applyTeamEvent(current, event, data));
        },
        onError: () => {
          setStatus('retrying');
          timer = setTimeout(connect, RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length - 1)]);
          failures += 1;
        }
      });
    }
    function disconnect() {
      clearTimeout(timer);
      close?.();
      close = null;
    }
    function handleVisibility() {
      if (document.hidden) disconnect();
      else if (!close) connect();
    }

    if (!document.hidden) connect();
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', connect);
    return () => {
      disconnect();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', connect);
    };
  }, [lang]);

  return { ...room, status, apply: (event, data) => setRoom((current) => applyTeamEvent(current, event, data)) };
}
