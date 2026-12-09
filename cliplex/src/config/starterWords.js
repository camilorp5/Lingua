// Palabras básicas con las que empieza la bóveda de un idioma. Se añaden una sola vez por
// perfil (ver useVault): si el usuario las borra, no vuelven.
// `phonetic` es la romanización; el significado se muestra en el idioma de la interfaz.
export const STARTER_WORDS = {
  ko: [
    { word: '안녕하세요', phonetic: 'annyeonghaseyo', dictionaryMeaning: { es: 'Hola (saludo formal)', en: 'Hello (polite greeting)', pt: 'Olá (cumprimento formal)', it: 'Salve (saluto formale)', de: 'Hallo (höfliche Begrüßung)' } },
    { word: '감사합니다', phonetic: 'gamsahamnida', dictionaryMeaning: { es: 'Gracias (formal)', en: 'Thank you (formal)', pt: 'Obrigado (formal)', it: 'Grazie (formale)', de: 'Danke (förmlich)' } },
    { word: '죄송합니다', phonetic: 'joesonghamnida', dictionaryMeaning: { es: 'Lo siento / Disculpe (formal)', en: 'I am sorry (formal)', pt: 'Desculpe (formal)', it: 'Mi dispiace (formale)', de: 'Es tut mir leid (förmlich)' } },
    { word: '괜찮아요', phonetic: 'gwaenchanayo', dictionaryMeaning: { es: 'Está bien / No pasa nada', en: 'It is okay / I am fine', pt: 'Tudo bem / Não tem problema', it: 'Va bene / Non fa niente', de: 'Schon gut / Kein Problem' } },
    { word: '사랑', phonetic: 'sarang', dictionaryMeaning: { es: 'Amor', en: 'Love', pt: 'Amor', it: 'Amore', de: 'Liebe' } },
    { word: '친구', phonetic: 'chingu', dictionaryMeaning: { es: 'Amigo/a', en: 'Friend', pt: 'Amigo/a', it: 'Amico/a', de: 'Freund/in' } },
    { word: '사람', phonetic: 'saram', dictionaryMeaning: { es: 'Persona', en: 'Person', pt: 'Pessoa', it: 'Persona', de: 'Mensch / Person' } },
    { word: '가족', phonetic: 'gajok', dictionaryMeaning: { es: 'Familia', en: 'Family', pt: 'Família', it: 'Famiglia', de: 'Familie' } },
    { word: '시간', phonetic: 'sigan', dictionaryMeaning: { es: 'Tiempo / Hora', en: 'Time / Hour', pt: 'Tempo / Hora', it: 'Tempo / Ora', de: 'Zeit / Stunde' } },
    { word: '오늘', phonetic: 'oneul', dictionaryMeaning: { es: 'Hoy', en: 'Today', pt: 'Hoje', it: 'Oggi', de: 'Heute' } },
    { word: '음식', phonetic: 'eumsik', dictionaryMeaning: { es: 'Comida', en: 'Food', pt: 'Comida', it: 'Cibo', de: 'Essen' } },
    { word: '학교', phonetic: 'hakgyo', dictionaryMeaning: { es: 'Escuela', en: 'School', pt: 'Escola', it: 'Scuola', de: 'Schule' } }
  ]
};
