// Historial de Fricción: en qué partida salió cada palabra por última vez, para ir rotando toda la
// bóveda en vez de repetir siempre las mismas. Funciones puras, probadas en
// server/tests/gameHistory.test.js.
//
// { games, words: { [clave]: n.º de partida }, stories: [ids, de la más antigua a la más reciente] }

const MAX_STORIES = 200;
// Una palabra cuenta como «reciente» (para las historias) si salió en estas últimas partidas.
const RECENT_GAMES = 6;
// Las que más cuestan vuelven antes que las demás, pero también descansan entre partidas.
const RETURN_SPEED = { red: 2, yellow: 1.5 };

export function normalizeGameHistory(history) {
  const games = Number.isInteger(history?.games) && history.games > 0 ? history.games : 0;
  const words = history?.words && typeof history.words === 'object' && !Array.isArray(history.words) ? history.words : {};
  return {
    games,
    words: Object.fromEntries(Object.entries(words).filter(([, at]) => Number.isInteger(at) && at > 0 && at <= games)),
    stories: (Array.isArray(history?.stories) ? history.stories : []).filter((id) => typeof id === 'string')
  };
}

/** Partidas desde que salió la palabra: 0 = en la última; las que nunca salieron, más que ninguna. */
function getAge(history, key) {
  return history.games - (Object.hasOwn(history.words, key) ? history.words[key] : -1);
}

/**
 * Prioridad de una palabra para la próxima partida (mayor = antes). Crece con el tiempo que lleva
 * sin salir, así que ninguna se queda fuera para siempre: ni las dominadas ni las nuevas.
 */
export function getPlayPriority(history, key, status) {
  return getAge(history, key) * (RETURN_SPEED[status] || 1);
}

export function isRecentlyPlayed(history, key) {
  return getAge(history, key) < Math.min(RECENT_GAMES, history.games);
}

/** Apunta una partida con las palabras (claves) y las historias que han salido. */
export function recordGame(history, keys, storyIds = []) {
  const current = normalizeGameHistory(history);
  const games = current.games + 1;
  const shown = new Set(storyIds);
  return {
    games,
    words: { ...current.words, ...Object.fromEntries([...keys].map((key) => [key, games])) },
    stories: [...current.stories.filter((id) => !shown.has(id)), ...shown].slice(-MAX_STORIES)
  };
}
