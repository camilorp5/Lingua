// ¿Hay que ahorrar datos? Sí si el usuario activó "Ahorro de datos" en el navegador/sistema o
// la red es 2G. Entonces no se precarga el siguiente video y la calidad se limita a 720p.
// (navigator.connection solo existe en Chrome/Android; en iOS siempre devuelve false.)
export function shouldSaveData() {
  const connection = typeof navigator !== 'undefined' ? navigator.connection : null;
  if (!connection) return false;
  return Boolean(connection.saveData) || ['slow-2g', '2g'].includes(connection.effectiveType);
}
