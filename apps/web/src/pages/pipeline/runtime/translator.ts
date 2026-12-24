import type { TranslateRequest, TranslateResponse } from './translator.worker';

export interface Translator {
  translate: (sql: string, ansi: boolean) => Promise<string>;
}

/** Avvia il worker con sqlglot; si risolve quando ha tradotto la prima query. */
export async function createTranslator(): Promise<Translator> {
  const worker = new Worker(new URL('./translator.worker.ts', import.meta.url), { type: 'module' });
  const waiting = new Map<number, { resolve: (sql: string) => void; reject: (error: Error) => void }>();
  let nextId = 0;

  worker.addEventListener('message', ({ data }: MessageEvent<TranslateResponse>) => {
    const request = waiting.get(data.id);
    waiting.delete(data.id);
    if ('error' in data) request?.reject(new Error(data.error));
    else request?.resolve(data.sql);
  });
  worker.addEventListener('error', (event) => {
    for (const request of waiting.values()) request.reject(new Error(event.message || 'Il traduttore non si è avviato.'));
    waiting.clear();
  });

  const translate = (sql: string, ansi: boolean) =>
    new Promise<string>((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, sql, ansi } satisfies TranslateRequest);
    });

  try {
    await translate('SELECT 1', false);
  } catch (error) {
    worker.terminate();
    throw error;
  }
  return { translate };
}
