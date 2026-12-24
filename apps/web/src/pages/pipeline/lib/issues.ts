import { checkSyntax, lineAt, type SparkVersion, type SyntaxIssue } from '@spark-lab/spark-dialect';
import type { StatementError } from '@spark-lab/spark-dialect/grammar';

/** Esito della grammatica di Spark su uno script. */
export interface CheckedScript {
  sql: string;
  version: SparkVersion;
  errors: StatementError[];
}

/**
 * Unisce i problemi dello script agli errori della grammatica, tenendo per ogni istruzione i più utili:
 * "QUALIFY non è disponibile in 3.5.3" spiega più di un errore di sintassi, che a sua volta spiega
 * più di "istruzione non supportata".
 */
export function mergeIssues(issues: readonly SyntaxIssue[], { sql, version, errors }: CheckedScript): SyntaxIssue[] {
  const within = (issue: SyntaxIssue, { statement }: StatementError) => issue.start >= statement.start && issue.start < statement.end;
  const features = checkSyntax(sql, version);
  const relevant = errors.filter((error) => !features.some((feature) => within(feature, error)));
  return [
    ...issues.filter((issue) => !relevant.some((error) => within(issue, error))),
    ...relevant.map(({ start, end, message }) => ({ line: lineAt(sql, start), start, end, message })),
  ].sort((a, b) => a.start - b.start);
}
