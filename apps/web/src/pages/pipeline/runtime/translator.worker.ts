import { loadPyodide } from 'pyodide';
import wheelUrl from '@spark-lab/spark-dialect/sqlglot.whl?url';
import translatePy from '@spark-lab/spark-dialect/translate.py?raw';

export interface TranslateRequest {
  id: number;
  sql: string;
  ansi: boolean;
}

export type TranslateResponse = { id: number; sql: string } | { id: number; error: string };

type Translate = (sql: string, ansi: boolean) => string;

async function load(): Promise<Translate> {
  const [pyodide, wheel] = await Promise.all([
    loadPyodide({ indexURL: new URL(`${import.meta.env.BASE_URL}pyodide/`, self.location.origin).href }),
    fetch(wheelUrl).then((response) => {
      if (!response.ok) throw new Error(`sqlglot non disponibile (HTTP ${response.status})`);
      return response.arrayBuffer();
    }),
  ]);
  pyodide.unpackArchive(wheel, 'wheel');
  pyodide.runPython(translatePy);
  return pyodide.globals.get('translate') as Translate;
}

const ready = load();

/** Dall'errore Python tiene solo l'ultima eccezione, senza i codici colore del terminale. */
function describe(error: unknown): string {
  const text = (error instanceof Error ? error.message : String(error)).replace(/\u001b\[[0-9;]*m/g, '').trim();
  const start = text.lastIndexOf('\nsqlglot.errors.');
  return start >= 0 ? text.slice(start + 1).replace(/^[\w.]+: /, '') : text;
}

self.addEventListener('message', async ({ data }: MessageEvent<TranslateRequest>) => {
  let response: TranslateResponse;
  try {
    const translate = await ready;
    response = { id: data.id, sql: translate(data.sql, data.ansi) };
  } catch (error) {
    response = { id: data.id, error: describe(error) };
  }
  self.postMessage(response);
});
