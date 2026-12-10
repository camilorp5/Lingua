// Leer del portapapeles una imagen copiada (o la dirección de una imagen) para la tarjeta.

const URL_PATTERN = /^https?:\/\/\S+$/i;

export function isImageAddress(text) {
  return URL_PATTERN.test(String(text || '').trim());
}

/**
 * Lee el portapapeles con la API asíncrona. Devuelve { blob } (imagen copiada), { url }
 * (dirección copiada) o null. Lanza si el navegador no lo permite.
 */
export async function readClipboardImage() {
  if (!navigator.clipboard?.read) throw Object.assign(new Error('unsupported'), { code: 'unsupported' });
  const items = await navigator.clipboard.read();
  for (const item of items) {
    const imageType = item.types.find((type) => type.startsWith('image/'));
    if (imageType) return { blob: await item.getType(imageType) };
  }
  for (const item of items) {
    if (!item.types.includes('text/plain')) continue;
    const text = await (await item.getType('text/plain')).text();
    if (isImageAddress(text)) return { url: text.trim() };
  }
  return null;
}

/** Lo mismo desde un evento `paste` (Ctrl/Cmd+V o "Pegar" del sistema). */
export function readPasteEvent(event) {
  const data = event.clipboardData;
  if (!data) return null;
  const file = [...(data.files || [])].find((item) => item.type.startsWith('image/'));
  if (file) return { blob: file };
  const text = data.getData('text/plain');
  return isImageAddress(text) ? { url: text.trim() } : null;
}

/** ¿Ya hay permiso para leer el portapapeles sin preguntar? (Chrome/Android) */
export async function canReadClipboardSilently() {
  try {
    const status = await navigator.permissions?.query({ name: 'clipboard-read' });
    return status?.state === 'granted';
  } catch {
    return false;
  }
}

/** Comprueba que una dirección carga como imagen (sin descargarla al dispositivo). */
export function checkImageAddress(url, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(false), timeoutMs);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img.naturalWidth > 0);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
    img.referrerPolicy = 'no-referrer';
    img.src = url;
  });
}

export function googleImagesUrl(word) {
  return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(word)}`;
}
