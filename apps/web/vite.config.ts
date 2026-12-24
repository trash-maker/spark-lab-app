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
  optimizeDeps: {
    exclude: ['pyodide'],
    // Le usano solo i worker e i caricamenti a richiesta: scoperte tardi, farebbero ricaricare la pagina durante lo sviluppo.
    include: ['@duckdb/duckdb-wasm/blocking', 'apache-arrow', '@spark-lab/spark-dialect > antlr4', '@spark-lab/sources > hyparquet', '@spark-lab/sources > hyparquet-compressors', '@spark-lab/sources > hyparquet-writer'],
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Il pacchetto non espone la versione sincrona per il browser: "blocking" indica solo quella per Node.
      '@duckdb/duckdb-wasm/blocking': fileURLToPath(new URL('./duckdb-browser-blocking.mjs', import.meta.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm'))),
    },
  },
});
