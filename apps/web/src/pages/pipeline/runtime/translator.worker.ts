import { loadPyodide } from 'pyodide';
import type { SparkVersion } from '@spark-lab/spark-dialect';
import wheelUrl from '@spark-lab/spark-dialect/sqlglot.whl?url';
import jsonSchemaPy from '@spark-lab/spark-dialect/json_schema.py?raw';
import translatePy from '@spark-lab/spark-dialect/translate.py?raw';
import { serve } from './worker-client';

export interface TranslateRequest {
  sql: string;
  ansi: boolean;
  version: SparkVersion;
}

type Translate = (sql: string, ansi: boolean, version: SparkVersion) => string;

async function load(): Promise<Translate> {
  const [pyodide, wheel] = await Promise.all([
    loadPyodide({ indexURL: new URL(`${import.meta.env.BASE_URL}pyodide/`, self.location.origin).href }),
    fetch(wheelUrl).then((response) => {
      if (!response.ok) throw new Error(`sqlglot non disponibile (HTTP ${response.status})`);
      return response.arrayBuffer();
    }),
  ]);
  pyodide.unpackArchive(wheel, 'wheel');
  // translate.py lo importa come modulo.
  pyodide.FS.writeFile('json_schema.py', jsonSchemaPy);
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

serve<TranslateRequest, string>(async ({ sql, ansi, version }) => (await ready)(sql, ansi, version), describe);
