import type { DatabaseRequest, DatabaseRows } from './database.worker';
import { connectWorker } from './worker-client';

export interface Database {
  /** Le righe, con i valori già convertiti in testo dalla query. */
  query: (sql: string) => Promise<DatabaseRows>;
  registerText: (name: string, text: string) => Promise<void>;
}

/** Avvia il worker con DuckDB; si risolve quando risponde alla prima query. */
export async function openDatabase(): Promise<Database> {
  const worker = new Worker(new URL('./database.worker.ts', import.meta.url), { type: 'module' });
  const call = connectWorker<DatabaseRequest, DatabaseRows>(worker, 'DuckDB non si è avviato.');
  const query = (sql: string) => call({ sql });
  try {
    await query('SELECT 1');
  } catch (error) {
    worker.terminate();
    throw error;
  }
  return {
    query,
    registerText: async (name, text) => {
      const bytes = new TextEncoder().encode(text);
      await call({ file: name, bytes }, [bytes.buffer]);
    },
  };
}
