import { useCallback, useEffect, useState } from 'react';

// El navegador dispara `beforeinstallprompt` una sola vez y muy pronto, a veces antes de que
// se monte el componente que muestra el botón. Por eso se captura aquí, al cargar el módulo,
// y los componentes se suscriben después.
let deferredPrompt = null;
const listeners = new Set();

function notify() {
  listeners.forEach((listener) => listener());
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
  });
}

function detectStandalone() {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
}

function detectIos() {
  if (typeof navigator === 'undefined') return false;
  const { userAgent, platform, maxTouchPoints } = navigator;
  // iPadOS se presenta como "MacIntel", pero con pantalla táctil.
  return /iPad|iPhone|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);
}

/**
 * Estado de instalación de la PWA.
 * - canPrompt: el navegador permite mostrar su diálogo de instalación (Android, Chrome, Edge…).
 * - isIos: Safari en iOS no tiene diálogo; hay que enseñar "Compartir → Añadir a inicio".
 * - isInstalled: la app ya se está ejecutando instalada.
 */
export default function usePwaInstall() {
  const [canPrompt, setCanPrompt] = useState(Boolean(deferredPrompt));
  const [isInstalled, setIsInstalled] = useState(detectStandalone);

  useEffect(() => {
    const update = () => {
      setCanPrompt(Boolean(deferredPrompt));
      setIsInstalled(detectStandalone());
    };
    listeners.add(update);
    return () => listeners.delete(update);
  }, []);

  const promptInstall = useCallback(async () => {
    if (!deferredPrompt) return false;
    const promptEvent = deferredPrompt;
    // El evento solo puede usarse una vez.
    deferredPrompt = null;
    notify();
    promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    return outcome === 'accepted';
  }, []);

  return { canPrompt, isIos: detectIos(), isInstalled, promptInstall };
}
