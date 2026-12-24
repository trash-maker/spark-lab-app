import type { SparkVersion } from '@spark-lab/spark-dialect';
import type { TranslateRequest } from './translator.worker';
import { connectWorker } from './worker-client';

export interface Translator {
  translate: (sql: string, ansi: boolean, version: SparkVersion) => Promise<string>;
}

/** Avvia il worker con sqlglot; si risolve quando ha tradotto la prima query. */
export async function createTranslator(): Promise<Translator> {
  const worker = new Worker(new URL('./translator.worker.ts', import.meta.url), { type: 'module' });
  const call = connectWorker<TranslateRequest, string>(worker, 'Il traduttore non si è avviato.');
  const translate: Translator['translate'] = (sql, ansi, version) => call({ sql, ansi, version });
  try {
    await translate('SELECT 1', false, '4.3.0');
  } catch (error) {
    worker.terminate();
    throw error;
  }
  return { translate };
}
