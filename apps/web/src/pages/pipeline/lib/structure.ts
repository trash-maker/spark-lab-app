import { convertValue, typeName, type Column, type ConversionLosses, type Value } from '@spark-lab/sources';
import { readRows, toRows, type ColumnRow } from './column-rows';
import type { CsvFile, ParquetFile } from './source-files';

export type TableFile = CsvFile | ParquetFile;

/** Il risultato di una nuova struttura, prima di applicarla. */
export interface StructureChange {
  /** Cosa manca per applicarla. */
  problem: string | null;
  file: TableFile | null;
  hasChanges: boolean;
  /** Cosa succede ai valori di ogni colonna cambiata. */
  effects: { name: string; text: string }[];
  /** I dati che andrebbero persi. */
  losses: string[];
  /** Colonne tolte o rinominate il cui vecchio nome compare nello script. */
  usedNames: string[];
  /** Com'era ogni colonna cambiata, per id di riga. */
  notes: Map<number, string>;
}

const STRING = { kind: 'string' } as const;

/** Le colonne del file. In un CSV senza la riga dei nomi sono quelle che darebbe Spark. */
function columnsOf(file: TableFile, hasHeader: boolean): Column[] {
  if (file.kind === 'parquet') return file.columns;
  const width = file.rows.reduce((max, row) => Math.max(max, row.length), 0);
  return Array.from({ length: width }, (_, i) => ({ name: hasHeader ? (file.rows[0]?.[i] ?? '') : `_c${i}`, type: STRING }));
}

export const structureRows = (file: TableFile, hasHeader: boolean): ColumnRow[] => toRows(columnsOf(file, hasHeader), true);

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('it-IT')} ${count === 1 ? one : many}`;

export function changeStructure(file: TableFile, rows: ColumnRow[], hasHeader: boolean, script: string): StructureChange {
  const before = columnsOf(file, hasHeader);
  const isCsv = file.kind === 'csv';
  const body: (Value | undefined)[][] = isCsv && hasHeader ? file.rows.slice(1) : file.rows;
  const isPresent = (value: Value | undefined) => value !== undefined && value !== null && (!isCsv || value !== '');
  const kept = rows.filter((row) => !row.removed);
  const read = readRows(isCsv ? rows.map((row) => ({ ...row, kind: 'string', detail: '' })) : rows);

  const effects: StructureChange['effects'] = [];
  const losses: string[] = [];
  const notes: StructureChange['notes'] = new Map();
  const gone: string[] = [];

  for (const row of rows) {
    if (!row.removed || row.from === null) continue;
    const { name } = before[row.from]!;
    const count = body.filter((cells) => isPresent(cells[row.from!])).length;
    gone.push(name);
    if (count > 0) losses.push(`Togliendo ${name} si ${count === 1 ? 'cancella' : 'cancellano'} ${plural(count, 'valore', 'valori')}.`);
  }

  // I valori di ogni colonna nuova, già convertiti.
  const values = kept.map((row, i): Value[] => {
    const old = row.from === null ? null : before[row.from]!;
    if (!old) {
      if (row.name !== '') effects.push({ name: row.name, text: isCsv ? 'parte vuota.' : 'parte da null.' });
      return body.map(() => (isCsv ? '' : null));
    }
    const isRenamed = row.name !== old.name;
    if (isRenamed) gone.push(old.name);
    const type = read.ok ? read.columns[i]!.type : old.type;
    const isRetyped = !isCsv && typeName(type) !== typeName(old.type);
    const was = [isRenamed && (old.name || 'senza nome'), isRetyped && typeName(old.type)].filter(Boolean).join(', ');
    if (was) notes.set(row.id, `era ${was}`);
    const cells = body.map((line) => line[row.from!] ?? (isCsv ? '' : null));
    if (!isRetyped) {
      if (isRenamed) effects.push({ name: row.name, text: 'cambia solo il nome.' });
      return cells;
    }
    const lost: ConversionLosses = { lost: 0, rounded: 0 };
    const converted = cells.map((cell) => convertValue(cell, old.type, type, lost));
    const target = typeName(type);
    effects.push({ name: row.name, text: lost.lost + lost.rounded === 0 ? `i valori passano a ${target}, tutti validi.` : `i valori passano a ${target}, non tutti interi.` });
    if (lost.lost > 0) losses.push(`${row.name}: ${plural(lost.lost, 'valore non diventa', 'valori non diventano')} ${target} e ${lost.lost === 1 ? 'resta' : 'restano'} null.`);
    if (lost.rounded > 0) losses.push(`${row.name}: ${plural(lost.rounded, 'valore perde', 'valori perdono')} precisione.`);
    return converted;
  });

  const order = kept.flatMap((row) => (row.from === null ? [] : [row.from]));
  const isReordered = order.some((from, i) => i > 0 && from < order[i - 1]!);
  if (isReordered) effects.push({ name: 'Ordine', text: 'le colonne cambiano posto.' });
  const hasChanges = isReordered || kept.some((row) => row.from === null) || rows.some((row) => row.removed) || notes.size > 0;

  // In un CSV una riga con un solo campo vuoto è una riga vuota, che chi legge salta.
  let table = body.map((_, i) => values.map((column) => column[i]!));
  if (isCsv && kept.length === 1) {
    const filled = table.filter(([value]) => value !== '');
    if (filled.length < table.length && hasChanges) losses.push(`Con una sola colonna ${plural(table.length - filled.length, 'riga resta vuota e sparisce', 'righe restano vuote e spariscono')}.`);
    table = filled;
  }

  const stillThere = new Set(kept.map((row) => row.name.toLowerCase()));
  const usedNames = gone.filter((name) => name !== '' && !stillThere.has(name.toLowerCase()) && mentions(script, name));
  const base = { hasChanges, effects, losses, usedNames, notes };
  if (!read.ok) return { ...base, problem: read.problem, file: null };
  if (file.kind === 'parquet') return { ...base, problem: null, file: { ...file, columns: read.columns, rows: table, bytes: null } };
  const lines = [...(hasHeader ? [read.columns.map(({ name }) => name)] : []), ...(table as string[][])];
  return { ...base, problem: null, file: { ...file, rows: lines, text: undefined } };
}

/** Vero se il nome compare nel codice dello script, fuori da commenti e testi. */
function mentions(script: string, name: string): boolean {
  const code = script.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, ' ');
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu').test(code);
}
