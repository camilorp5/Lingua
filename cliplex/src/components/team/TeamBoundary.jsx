import { Component, lazy, Suspense } from 'react';
import { t } from '../../i18n/index.js';

const TeamView = lazy(() => import('./TeamView.jsx'));

// El chat se carga aparte y con su propia red de seguridad: si falla, el resto de la app sigue igual.
export default class TeamBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return <p role="alert" className="m-auto p-6 text-center text-sm text-slate-300">{t('No se pudo abrir Lingua Team. El resto de la app sigue funcionando.')}</p>;
    }
    return (
      <Suspense fallback={<p className="m-auto text-sm text-slate-400">{t('Abriendo Lingua Team…')}</p>}>
        <TeamView {...this.props} />
      </Suspense>
    );
  }
}
