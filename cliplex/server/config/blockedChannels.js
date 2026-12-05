// Canales de YouTube vetados: sus videos no se vuelven a mostrar nunca, para ningún idioma ni
// palabra (ni de la búsqueda normal, ni de la caché, ni de los canales preferidos).
//
// Cada entrada puede ser:
//   - el handle con @, como aparece en la URL del canal: '@nombredelcanal'
//     (https://www.youtube.com/@nombredelcanal)
//   - o el ID del canal: 'UCxxxxxxxxxxxxxxxxxxxxxx' (lo más exacto).
//
// Los cambios se aplican al reiniciar el servidor (o en el siguiente deploy).
export const BLOCKED_CHANNELS = [
  'UCgtaliGzdQtUNbR2VvYTIkA' // Caça Fantasmas Brasil (@cacafantasmasbrasil)
];
