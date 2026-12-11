import { useEffect, useState } from 'react';
import { t } from '../i18n/index.js';

// Animación de entrada con el logo (unos 2,7 s). La app se monta debajo a la vez, así que el
// primer video ya se está cargando mientras se ve. Se puede saltar tocando la pantalla y no se
// repite al recargar dentro de la misma sesión (por ejemplo, tras una actualización de la PWA).
const SESSION_KEY = 'clipLex_splashShown';
const DURATION_MS = 2700;
const REDUCED_DURATION_MS = 1200;
const EXIT_MS = 450;

function shouldShowSplash() {
  try {
    return sessionStorage.getItem(SESSION_KEY) !== '1';
  } catch {
    return true;
  }
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

export default function SplashScreen() {
  const [visible, setVisible] = useState(shouldShowSplash);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (!visible) return undefined;
    try {
      sessionStorage.setItem(SESSION_KEY, '1');
    } catch {
      // Sin sessionStorage la animación simplemente se repetirá.
    }
    const total = prefersReducedMotion() ? REDUCED_DURATION_MS : DURATION_MS;
    const leaveTimer = setTimeout(() => setLeaving(true), total - EXIT_MS);
    const hideTimer = setTimeout(() => setVisible(false), total);
    return () => {
      clearTimeout(leaveTimer);
      clearTimeout(hideTimer);
    };
  }, [visible]);

  if (!visible) return null;

  const skip = () => {
    setLeaving(true);
    setTimeout(() => setVisible(false), EXIT_MS);
  };

  return (
    <div
      className={`splash ${leaving ? 'splash--leaving' : ''}`}
      onClick={skip}
      role="presentation"
      aria-hidden="true"
    >
      <div className="splash__glow" />
      <svg className="splash__logo" viewBox="112 112 288 288" width="128" height="128">
        <rect className="splash__tile" x="112" y="112" width="288" height="288" rx="72" fill="#fbbf24" />
        <rect className="splash__l-stem" x="184" y="168" width="52" height="176" fill="#020617" />
        <rect className="splash__l-base" x="184" y="292" width="148" height="52" fill="#020617" />
        <path className="splash__play" d="M300 168l52 30-52 30z" fill="#020617" />
      </svg>
      <div className="splash__word">
        {'Lingua'.split('').map((letter, index) => (
          <span key={index} style={{ animationDelay: `${1050 + index * 70}ms` }}>{letter}</span>
        ))}
      </div>
      <p className="splash__tagline">{t('Aprende idiomas con clips reales')}</p>
    </div>
  );
}
