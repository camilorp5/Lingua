// Copia de seguridad de todos los datos locales de Lingua (perfiles, bóvedas, tarjetas SRS,
// evaluaciones, vídeos bloqueados y preferencias). Todo vive en localStorage bajo el prefijo
// `clipLex_`. En iPhone, la app instalada no comparte almacenamiento con Safari, así que esta
// copia es la forma de llevarse el progreso de un sitio a otro.
import { t } from '../i18n/index.js';

const STORAGE_PREFIX = 'clipLex_';
const BACKUP_APP = 'lingua';
const BACKUP_VERSION = 1;

function getLinguaKeys() {
  const keys = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key?.startsWith(STORAGE_PREFIX)) keys.push(key);
  }
  return keys;
}

export function createBackup() {
  const data = {};
  getLinguaKeys().forEach((key) => {
    data[key] = localStorage.getItem(key);
  });
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    data
  };
}

export function downloadBackup() {
  const backup = createBackup();
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `lingua-copia-${backup.exportedAt.slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Safari necesita que la URL siga viva un momento después del clic.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return Object.keys(backup.data).length;
}

export function parseBackup(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(t('El archivo no es una copia de Lingua válida.'));
  }
  if (parsed?.app !== BACKUP_APP || typeof parsed.data !== 'object' || parsed.data === null) {
    throw new Error(t('El archivo no es una copia de Lingua válida.'));
  }
  if (parsed.version > BACKUP_VERSION) {
    throw new Error(t('Esta copia es de una versión más nueva de Lingua. Actualiza la app e inténtalo de nuevo.'));
  }
  const entries = Object.entries(parsed.data)
    .filter(([key, value]) => key.startsWith(STORAGE_PREFIX) && typeof value === 'string');
  if (!entries.length) throw new Error(t('La copia no contiene datos.'));
  return { exportedAt: parsed.exportedAt, entries };
}

// Reemplaza los datos actuales por los de la copia. Después hay que recargar la app para que
// los hooks lean el nuevo estado.
export function restoreBackup({ entries }) {
  getLinguaKeys().forEach((key) => localStorage.removeItem(key));
  entries.forEach(([key, value]) => localStorage.setItem(key, value));
}

// Pide al navegador que no borre localStorage por falta de espacio o inactividad. En Chrome
// suele concederse a apps instaladas; Safari lo ignora o lo concede en silencio.
export async function requestPersistentStorage() {
  try {
    if (await navigator.storage?.persisted?.()) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
