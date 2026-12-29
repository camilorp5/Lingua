import { API_BASE_URL } from '../config/api.js';

const roomUrl = (lang) => `${API_BASE_URL}/api/team/rooms/${encodeURIComponent(lang)}`;
const STREAM_EVENTS = ['snapshot', 'message', 'removed', 'online'];

async function post(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error || `Error HTTP ${res.status}`), { status: res.status });
  return data;
}

/** Grupos: [{ lang, online, last }]. */
export async function fetchTeamRooms({ signal } = {}) {
  const res = await fetch(`${API_BASE_URL}/api/team/rooms`, { signal });
  const data = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(data?.rooms)) throw Object.assign(new Error(data?.error || `Error HTTP ${res.status}`), { status: res.status });
  return data.rooms;
}

/** Conexión en vivo con un grupo. Devuelve una función que la cierra. */
export function openTeamStream(lang, { onEvent, onError }) {
  const source = new EventSource(`${roomUrl(lang)}/stream`);
  STREAM_EVENTS.forEach((name) => source.addEventListener(name, (event) => onEvent(name, JSON.parse(event.data))));
  source.onerror = () => {
    source.close();
    onError();
  };
  return () => source.close();
}

export const sendTeamMessage = async (lang, message) => (await post(`${roomUrl(lang)}/messages`, message)).message;
export const deleteTeamMessage = (lang, id, secret) => post(`${roomUrl(lang)}/messages/${encodeURIComponent(id)}/delete`, { secret });
export const reportTeamMessage = (lang, id, secret) => post(`${roomUrl(lang)}/messages/${encodeURIComponent(id)}/report`, { secret });
