// Canales de YouTube preferidos por idioma (handle con @, como aparece en la URL del canal:
// https://www.youtube.com/@portadosfundos).
//
// `npm run cache-channels` elige al azar VIDEOS_PER_CHANNEL videos de más de MIN_DURATION_SEC
// de cada canal y guarda sus transcripciones en Qdrant. Al buscar una palabra, primero se buscan
// clips en esos videos; si la palabra no aparece en ellos, se usa la búsqueda normal.
//
// Después de cambiar esta lista, vuelve a ejecutar `npm run cache-channels`.
export const PREFERRED_CHANNELS = {
  pt: ['@portadosfundos', '@canalgnt', '@BBCNewsBrasil', '@g1globo', '@VogalizandoaHistória', '@DWBrasil', '@paolacarosella'],
  en: ['@BBCNews', '@TomScottGo', '@DWDocumentary'],
  es: [],
  it: [],
  de: [],
  fr: [],
  ko: []
};

export const VIDEOS_PER_CHANNEL = 10;
// Solo videos de más de 10 minutos.
export const MIN_DURATION_SEC = 10 * 60;
