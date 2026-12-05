// Contenido de la flashcard de una palabra de la bóveda, siempre en el idioma de la palabra.
// Si el usuario la editó, manda su versión; si no, la generada por IA al añadir la palabra.
// (El significado del diccionario no se usa: es una traducción al idioma de la interfaz.)
export function getCardContent(wordEntry) {
  const card = wordEntry?.card;
  const generated = wordEntry?.aiCard;
  return {
    front: card?.front?.trim() || wordEntry?.word || '',
    meaning: card ? card.meaning || '' : generated?.meaning || '',
    example: card ? card.example || '' : generated?.example || '',
    isEdited: Boolean(card)
  };
}

// La palabra aún no tiene contenido: ni editado por el usuario ni generado.
export function needsGeneratedContent(wordEntry) {
  return Boolean(wordEntry?.word) && !wordEntry.card && !wordEntry.aiCard;
}

export function getWordKey(wordEntry) {
  return (wordEntry?.word || '').toLocaleLowerCase();
}
