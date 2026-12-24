import type { TranslateRequest } from './translator.worker';
import { connectWorker } from './worker-client';

export interface Translator {
  translate: (sql: string, ansi: boolean) => Promise<string>;
}

/** Avvia il worker con sqlglot; si risolve quando ha tradotto la prima query. */
export async function createTranslator(): Promise<Translator> {
  const worker = new Worker(new URL('./translator.worker.ts', import.meta.url), { type: 'module' });
  const call = connectWorker<TranslateRequest, string>(worker, 'Il traduttore non si è avviato.');
  const translate = (sql: string, ansi: boolean) => call({ sql, ansi });
  try {
    await translate('SELECT 1', false);
  } catch (error) {
    worker.terminate();
    throw error;
  }
  return { translate };
}
