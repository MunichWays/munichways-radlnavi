import React, {lazy, Suspense} from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { initLanguage, t } from './i18n';
const App = lazy(() => import('./App'));
const PublicJunctionReview = lazy(() => import('./PublicJunctionReview'));
const junctionReview = /^\/kreuzungspruefung\/?$/.test(window.location.pathname);
// The public junction map stays German (issue #37).
if (!junctionReview) initLanguage();

const root = createRoot(document.getElementById('root') as Element);

root.render(
  <React.StrictMode>
    <Suspense fallback={<p>{t('common.loading')}</p>}>
      {junctionReview ? <PublicJunctionReview /> : <App />}
    </Suspense>
  </React.StrictMode>
);
