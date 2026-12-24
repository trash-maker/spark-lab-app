import type { SparkVersion } from '@spark-lab/spark-dialect';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CheckedScript } from '../lib/issues';
import type { SyntaxRequest, SyntaxResponse } from '../runtime/syntax.worker';

/** Attesa dopo l'ultima modifica, per non segnalare errori a metà parola. */
const DELAY_MS = 400;

/**
 * Controlla lo script con la grammatica di Spark, in un worker per non rallentare la scrittura.
 * Restituisce l'ultimo testo controllato; `checking` è vero se non è ancora quello attuale.
 * Se il controllo non è disponibile non blocca: gli errori emergono comunque all'esecuzione.
 */
export function useSyntaxCheck(sql: string, version: SparkVersion): CheckedScript & { checking: boolean } {
  const [checked, setChecked] = useState<CheckedScript | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const latestRef = useRef<SyntaxRequest>({ sql, version });
  const isFirstRef = useRef(true);

  useEffect(() => {
    const worker = new Worker(new URL('../runtime/syntax.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    const settle = ({ errors, ...request }: SyntaxResponse) => {
      const latest = latestRef.current;
      if (request.sql === latest.sql && request.version === latest.version) setChecked({ ...request, errors: errors ?? [] });
    };
    worker.addEventListener('message', ({ data }: MessageEvent<SyntaxResponse>) => settle(data));
    worker.addEventListener('error', () => {
      workerRef.current = null;
      settle({ ...latestRef.current, errors: null });
    });
    return () => {
      worker.terminate();
      workerRef.current = null;
      isFirstRef.current = true;
    };
  }, []);

  useEffect(() => {
    const request = { sql, version };
    latestRef.current = request;
    const delay = isFirstRef.current ? 0 : DELAY_MS;
    isFirstRef.current = false;
    const timer = setTimeout(() => {
      if (workerRef.current) workerRef.current.postMessage(request);
      else setChecked({ ...request, errors: [] });
    }, delay);
    return () => clearTimeout(timer);
  }, [sql, version]);

  const checking = checked?.sql !== sql || checked.version !== version;
  return useMemo(() => ({ ...(checked ?? { sql, version, errors: [] }), checking }), [checked, checking, sql, version]);
}
