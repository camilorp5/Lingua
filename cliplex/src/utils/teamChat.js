// Lingua Team: lista de mensajes que ve la app. Funciones puras (server/tests/teamChat.test.js).

const MAX_SHOWN = 300;

/** Añade mensajes sin repetirlos (tras una reconexión llega otra vez el historial). */
export function addMessages(current, incoming) {
  const byId = new Map(current.map((message) => [message.id, message]));
  incoming.forEach((message) => byId.set(message.id, message));
  return [...byId.values()].sort((left, right) => left.at - right.at).slice(-MAX_SHOWN);
}

/** Aplica un aviso del servidor al estado { messages, online }. */
export function applyTeamEvent(state, event, data) {
  switch (event) {
    case 'snapshot':
      // El historial del servidor manda: así desaparece lo borrado mientras no había conexión.
      return { messages: addMessages([], data.messages), online: data.online };
    case 'message':
      return { ...state, messages: addMessages(state.messages, [data]) };
    case 'removed':
      return { ...state, messages: state.messages.filter((message) => message.id !== data.id) };
    case 'online':
      return { ...state, online: data.online };
    default:
      return state;
  }
}

/** Texto en trozos: { text, word } (word = la palabra limpia, o null si es espacio o signos). */
export function splitWords(text) {
  return text.split(/(\s+)/).filter(Boolean).map((piece) => {
    const word = piece.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    return { text: piece, word: /\p{L}/u.test(word) && !/[/@]/.test(word) ? word : null };
  });
}

/** Distingue a dos personas con el mismo nombre: «Ana #3f2a». */
export const getAuthorTag = (authorId) => `#${authorId.slice(0, 4)}`;

/** Color estable de cada persona. */
export const getAuthorHue = (authorId) => parseInt(authorId.slice(0, 6), 16) % 360;
