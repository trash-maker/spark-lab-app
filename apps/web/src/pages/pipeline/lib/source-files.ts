import type { PipelinePlan } from '@spark-lab/pipeline';
import { guessDelimiter, parseCsv } from '@spark-lab/sources';
import type { SyntaxIssue } from '@spark-lab/spark-dialect';
import { CSV_OPTIONS } from './csv-source';

/** Un CSV caricato: righe grezze, intestazione compresa. */
export interface SourceFile {
  name: string;
  delimiter: string;
  rows: string[][];
}

export type SourceFiles = Readonly<Record<string, SourceFile>>;

export function readCsvFile(name: string, text: string): SourceFile {
  const delimiter = guessDelimiter(text);
  return { name, delimiter, rows: parseCsv(text, { delimiter }) };
}

/** Il file si cerca per nome: nel browser le cartelle del percorso non esistono. */
export const fileNameOf = (path: string): string => path.split(/[\\/]/).pop() ?? path;

/** Problemi delle letture: formato, opzioni o file mancanti. */
export function checkSources(plan: PipelinePlan, files: SourceFiles): SyntaxIssue[] {
  const issues: SyntaxIssue[] = [];
  for (const node of plan.nodes) {
    if (node.kind !== 'source') continue;
    const { name } = node;
    const { format, options, line, start, sql } = node.statement;
    const at = { line, start, end: start + sql.split('\n', 1)[0]!.length };
    if (format !== 'csv') {
      issues.push({ ...at, message: `${name}: il formato ${format} non è ancora supportato, per ora si legge solo csv.` });
      continue;
    }
    const unknown = Object.keys(options).find((key) => !CSV_OPTIONS.includes(key));
    if (unknown) issues.push({ ...at, message: `${name}: l'opzione ${unknown} non è ancora supportata.` });
    if (!options.path) issues.push({ ...at, message: `${name}: manca l'opzione path.` });
    else if (!files[fileNameOf(options.path)]) issues.push({ ...at, message: `${name}: carica il file ${fileNameOf(options.path)}.` });
  }
  return issues;
}

/** Istruzione di lettura da aggiungere allo script quando si carica un file. */
export function sourceStatement(file: SourceFile): string {
  const base = file.name.replace(/\.[^.]*$/, '').replace(/\W+/g, '_') || 'sorgente';
  const view = /^\d/.test(base) ? `_${base}` : base;
  const text = (value: string) => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
  const separator = file.delimiter === '\t' ? "'\\t'" : text(file.delimiter);
  return `CREATE OR REPLACE TEMP VIEW ${view}\nUSING csv OPTIONS (\n  path ${text(file.name)}, header 'true', sep ${separator}, inferSchema 'true');\n`;
}
