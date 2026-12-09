import { useSyncExternalStore } from 'react';

// Encuadre de los videos ('height' = Alto, 'width' = Ancho), compartido por todos los reels:
// al cambiarlo en un video cambia en todos, y se recuerda en este navegador.
const STORAGE_KEY = 'clipLex_fit_mode';
const FIT_MODES = ['height', 'width'];
const listeners = new Set();
let fitMode = null;

// Sin elección guardada: en computador (puntero fino con hover) horizontal; en celular y
// tablet, vertical.
function getDefaultFitMode() {
  if (typeof window === 'undefined' || !window.matchMedia) return 'height';
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches ? 'width' : 'height';
}

function getFitMode() {
  if (fitMode) return fitMode;
  let saved = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch {
    // localStorage no disponible: se usa el valor por defecto.
  }
  fitMode = FIT_MODES.includes(saved) ? saved : getDefaultFitMode();
  return fitMode;
}

function setFitMode(nextMode) {
  if (!FIT_MODES.includes(nextMode) || nextMode === getFitMode()) return;
  fitMode = nextMode;
  try {
    localStorage.setItem(STORAGE_KEY, nextMode);
  } catch {
    // Sin almacenamiento: el cambio vale hasta recargar la página.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export default function useFitMode() {
  return [useSyncExternalStore(subscribe, getFitMode, () => 'height'), setFitMode];
}
