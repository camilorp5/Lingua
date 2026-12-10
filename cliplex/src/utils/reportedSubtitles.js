// Videos cuyos subtítulos ya reportó este dispositivo: el menú ⋮ muestra "Reportado" en vez de
// dejar enviar el mismo reporte otra vez. Va en localStorage (y por tanto en la copia de seguridad).
const STORAGE_KEY = 'clipLex_reported_subtitles';
const MAX_ENTRIES = 500;

function readReported() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export function hasReportedSubtitles(videoId) {
  return Boolean(videoId) && readReported().includes(videoId);
}

export function rememberReportedSubtitles(videoId) {
  if (!videoId) return;
  const reported = readReported().filter((id) => id !== videoId);
  reported.push(videoId);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(reported.slice(-MAX_ENTRIES)));
  } catch {
    // Sin localStorage: solo se pierde el aviso de "ya reportado".
  }
}
