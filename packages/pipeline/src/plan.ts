import { checkSyntax, lineAt, parseScript, type QueryStatement, type SourceStatement, type SparkVersion, type SyntaxIssue } from '@spark-lab/spark-dialect';

interface NodeBase {
  /** Nome della vista in minuscolo (Spark non distingue le maiuscole), o `query_N` per le query senza nome. */
  id: string;
  name: string;
  line: number;
  /** Id dei nodi da cui legge. */
  dependsOn: string[];
}

export interface SourceNode extends NodeBase {
  kind: 'source';
  statement: SourceStatement;
}

export interface StepNode extends NodeBase {
  kind: 'step';
  statement: QueryStatement;
}

export type PipelineNode = SourceNode | StepNode;

export interface PipelinePlan {
  /** In ordine di esecuzione: quello dello script. */
  nodes: PipelineNode[];
  /** Problemi da risolvere prima di eseguire. */
  issues: SyntaxIssue[];
}

/** Ricava dallo script il grafo delle sorgenti e degli step. */
export function buildPlan(script: string, version: SparkVersion): PipelinePlan {
  const nodes: PipelineNode[] = [];
  const issues = checkSyntax(script, version);
  const known = new Set<string>();
  let queries = 0;

  for (const statement of parseScript(script)) {
    const { line, start } = statement;
    // Dei problemi che riguardano tutta l'istruzione si evidenzia la prima riga.
    const whole = { line, start, end: start + statement.sql.split('\n', 1)[0]!.length };
    if (statement.kind === 'unsupported') {
      // Se la riga ha già un problema di sintassi, il motivo generico non aggiunge nulla.
      if (!issues.some((issue) => issue.line === line)) issues.push({ ...whole, message: statement.reason });
      continue;
    }
    const name = statement.name ?? `query_${++queries}`;
    const id = name.toLowerCase();
    if (known.has(id)) {
      issues.push({ ...whole, message: `La vista ${name} è definita due volte: usa nomi diversi.` });
      continue;
    }
    if (statement.kind === 'source') {
      nodes.push({ kind: 'source', id, name, line, dependsOn: [], statement });
    } else {
      const missing = statement.reads.filter((read) => !known.has(read));
      for (const read of missing) {
        const at = statement.readsAt[read]!;
        issues.push({ line: lineAt(script, at.start), ...at, message: `${name} legge ${read}, che non è definita prima.` });
      }
      nodes.push({ kind: 'step', id, name, line, dependsOn: statement.reads.filter((read) => known.has(read)), statement });
    }
    known.add(id);
  }
  return { nodes, issues: issues.sort((a, b) => a.line - b.line) };
}
