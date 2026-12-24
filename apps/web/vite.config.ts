import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Percorso base di pubblicazione: "/" in locale, "/spark-lab-app/" su GitHub Pages.
// Impostato dalla CI tramite la variabile d'ambiente BASE_PATH.
const base = process.env.BASE_PATH ?? '/';

export default defineConfig({
  base: base.endsWith('/') ? base : `${base}/`,
  plugins: [react()],
  // Il traduttore gira in un worker che importa Pyodide a runtime.
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['pyodide'] },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
});
