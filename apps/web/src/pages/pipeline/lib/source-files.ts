import type { PipelinePlan } from '@spark-lab/pipeline';
import { guessDelimiter, guessRecordFormat, looksLikeCopybook, parseCopybook, parseCsv, type Column, type Copybook, type Value } from '@spark-lab/sources';
import type { SourceStatement, SyntaxIssue } from '@spark-lab/spark-dialect';
import { COBOL_FORMATS, openCobolSource } from './cobol-source';
import { checkFile, FILE_FORMATS } from './file-source';

/** Un CSV caricato: righe grezze, intestazione compresa. */
export interface CsvFile {
  kind: 'csv';
  name: string;
  delimiter: string;
  rows: string[][];
  /** Il testo del file, finché le righe non si modificano. */
  text?: string;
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

/** Un file di testo senza colonne. */
export interface TextFile {
  kind: 'text';
  name: string;
  text: string;
}

/** Un Parquet già letto. */
export interface ParquetFile {
  kind: 'parquet';
  name: string;
  columns: Column[];
  rows: Value[][];
  /** Il file originale; null quando le righe sono state modificate. */
  bytes: Uint8Array | null;
}

export type SourceFile = CsvFile | CopybookFile | EbcdicFile | TextFile | ParquetFile;

export type SourceFiles = Readonly<Record<string, SourceFile>>;

export function readCsvFile(name: string, text: string): CsvFile {
  const delimiter = guessDelimiter(text);
  return { kind: 'csv', name, delimiter, rows: parseCsv(text, { delimiter }), text };
}

export function sameContent(a: SourceFile, b: SourceFile): boolean {
  if (a === b) return true;
  if (a.kind === 'ebcdic') return b.kind === 'ebcdic' && a.bytes.length === b.bytes.length && a.bytes.every((byte, i) => byte === b.bytes[i]);
  if (a.kind === 'copybook' || a.kind === 'text') return b.kind === a.kind && a.text === b.text;
  if (a.kind === 'parquet') return b.kind === 'parquet' && JSON.stringify([a.columns, a.rows]) === JSON.stringify([b.columns, b.rows]);
  if (b.kind !== 'csv' || a.delimiter !== b.delimiter || a.rows.length !== b.rows.length) return false;
  return a.rows.every((row, i) => row.length === b.rows[i]!.length && row.every((field, k) => field === b.rows[i]![k]));
}

const COPYBOOK_EXTENSIONS = ['cpy', 'cbl', 'cob', 'copybook'];
const TEXT_EXTENSIONS = ['txt', 'log', 'json', 'jsonl', 'ndjson', 'xml', 'md', 'sql'];
const PARQUET_MAGIC = 'PAR1';

/** Riconosce il tipo di file dal nome e, se non basta, dal contenuto. */
export async function readSourceFile(name: string, bytes: Uint8Array): Promise<SourceFile> {
  const extension = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
  if (extension === 'parquet' || String.fromCharCode(...bytes.subarray(0, 4)) === PARQUET_MAGIC) {
    // La libreria si scarica solo quando serve.
    const { readParquet } = await import('@spark-lab/sources/parquet');
    return { kind: 'parquet', name, ...(await readParquet(bytes)), bytes };
  }
  const isCopybook = COPYBOOK_EXTENSIONS.includes(extension);
  const isCsv = extension === 'csv' || extension === 'tsv';
  if (!isCopybook && !isCsv && !TEXT_EXTENSIONS.includes(extension) && !isReadableText(bytes)) return { kind: 'ebcdic', name, bytes };
  const text = new TextDecoder().decode(bytes);
  if (isCopybook || (!isCsv && looksLikeCopybook(text))) return { kind: 'copybook', name, text };
  return isCsv || (extension === 'txt' && hasColumns(text)) ? readCsvFile(name, text) : { kind: 'text', name, text };
}

/** Un file EBCDIC contiene quasi sempre byte che in UTF-8 non sono validi, o caratteri di controllo. */
function isReadableText(bytes: Uint8Array): boolean {
  try {
    // Tagliando a metà un carattere il campione sembrerebbe rovinato: con stream l'ultimo pezzo si ignora.
    const sample = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, 65_536), { stream: true });
    return !/[\0-\x08\x0e-\x1f\x7f]/.test(sample);
  } catch {
    return false;
  }
}

/** Le prime righe hanno lo stesso numero di campi, più di uno. */
function hasColumns(text: string): boolean {
  const lines = text.slice(0, 65_536).split('\n').slice(0, 10).filter((line) => line.trim() !== '');
  const rows = parseCsv(lines.join('\n'), { delimiter: guessDelimiter(text) });
  return rows.length > 1 && rows[0]!.length > 1 && rows.every((row) => row.length === rows[0]!.length);
}

/** Il campo di testo del browser usa solo \n: se il file finiva le righe con \r\n si rimettono. */
export const keepLineEndings = (original: string, edited: string): string =>
  original.includes('\r\n') ? edited.replace(/\r?\n/g, '\r\n') : edited;

/** Il file si cerca per nome: nel browser le cartelle del percorso non esistono. */
export const fileNameOf = (path: string): string => path.split(/[\\/]/).pop() ?? path;

/** L'istruzione che legge un file, se c'è. */
export const readerOf = (plan: PipelinePlan, fileName: string): SourceStatement | null =>
  plan.nodes.flatMap((node) => (node.kind === 'source' && fileNameOf(node.statement.options.path ?? '') === fileName ? [node.statement] : []))[0] ?? null;

/** Problemi delle letture: formato, opzioni o file mancanti. */
export function checkSources(plan: PipelinePlan, files: SourceFiles): SyntaxIssue[] {
  return plan.nodes.flatMap((node) => {
    if (node.kind !== 'source') return [];
    const { format, options, line, start, sql } = node.statement;
    let problems: string[];
    if (FILE_FORMATS.includes(format)) problems = checkFile(format, options, files);
    else if (COBOL_FORMATS.includes(format)) {
      const source = openCobolSource(options, files);
      problems = source.ok ? [] : [source.problem];
    } else problems = [`il formato ${format} non è ancora supportato, si leggono csv, parquet, text e cobol.`];
    const end = start + sql.split('\n', 1)[0]!.length;
    return problems.map((problem) => ({ line, start, end, message: `${node.name}: ${problem}` }));
  });
}

const sqlText = (value: string) => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;

/** Il nome della vista che legge un file, diverso da quelli già usati nello script (in minuscolo). */
export function viewNameFor(fileName: string, taken: ReadonlySet<string> = new Set()): string {
  const name = fileName.replace(/\.[^.]*$/, '').replace(/\W+/g, '_') || 'sorgente';
  const view = /^\d/.test(name) ? `_${name}` : name;
  let free = view;
  for (let i = 2; taken.has(free.toLowerCase()); i += 1) free = `${view}_${i}`;
  return free;
}

/** Istruzione che legge un file con queste opzioni. */
export function readStatement(view: string, format: string, options: Record<string, string>): string {
  const written = Object.entries(options).map(([key, value]) => `${key} ${value === '\t' ? "'\\t'" : sqlText(value)}`);
  const list = written.length === 1 ? `(${written[0]})` : format === 'cobol' ? `(\n${written.map((option) => `  ${option}`).join(',\n')})` : `(\n  ${written.join(', ')})`;
  return `CREATE OR REPLACE TEMP VIEW ${view}\nUSING ${format} OPTIONS ${list};\n`;
}

/** Istruzione di lettura da aggiungere allo script quando si carica un file; null se il file non si legge da solo. */
export function sourceStatement(file: SourceFile, files: SourceFiles = {}): string | null {
  if (file.kind === 'copybook') return null;
  const view = viewNameFor(file.name);
  if (file.kind === 'csv') return readStatement(view, 'csv', { path: file.name, header: 'true', sep: file.delimiter, inferSchema: 'true' });
  if (file.kind === 'text' || file.kind === 'parquet') return readStatement(view, file.kind, { path: file.name });
  const base = file.name.replace(/\.[^.]*$/, '');
  const copybook = copybookFor(base, files);
  return readStatement(view, 'cobol', { path: file.name, copybook: copybook?.name ?? `${base}.cpy`, ebcdic_code_page: 'cp1140', ...guessRecordFormat(file.bytes, layoutOf(copybook)) });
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
