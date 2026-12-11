// Reduce una imagen subida por el usuario a una miniatura JPEG (data URL) para guardarla en el
// dispositivo sin ocupar mucho (~20–40 KB).
import { t } from '../i18n/index.js';
export const MAX_IMAGE_SIDE = 320;

export function resizeImageFile(file, { maxSide = MAX_IMAGE_SIDE, quality = 0.75 } = {}) {
  return new Promise((resolve, reject) => {
    if (!file?.type?.startsWith('image/')) {
      reject(new Error(t('El archivo no es una imagen.')));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const context = canvas.getContext('2d');
      // JPEG no tiene transparencia: el fondo de los PNG transparentes sería negro. Se pinta
      // el azul oscuro de Lingua debajo.
      context.fillStyle = '#0f172a';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(t('No se pudo leer la imagen.')));
    };
    img.src = url;
  });
}
