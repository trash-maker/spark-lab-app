import { Suspense, lazy, useLayoutEffect } from 'react';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';
import { PageLoader } from '@/components/page-loader';
import { HomePage } from '@/pages/home/HomePage';
import { NotFoundPage } from '@/pages/not-found/NotFoundPage';
import { routes } from './routes';

// L'editor pesa molto più della home: si scarica solo quando serve.
const PipelinePage = lazy(() => import('@/pages/pipeline/PipelinePage').then((module) => ({ default: module.PipelinePage })));

/** Ogni pagina si apre dall'inizio, anche se si arriva dal fondo di un'altra. */
function ScrollToTop() {
  const { pathname } = useLocation();
  // Con le graffe: nei browser recenti scrollTo dà una promessa, che React non accetta come risultato.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

export function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <ScrollToTop />
      <Routes>
        <Route path={routes.home} element={<HomePage />} />
        <Route
          path={routes.editor}
          element={
            // Oltre al codice, la pagina aspetta il lavoro salvato nel browser.
            <Suspense fallback={<PageLoader text="Apro l’editor…" />}>
              <PipelinePage />
            </Suspense>
          }
        />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}
