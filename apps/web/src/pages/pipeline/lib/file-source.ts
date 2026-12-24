import { formatCsv, splitText, type Column, type Value } from '@spark-lab/sources';
import { CSV_OPTIONS } from './csv-source';
import { fileNameOf, readCsvFile, type CsvFile, type ParquetFile, type SourceFile, type SourceFiles } from './source-files';

type Options = Record<string, string>;

export type Table = { columns: Column[]; rows: Value[][] };

/** Opzioni di lettura gestite, in minuscolo. Quelle che non cambiano il risultato di un file solo si accettano e basta. */
const KNOWN_OPTIONS: Record<string, readonly string[]> = {
  csv: CSV_OPTIONS,
  text: ['path', 'wholetext', 'linesep'],
  parquet: ['path', 'mergeschema'],
};

export const FILE_FORMATS = Object.keys(KNOWN_OPTIONS);

const isText = (file: SourceFile) => file.kind === 'csv' || file.kind === 'text';

/** Cosa manca per leggere un file che non ha bisogno di altri file. */
export function checkFile(format: string, options: Options, files: SourceFiles): string[] {
  const problems: string[] = [];
  const unknown = Object.keys(options).find((key) => !KNOWN_OPTIONS[format]!.includes(key));
  if (unknown) problems.push(`l'opzione ${unknown} non è ancora supportata.`);
  if (options.wholetext && !/^(true|false)$/i.test(options.wholetext)) problems.push("l'opzione wholetext vuole true o false.");
  if (options.linesep === '') problems.push("l'opzione lineSep non può essere vuota.");
  if (!options.path) return [...problems, "manca l'opzione path."];
  const name = fileNameOf(options.path);
  const file = files[name];
  if (!file) problems.push(`carica il file ${name}.`);
  else if (format === 'parquet' ? file.kind !== 'parquet' : !isText(file)) problems.push(`${name} non è un file ${format === 'parquet' ? 'Parquet' : format === 'csv' ? 'CSV' : 'di testo'}.`);
  return problems;
}

/** Il testo di un file: quello originale, o le righe del CSV riscritte se sono state modificate. */
export const fileText = (file: Extract<SourceFile, { kind: 'csv' | 'text' }>): string => (file.kind === 'text' ? file.text : (file.text ?? formatCsv(file.rows, file)));

/** Un file di testo si può leggere anche come CSV. */
export function asCsv(file: SourceFile | undefined): CsvFile | null {
  if (file?.kind === 'csv') return file;
  return file?.kind === 'text' ? readCsvFile(file.name, file.text) : null;
}

export function asTextTable(file: SourceFile | undefined, options: Options): Table | null {
  if (file?.kind !== 'csv' && file?.kind !== 'text') return null;
  const lines = splitText(fileText(file), { wholeText: options.wholetext?.toLowerCase() === 'true', lineSeparator: options.linesep });
  return { columns: [{ name: 'value', type: { kind: 'string' } }], rows: lines.map((line) => [line]) };
}

export const asParquet = (file: SourceFile | undefined): ParquetFile | null => (file?.kind === 'parquet' ? file : null);
