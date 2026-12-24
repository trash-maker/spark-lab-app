import { formatCsv, parseCsv } from '@spark-lab/sources';
import type { CsvFile } from './source-files';

type Options = Record<string, string>;

/** Opzioni di lettura gestite, in minuscolo. */
export const CSV_OPTIONS = ['path', 'header', 'sep', 'delimiter', 'inferschema'];

const isTrue = (value: string | undefined) => value?.toLowerCase() === 'true';

/**
 * Il CSV così come lo vede Spark con queste opzioni, riscritto in forma regolare:
 * separato da virgole, con intestazione e tutte le righe larghe uguali.
 */
export function csvForEngine(file: CsvFile, options: Options): string {
  const separator = options.sep ?? options.delimiter ?? ',';
  const rows =
    separator === file.delimiter ? file.rows : parseCsv(file.text ?? formatCsv(file.rows, file), { delimiter: separator });
  const first = rows[0] ?? [];
  // Senza intestazione Spark chiama le colonne _c0, _c1, …; usa gli stessi nomi per quelle vuote.
  const header = first.map((name, i) => (isTrue(options.header) && name !== '' ? name : `_c${i}`));
  const body = isTrue(options.header) ? rows.slice(1) : rows;
  // Campi mancanti → null, campi in più → scartati, come nella modalità PERMISSIVE.
  return formatCsv([header, ...body.map((row) => header.map((_, i) => row[i] ?? ''))], { delimiter: ',' });
}

export function csvReadSql(fileName: string, options: Options): string {
  const types = isTrue(options.inferschema) ? 'sample_size = -1' : 'all_varchar = true';
  return `SELECT * FROM read_csv('${fileName.replaceAll("'", "''")}', delim = ',', quote = '"', escape = '"', header = true, ${types})`;
}
