import type { PipelinePlan } from '@spark-lab/pipeline';
import { guessDelimiter, guessRecordFormat, looksLikeCopybook, parseCopybook, parseCsv, type Copybook } from '@spark-lab/sources';
import type { SourceStatement, SyntaxIssue } from '@spark-lab/spark-dialect';
import { COBOL_FORMATS, openCobolSource } from './cobol-source';
import { CSV_OPTIONS } from './csv-source';

/** Un CSV caricato: righe grezze, intestazione compresa. */
export interface CsvFile {
  kind: 'csv';
  name: string;
  delimiter: string;
  rows: string[][];
}

/** Il tracciato COBOL che descrive un file EBCDIC. */
export interface CopybookFile {
  kind: 'copybook';
  name: string;
  text: string;
}

/** Un file binario: si legge solo insieme al suo copybook. */
export interface EbcdicFile {
  kind: 'ebcdic';
  name: string;
  bytes: Uint8Array;
}

export type SourceFile = CsvFile | CopybookFile | EbcdicFile;

export type SourceFiles = Readonly<Record<string, SourceFile>>;

export function readCsvFile(name: string, text: string): CsvFile {
  const delimiter = guessDelimiter(text);
  return { kind: 'csv', name, delimiter, rows: parseCsv(text, { delimiter }) };
}

export function sameContent(a: SourceFile, b: SourceFile): boolean {
  if (a === b) return true;
  if (a.kind === 'ebcdic') return b.kind === 'ebcdic' && a.bytes.length === b.bytes.length && a.bytes.every((byte, i) => byte === b.bytes[i]);
  if (a.kind === 'copybook') return b.kind === 'copybook' && a.text === b.text;
  if (b.kind !== 'csv' || a.delimiter !== b.delimiter || a.rows.length !== b.rows.length) return false;
  return a.rows.every((row, i) => row.length === b.rows[i]!.length && row.every((field, k) => field === b.rows[i]![k]));
}

/** Riconosce il tipo di file dal nome e, se non basta, dal contenuto. */
export function readSourceFile(name: string, bytes: Uint8Array): SourceFile {
  const extension = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
  const isCopybook = ['cpy', 'cbl', 'cob', 'copybook'].includes(extension);
  if (!isCopybook && !['csv', 'tsv', 'txt'].includes(extension)) return { kind: 'ebcdic', name, bytes };
  const text = new TextDecoder().decode(bytes);
  return isCopybook || (extension === 'txt' && looksLikeCopybook(text)) ? { kind: 'copybook', name, text } : readCsvFile(name, text);
}

/** Il file si cerca per nome: nel browser le cartelle del percorso non esistono. */
export const fileNameOf = (path: string): string => path.split(/[\\/]/).pop() ?? path;

/** L'istruzione che legge un file, se c'è. */
export const readerOf = (plan: PipelinePlan, fileName: string): SourceStatement | null =>
  plan.nodes.flatMap((node) => (node.kind === 'source' && fileNameOf(node.statement.options.path ?? '') === fileName ? [node.statement] : []))[0] ?? null;

function checkCsv(options: Record<string, string>, files: SourceFiles): string[] {
  const problems: string[] = [];
  const unknown = Object.keys(options).find((key) => !CSV_OPTIONS.includes(key));
  if (unknown) problems.push(`l'opzione ${unknown} non è ancora supportata.`);
  if (!options.path) return [...problems, "manca l'opzione path."];
  const name = fileNameOf(options.path);
  const file = files[name];
  if (!file) problems.push(`carica il file ${name}.`);
  else if (file.kind !== 'csv') problems.push(`${name} non è un file CSV.`);
  return problems;
}

/** Problemi delle letture: formato, opzioni o file mancanti. */
export function checkSources(plan: PipelinePlan, files: SourceFiles): SyntaxIssue[] {
  return plan.nodes.flatMap((node) => {
    if (node.kind !== 'source') return [];
    const { format, options, line, start, sql } = node.statement;
    let problems: string[];
    if (format === 'csv') problems = checkCsv(options, files);
    else if (COBOL_FORMATS.includes(format)) {
      const source = openCobolSource(options, files);
      problems = source.ok ? [] : [source.problem];
    } else problems = [`il formato ${format} non è ancora supportato, per ora si leggono csv e cobol.`];
    const end = start + sql.split('\n', 1)[0]!.length;
    return problems.map((problem) => ({ line, start, end, message: `${node.name}: ${problem}` }));
  });
}

const sqlText = (value: string) => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;

/** Istruzione di lettura da aggiungere allo script quando si carica un file; null se il file non si legge da solo. */
export function sourceStatement(file: SourceFile, files: SourceFiles = {}): string | null {
  if (file.kind === 'copybook') return null;
  const base = file.name.replace(/\.[^.]*$/, '');
  const name = base.replace(/\W+/g, '_') || 'sorgente';
  const view = /^\d/.test(name) ? `_${name}` : name;
  const start = `CREATE OR REPLACE TEMP VIEW ${view}\nUSING `;
  if (file.kind === 'csv') {
    const separator = file.delimiter === '\t' ? "'\\t'" : sqlText(file.delimiter);
    return `${start}csv OPTIONS (\n  path ${sqlText(file.name)}, header 'true', sep ${separator}, inferSchema 'true');\n`;
  }
  const copybook = copybookFor(base, files);
  const options = { path: file.name, copybook: copybook?.name ?? `${base}.cpy`, ebcdic_code_page: 'cp1140', ...guessRecordFormat(file.bytes, layoutOf(copybook)) };
  return `${start}cobol OPTIONS (\n${Object.entries(options)
    .map(([key, value]) => `  ${key} ${sqlText(value)}`)
    .join(',\n')});\n`;
}

/** Il copybook con lo stesso nome del file, o l'unico caricato. */
function copybookFor(base: string, files: SourceFiles): CopybookFile | null {
  const copybooks = Object.values(files).filter((file) => file.kind === 'copybook');
  const same = copybooks.find((file) => file.name.replace(/\.[^.]*$/, '').toLowerCase() === base.toLowerCase());
  return same ?? (copybooks.length === 1 ? copybooks[0]! : null);
}

function layoutOf(file: CopybookFile | null): Copybook | null {
  try {
    return file && parseCopybook(file.text);
  } catch {
    return null;
  }
}
