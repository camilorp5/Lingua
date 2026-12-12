// Lingua Music: artistas que cantan en cada idioma, con su país (código ISO) y géneros. Sirve
// para la sección «Artistas en {idioma}» y para recomendar canciones del mismo género que las
// que la persona ha escuchado.
//
// Géneros (claves fijas; el cliente los traduce):
//   pop · rock · urban (rap, hip hop, reggaetón, funk, trap) · regional (sertanejo, forró, cumbia,
//   regional mexicano, schlager, country, trot…) · singer (cantautores, MPB, chanson, baladas)
//   · electronic · rnb (R&B y soul)
export const MUSIC_GENRES = ['pop', 'rock', 'urban', 'regional', 'singer', 'electronic', 'rnb'];

const artist = (name, country, genres) => ({ name, country, genres });

export const MUSIC_ARTISTS = {
  pt: [
    artist('Anitta', 'BR', ['urban', 'pop']),
    artist('Marisa Monte', 'BR', ['singer', 'pop']),
    artist('Caetano Veloso', 'BR', ['singer']),
    artist('Djavan', 'BR', ['singer']),
    artist('Seu Jorge', 'BR', ['singer']),
    artist('Tribalistas', 'BR', ['singer', 'pop']),
    artist('Jorge & Mateus', 'BR', ['regional']),
    artist('Marília Mendonça', 'BR', ['regional']),
    artist('Gusttavo Lima', 'BR', ['regional']),
    artist('Luan Santana', 'BR', ['regional', 'pop']),
    artist('Luiz Gonzaga', 'BR', ['regional']),
    artist('Flávio José', 'BR', ['regional']),
    artist('Elba Ramalho', 'BR', ['regional', 'singer']),
    artist('Wesley Safadão', 'BR', ['regional']),
    artist('Ludmilla', 'BR', ['urban', 'pop']),
    artist('Matuê', 'BR', ['urban']),
    artist('Legião Urbana', 'BR', ['rock']),
    artist('Skank', 'BR', ['rock', 'pop'])
  ],
  es: [
    artist('Shakira', 'CO', ['pop', 'urban']),
    artist('Bad Bunny', 'PR', ['urban']),
    artist('Karol G', 'CO', ['urban']),
    artist('Rosalía', 'ES', ['pop', 'urban']),
    artist('Juanes', 'CO', ['pop', 'rock']),
    artist('Carlos Vives', 'CO', ['regional', 'pop']),
    artist('Natalia Lafourcade', 'MX', ['singer']),
    artist('Julieta Venegas', 'MX', ['pop', 'singer']),
    artist('Jesse & Joy', 'MX', ['pop']),
    artist('Maná', 'MX', ['rock', 'pop']),
    artist('Soda Stereo', 'AR', ['rock']),
    artist('Alejandro Sanz', 'ES', ['pop', 'singer']),
    artist('Pablo Alborán', 'ES', ['pop', 'singer']),
    artist('Peso Pluma', 'MX', ['regional', 'urban']),
    artist('Vicente Fernández', 'MX', ['regional'])
  ],
  en: [
    artist('Taylor Swift', 'US', ['pop', 'regional']),
    artist('Ed Sheeran', 'GB', ['pop', 'singer']),
    artist('Adele', 'GB', ['pop', 'singer']),
    artist('Billie Eilish', 'US', ['pop']),
    artist('Bruno Mars', 'US', ['pop', 'rnb']),
    artist('Beyoncé', 'US', ['rnb', 'pop']),
    artist('Dua Lipa', 'GB', ['pop', 'electronic']),
    artist('Coldplay', 'GB', ['rock', 'pop']),
    artist('Imagine Dragons', 'US', ['rock', 'pop']),
    artist('Arctic Monkeys', 'GB', ['rock']),
    artist('Eminem', 'US', ['urban']),
    artist('Luke Combs', 'US', ['regional']),
    artist('Calvin Harris', 'GB', ['electronic'])
  ],
  it: [
    artist('Laura Pausini', 'IT', ['pop', 'singer']),
    artist('Eros Ramazzotti', 'IT', ['pop']),
    artist('Tiziano Ferro', 'IT', ['pop', 'singer']),
    artist('Elisa', 'IT', ['pop', 'singer']),
    artist('Annalisa', 'IT', ['pop', 'electronic']),
    artist('Mahmood', 'IT', ['pop', 'urban']),
    artist('Jovanotti', 'IT', ['pop', 'urban']),
    artist('Sfera Ebbasta', 'IT', ['urban']),
    artist('Måneskin', 'IT', ['rock']),
    artist('Vasco Rossi', 'IT', ['rock']),
    artist('Andrea Bocelli', 'IT', ['singer']),
    artist('Ultimo', 'IT', ['singer', 'pop']),
    artist('Lucio Battisti', 'IT', ['singer'])
  ],
  de: [
    artist('Nena', 'DE', ['pop', 'rock']),
    artist('Mark Forster', 'DE', ['pop']),
    artist('Lea', 'DE', ['pop']),
    artist('Wincent Weiss', 'DE', ['pop']),
    artist('Tim Bendzko', 'DE', ['pop', 'singer']),
    artist('Herbert Grönemeyer', 'DE', ['singer', 'rock']),
    artist('Helene Fischer', 'DE', ['regional', 'pop']),
    artist('Rammstein', 'DE', ['rock']),
    artist('Die Toten Hosen', 'DE', ['rock']),
    artist('Peter Fox', 'DE', ['urban', 'pop']),
    artist('Cro', 'DE', ['urban', 'pop']),
    artist('Falco', 'AT', ['pop', 'urban']),
    artist('Kraftwerk', 'DE', ['electronic'])
  ],
  fr: [
    artist('Stromae', 'BE', ['pop', 'electronic']),
    artist('Angèle', 'BE', ['pop']),
    artist('Indila', 'FR', ['pop']),
    artist('Louane', 'FR', ['pop']),
    artist('Céline Dion', 'CA', ['pop', 'singer']),
    artist('Cœur de pirate', 'CA', ['singer', 'pop']),
    artist('Zaz', 'FR', ['singer']),
    artist('Vianney', 'FR', ['singer', 'pop']),
    artist('Édith Piaf', 'FR', ['singer']),
    artist('Jacques Brel', 'BE', ['singer']),
    artist('Aya Nakamura', 'FR', ['urban', 'rnb']),
    artist('GIMS', 'FR', ['urban', 'pop']),
    artist('Orelsan', 'FR', ['urban']),
    artist('Christine and the Queens', 'FR', ['pop', 'electronic'])
  ],
  ko: [
    artist('BTS', 'KR', ['pop', 'urban']),
    artist('BLACKPINK', 'KR', ['pop', 'urban']),
    artist('IU', 'KR', ['pop', 'singer']),
    artist('TWICE', 'KR', ['pop']),
    artist('NewJeans', 'KR', ['pop', 'rnb']),
    artist('SEVENTEEN', 'KR', ['pop']),
    artist('Stray Kids', 'KR', ['urban', 'pop']),
    artist('BIGBANG', 'KR', ['pop', 'urban']),
    artist('PSY', 'KR', ['pop', 'electronic']),
    artist('Epik High', 'KR', ['urban']),
    artist('Zion.T', 'KR', ['rnb']),
    artist('AKMU', 'KR', ['singer', 'pop']),
    artist('Lim Young-woong', 'KR', ['regional', 'singer'])
  ]
};

// Categorías de YouTube (topicDetails.topicCategories, enlaces a Wikipedia) → género.
const TOPIC_GENRES = {
  Pop_music: 'pop',
  Rock_music: 'rock',
  Hip_hop_music: 'urban',
  Reggae: 'urban',
  Electronic_music: 'electronic',
  Rhythm_and_blues: 'rnb',
  Soul_music: 'rnb',
  Country_music: 'regional'
};

/** Géneros de un video según sus categorías de YouTube. */
export function genresFromTopics(topicCategories) {
  const genres = new Set();
  for (const url of Array.isArray(topicCategories) ? topicCategories : []) {
    const genre = TOPIC_GENRES[String(url).split('/').pop()];
    if (genre) genres.add(genre);
  }
  return [...genres];
}

/** Nombre comparable: minúsculas, sin tildes ni signos. */
export function normalizeArtistName(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** ¿El artista de una canción ("Gusttavo Lima & Neymar") es este artista ("Gusttavo Lima")? */
export function isSameArtist(songArtist, name) {
  const song = normalizeArtistName(songArtist);
  const wanted = normalizeArtistName(name);
  if (!song || !wanted) return false;
  return ` ${song} `.includes(` ${wanted} `) || ` ${wanted} `.includes(` ${song} `);
}

/** El artista del catálogo que canta esta canción, si lo hay. */
export function findCatalogArtist(lang, songArtist) {
  return (MUSIC_ARTISTS[lang] || []).find((item) => isSameArtist(songArtist, item.name)) || null;
}
