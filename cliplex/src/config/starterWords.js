// Palabras básicas con las que empieza la bóveda de cada idioma (ver useVault). Se añaden una
// sola vez por perfil e idioma, hasta que la bóveda tenga MIN_STARTER_WORDS palabras: si el
// usuario las borra, no vuelven, y un idioma que ya tiene suficientes palabras no se toca.
// `phonetic` es la pronunciación (romanización en coreano); el significado se muestra en el
// idioma de la interfaz.
export const MIN_STARTER_WORDS = 10;

// Significado de cada concepto en los idiomas de la interfaz.
const MEANINGS = {
  hello: { en: 'Hello', es: 'Hola', pt: 'Olá', it: 'Ciao / Salve', de: 'Hallo', fr: 'Bonjour' },
  thanks: { en: 'Thank you', es: 'Gracias', pt: 'Obrigado', it: 'Grazie', de: 'Danke', fr: 'Merci' },
  friend: { en: 'Friend', es: 'Amigo/a', pt: 'Amigo/a', it: 'Amico/a', de: 'Freund/in', fr: 'Ami(e)' },
  family: { en: 'Family', es: 'Familia', pt: 'Família', it: 'Famiglia', de: 'Familie', fr: 'Famille' },
  time: { en: 'Time', es: 'Tiempo', pt: 'Tempo', it: 'Tempo', de: 'Zeit', fr: 'Temps' },
  today: { en: 'Today', es: 'Hoy', pt: 'Hoje', it: 'Oggi', de: 'Heute', fr: 'Aujourd’hui' },
  house: { en: 'House / Home', es: 'Casa', pt: 'Casa', it: 'Casa', de: 'Haus', fr: 'Maison' },
  food: { en: 'Food', es: 'Comida', pt: 'Comida', it: 'Cibo', de: 'Essen', fr: 'Nourriture' },
  work: { en: 'Work', es: 'Trabajo', pt: 'Trabalho', it: 'Lavoro', de: 'Arbeit', fr: 'Travail' },
  school: { en: 'School', es: 'Escuela', pt: 'Escola', it: 'Scuola', de: 'Schule', fr: 'École' },
  happy: { en: 'Happy', es: 'Feliz', pt: 'Feliz', it: 'Felice', de: 'Glücklich', fr: 'Heureux / Heureuse' }
};

// [palabra, pronunciación, concepto]. El significado en el propio idioma se omite.
function buildStarters(language, entries) {
  return entries.map(([word, phonetic, concept]) => {
    const dictionaryMeaning = { ...MEANINGS[concept] };
    delete dictionaryMeaning[language];
    return { word, phonetic, dictionaryMeaning };
  });
}

export const STARTER_WORDS = {
  en: buildStarters('en', [
    ['thank you', '/ˈθæŋk juː/', 'thanks'],
    ['friend', '/frɛnd/', 'friend'],
    ['family', '/ˈfæməli/', 'family'],
    ['time', '/taɪm/', 'time'],
    ['today', '/təˈdeɪ/', 'today'],
    ['house', '/haʊs/', 'house'],
    ['food', '/fuːd/', 'food'],
    ['work', '/wɜːrk/', 'work'],
    ['school', '/skuːl/', 'school'],
    ['happy', '/ˈhæpi/', 'happy']
  ]),
  es: buildStarters('es', [
    ['gracias', '/ˈɡɾasjas/', 'thanks'],
    ['amigo', '/aˈmiɣo/', 'friend'],
    ['familia', '/faˈmilja/', 'family'],
    ['tiempo', '/ˈtjempo/', 'time'],
    ['hoy', '/oi/', 'today'],
    ['casa', '/ˈkasa/', 'house'],
    ['comida', '/koˈmiða/', 'food'],
    ['trabajo', '/tɾaˈβaxo/', 'work'],
    ['escuela', '/esˈkwela/', 'school'],
    ['feliz', '/feˈlis/', 'happy']
  ]),
  pt: buildStarters('pt', [
    ['obrigado', '/obɾiˈɡadu/', 'thanks'],
    ['amigo', '/aˈmiɡu/', 'friend'],
    ['família', '/faˈmiljɐ/', 'family'],
    ['tempo', '/ˈtẽpu/', 'time'],
    ['hoje', '/ˈoʒi/', 'today'],
    ['casa', '/ˈkazɐ/', 'house'],
    ['comida', '/koˈmidɐ/', 'food'],
    ['trabalho', '/tɾaˈbaʎu/', 'work'],
    ['escola', '/isˈkɔlɐ/', 'school'],
    ['feliz', '/feˈlis/', 'happy']
  ]),
  it: buildStarters('it', [
    ['grazie', '/ˈɡrattsje/', 'thanks'],
    ['amico', '/aˈmiko/', 'friend'],
    ['famiglia', '/faˈmiʎʎa/', 'family'],
    ['tempo', '/ˈtɛmpo/', 'time'],
    ['oggi', '/ˈɔddʒi/', 'today'],
    ['casa', '/ˈkaza/', 'house'],
    ['cibo', '/ˈtʃibo/', 'food'],
    ['lavoro', '/laˈvoro/', 'work'],
    ['scuola', '/ˈskwɔla/', 'school'],
    ['felice', '/feˈlitʃe/', 'happy']
  ]),
  de: buildStarters('de', [
    ['danke', '/ˈdaŋkə/', 'thanks'],
    ['Freund', '/fʁɔʏnt/', 'friend'],
    ['Familie', '/faˈmiːli̯ə/', 'family'],
    ['Zeit', '/tsaɪt/', 'time'],
    ['heute', '/ˈhɔʏtə/', 'today'],
    ['Haus', '/haʊs/', 'house'],
    ['Essen', '/ˈɛsn̩/', 'food'],
    ['Arbeit', '/ˈaʁbaɪt/', 'work'],
    ['Schule', '/ˈʃuːlə/', 'school'],
    ['glücklich', '/ˈɡlʏklɪç/', 'happy']
  ]),
  fr: buildStarters('fr', [
    ['bonjour', '/bɔ̃.ʒuʁ/', 'hello'],
    ['merci', '/mɛʁ.si/', 'thanks'],
    ['ami', '/a.mi/', 'friend'],
    ['famille', '/fa.mij/', 'family'],
    ['temps', '/tɑ̃/', 'time'],
    ['maison', '/mɛ.zɔ̃/', 'house'],
    ['nourriture', '/nu.ʁi.tyʁ/', 'food'],
    ['travail', '/tʁa.vaj/', 'work'],
    ['école', '/e.kɔl/', 'school'],
    ['heureux', '/ø.ʁø/', 'happy']
  ]),
  ko: [
    { word: '안녕하세요', phonetic: 'annyeonghaseyo', dictionaryMeaning: { es: 'Hola (saludo formal)', en: 'Hello (polite greeting)', pt: 'Olá (cumprimento formal)', it: 'Salve (saluto formale)', de: 'Hallo (höfliche Begrüßung)', fr: 'Bonjour (salutation polie)' } },
    { word: '감사합니다', phonetic: 'gamsahamnida', dictionaryMeaning: { es: 'Gracias (formal)', en: 'Thank you (formal)', pt: 'Obrigado (formal)', it: 'Grazie (formale)', de: 'Danke (förmlich)', fr: 'Merci (formel)' } },
    { word: '죄송합니다', phonetic: 'joesonghamnida', dictionaryMeaning: { es: 'Lo siento / Disculpe (formal)', en: 'I am sorry (formal)', pt: 'Desculpe (formal)', it: 'Mi dispiace (formale)', de: 'Es tut mir leid (förmlich)', fr: 'Je suis désolé (formel)' } },
    { word: '괜찮아요', phonetic: 'gwaenchanayo', dictionaryMeaning: { es: 'Está bien / No pasa nada', en: 'It is okay / I am fine', pt: 'Tudo bem / Não tem problema', it: 'Va bene / Non fa niente', de: 'Schon gut / Kein Problem', fr: 'Ça va / Ce n’est pas grave' } },
    { word: '사랑', phonetic: 'sarang', dictionaryMeaning: { es: 'Amor', en: 'Love', pt: 'Amor', it: 'Amore', de: 'Liebe', fr: 'Amour' } },
    { word: '친구', phonetic: 'chingu', dictionaryMeaning: { ...MEANINGS.friend } },
    { word: '사람', phonetic: 'saram', dictionaryMeaning: { es: 'Persona', en: 'Person', pt: 'Pessoa', it: 'Persona', de: 'Mensch / Person', fr: 'Personne' } },
    { word: '가족', phonetic: 'gajok', dictionaryMeaning: { ...MEANINGS.family } },
    { word: '시간', phonetic: 'sigan', dictionaryMeaning: { es: 'Tiempo / Hora', en: 'Time / Hour', pt: 'Tempo / Hora', it: 'Tempo / Ora', de: 'Zeit / Stunde', fr: 'Temps / Heure' } },
    { word: '오늘', phonetic: 'oneul', dictionaryMeaning: { ...MEANINGS.today } },
    { word: '음식', phonetic: 'eumsik', dictionaryMeaning: { ...MEANINGS.food } },
    { word: '학교', phonetic: 'hakgyo', dictionaryMeaning: { ...MEANINGS.school } }
  ]
};

/**
 * Palabras iniciales que le faltan a una bóveda: todas si está vacía; si ya tiene palabras,
 * solo las necesarias para llegar a MIN_STARTER_WORDS; ninguna si ya llega a ese mínimo.
 */
export function getMissingStarterWords(language, vaultWords = []) {
  const starters = STARTER_WORDS[language] || [];
  if (vaultWords.length >= MIN_STARTER_WORDS) return [];
  const saved = new Set(vaultWords.map((item) => item.word.toLowerCase()));
  const missing = starters.filter((item) => !saved.has(item.word.toLowerCase()));
  return vaultWords.length ? missing.slice(0, MIN_STARTER_WORDS - vaultWords.length) : missing;
}
