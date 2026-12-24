import { parseValue, typeName, type ColumnType, type Value } from '@spark-lab/sources';
import type { ParquetFile } from './source-files';

export interface TableColumn {
  name: string;
  type: string;
  /** I valori annidati si vedono ma non si modificano. */
  editable: boolean;
}

export interface TableCell {
  text: string;
  isNull: boolean;
}

export const describeColumns = ({ columns }: ParquetFile): TableColumn[] =>
  columns.map(({ name, type }) => ({ name, type: typeName(type), editable: !['array', 'map', 'struct'].includes(type.kind) }));

export const describeRows = ({ columns, rows }: ParquetFile, limit: number): TableCell[][] =>
  rows.slice(0, limit).map((row) => row.map((value, i) => ({ text: value === null ? '' : displayText(value, columns[i]!.type), isNull: value === null })));

function displayText(value: Value, type: ColumnType): string {
  if (value === null) return 'null';
  if (!Array.isArray(value)) return value;
  switch (type.kind) {
    case 'array':
      return `[${value.map((item) => displayText(item, type.element)).join(', ')}]`;
    case 'map':
      return `{${value.map((entry) => `${displayText(entry![0] as Value, type.key)} -> ${displayText(entry![1] as Value, type.value)}`).join(', ')}}`;
    case 'struct':
      return `{${value.map((item, i) => `${type.fields[i]!.name}: ${displayText(item, type.fields[i]!.type)}`).join(', ')}}`;
    default:
      return '';
  }
}

/** Il file con la cella riscritta, oppure il motivo per cui il valore non va bene. */
export function editCell(file: ParquetFile, row: number, column: number, text: string): { ok: true; file: ParquetFile } | { ok: false; problem: string } {
  const { type } = file.columns[column]!;
  // Una cella vuota è null, tranne nelle stringhe: lì "null" si scrive per esteso.
  const isNull = text === 'null' || (type.kind !== 'string' && text.trim() === '');
  const parsed = isNull ? null : parseValue(type, text);
  if (parsed && !parsed.ok) return parsed;
  const value = parsed ? parsed.value : null;
  return { ok: true, file: withRows(file, file.rows.map((cells, i) => (i === row ? cells.map((cell, k) => (k === column ? value : cell)) : cells))) };
}

/** Le righe cambiano: i byte originali non valgono più, il file si riscrive quando lo si scarica. */
const withRows = (file: ParquetFile, rows: Value[][]): ParquetFile => ({ ...file, rows, bytes: null });

export const addRow = (file: ParquetFile): ParquetFile => withRows(file, [...file.rows, file.columns.map(() => null)]);

export const removeRow = (file: ParquetFile, row: number): ParquetFile => withRows(file, file.rows.filter((_, i) => i !== row));
