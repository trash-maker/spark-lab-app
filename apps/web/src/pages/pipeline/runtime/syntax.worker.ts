import type { SparkVersion } from '@spark-lab/spark-dialect';
import { checkScript, loadGrammar, type GrammarCheck, type StatementError } from '@spark-lab/spark-dialect/grammar';

export interface SyntaxRequest {
  sql: string;
  version: SparkVersion;
}

/** `errors` è null se il controllo non è riuscito. */
export type SyntaxResponse = SyntaxRequest & { errors: StatementError[] | null };

const grammars = new Map<SparkVersion, Promise<GrammarCheck>>();

self.addEventListener('message', async ({ data }: MessageEvent<SyntaxRequest>) => {
  const { sql, version } = data;
  let errors: StatementError[] | null = null;
  try {
    if (!grammars.has(version)) grammars.set(version, loadGrammar(version));
    errors = checkScript(sql, await grammars.get(version)!);
  } catch (error) {
    // Al prossimo controllo si riprova a scaricare la grammatica.
    grammars.delete(version);
    console.error('Controllo della sintassi non riuscito', error);
  }
  self.postMessage({ sql, version, errors } satisfies SyntaxResponse);
});
