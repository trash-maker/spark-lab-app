import {
  createCobolReader,
  parseCopybook,
  readCobolOptions,
  type CobolOptions,
  type CobolReader,
  type Column,
  type ColumnType,
  type Copybook,
  type Value,
} from '@spark-lab/sources';
import { fileNameOf, type EbcdicFile, type SourceFiles } from './source-files';

/** Nomi del formato di Cobrix, la libreria con cui Spark legge i file dei mainframe. */
export const COBOL_FORMATS: readonly string[] = ['cobol', 'za.co.absa.cobrix.spark.cobol.source'];

export interface CobolSource {
  file: EbcdicFile;
  copybook: Copybook;
  options: CobolOptions;
  reader: CobolReader;
}

type Opened = ({ ok: true } & CobolSource) | { ok: false; problem: string };

const failed = (problem: string): Opened => ({ ok: false, problem });

/** Due colonne con lo stesso nome nello stesso livello: in Spark sarebbero ambigue. */
function duplicateColumn(columns: Column[]): string | null {
  const seen = new Set<string>();
  for (const { name, type } of columns) {
    if (seen.has(name.toUpperCase())) return name;
    seen.add(name.toUpperCase());
    const inner = type.kind === 'array' ? type.element : type;
    const nested = inner.kind === 'struct' ? duplicateColumn(inner.fields) : null;
    if (nested) return nested;
  }
  return null;
}

/** Prepara la lettura di un file EBCDIC a partire dalle opzioni dell'istruzione, o spiega cosa manca. */
export function openCobolSource(options: Record<string, string>, files: SourceFiles): Opened {
  const parsed = readCobolOptions(options);
  if (!parsed.ok) return failed(`${parsed.problem}.`);
  if (!options.path) return failed("manca l'opzione path.");
  const name = fileNameOf(options.path);
  const file = files[name];
  if (!file) return failed(`carica il file ${name}.`);
  if (file.kind !== 'ebcdic') return failed(`${name} non è un file EBCDIC.`);

  let text = options.copybook_contents;
  if (text === undefined) {
    if (!options.copybook) return failed("manca l'opzione copybook.");
    const copybookName = fileNameOf(options.copybook);
    const copybook = files[copybookName];
    if (!copybook) return failed(`carica il copybook ${copybookName}.`);
    if (copybook.kind !== 'copybook') return failed(`${copybookName} non è un copybook.`);
    text = copybook.text;
  }
  try {
    const copybook = parseCopybook(text, parsed.options.copybook);
    const reader = createCobolReader(copybook, parsed.options);
    const duplicate = duplicateColumn(reader.columns);
    if (duplicate) return failed(`il copybook ha due campi ${duplicate} nello stesso gruppo: dai nomi diversi.`);
    return { ok: true, file, copybook, options: parsed.options, reader };
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error));
  }
}

const quoteName = (name: string) => `"${name.replaceAll('"', '""')}"`;

const SQL_TYPES = { string: 'VARCHAR', int: 'INTEGER', bigint: 'BIGINT', float: 'FLOAT', double: 'DOUBLE', binary: 'BLOB' } as const;

function sqlType(type: ColumnType): string {
  if (type.kind === 'array') return `${sqlType(type.element)}[]`;
  if (type.kind === 'struct') return `STRUCT(${type.fields.map((field) => `${quoteName(field.name)} ${sqlType(field.type)}`).join(', ')})`;
  return type.kind === 'decimal' ? `DECIMAL(${type.precision},${type.scale})` : SQL_TYPES[type.kind];
}

/** Un valore nella forma testuale che DuckDB converte in liste e struct. */
function valueText(value: Exclude<Value, null>, type: ColumnType, nested = false): string {
  if (Array.isArray(value)) {
    const items = value.map((item, i) => {
      const itemType = type.kind === 'array' ? type.element : type.kind === 'struct' ? type.fields[i]!.type : type;
      const text = item === null ? 'NULL' : valueText(item, itemType, true);
      return type.kind === 'struct' ? `${quoteText(type.fields[i]!.name)}: ${text}` : text;
    });
    return type.kind === 'array' ? `[${items.join(', ')}]` : `{${items.join(', ')}}`;
  }
  const text = type.kind === 'binary' ? value.replace(/../g, '\\x$&') : value;
  return nested && (type.kind === 'string' || type.kind === 'binary') ? quoteText(text) : text;
}

const quoteText = (text: string) => `"${text.replace(/[\\"]/g, '\\$&')}"`;

/** Le righe come CSV di soli testi, perché DuckDB le carichi in un colpo solo. */
export function cobolForEngine({ file, reader }: CobolSource, ansi: boolean): string {
  const line = (row: Value[]) =>
    row.map((value, i) => (value === null ? 'NULL' : `"${valueText(value, reader.columns[i]!.type).replaceAll('"', '""')}"`)).join(',');
  return reader
    .rows(file.bytes, ansi)
    .map((row) => `${line(row)}\n`)
    .join('');
}

export function cobolReadSql(fileName: string, { reader }: CobolSource): string {
  const texts = reader.columns.map((_, i) => `'c${i}': 'VARCHAR'`).join(', ');
  const columns = reader.columns.map(({ name, type }, i) => `CAST(c${i} AS ${sqlType(type)}) AS ${quoteName(name)}`).join(',\n  ');
  return `SELECT\n  ${columns}\nFROM read_csv('${fileName.replaceAll("'", "''")}', auto_detect = false, header = false, columns = {${texts}}, delim = ',', quote = '"', escape = '"', nullstr = 'NULL', allow_quoted_nulls = false, new_line = '\\n', max_line_size = 16777216)`;
}
