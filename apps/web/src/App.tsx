import { Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { NotFoundPage } from '@/pages/not-found/NotFoundPage';
import { PipelinePage } from '@/pages/pipeline/PipelinePage';
import { routes } from './routes';

export function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <Routes>
        <Route
          path={routes.pipeline}
          element={
            // La pagina aspetta il lavoro salvato nel browser: pochi millisecondi.
            <Suspense fallback={null}>
              <PipelinePage />
            </Suspense>
          }
         />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}
