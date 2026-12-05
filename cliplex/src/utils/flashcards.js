// Contenido de la flashcard de una palabra de la bóveda.
// Si el usuario aún no la editó, el frente es la palabra y el significado sale del diccionario guardado.
export function getCardContent(wordEntry, uiLang) {
  const meanings = wordEntry?.dictionaryMeaning || {};
  const defaultMeaning = meanings[uiLang] || Object.values(meanings).find(Boolean) || '';
  const card = wordEntry?.card;
  return {
    front: card?.front?.trim() || wordEntry?.word || '',
    meaning: card ? card.meaning || '' : defaultMeaning,
    example: card?.example || '',
    isEdited: Boolean(card)
  };
}

export function getWordKey(wordEntry) {
  return (wordEntry?.word || '').toLocaleLowerCase();
}
