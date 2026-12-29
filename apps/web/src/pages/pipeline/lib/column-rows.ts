import { duplicateColumn, parseType, typeName, type Column, type ColumnType } from '@spark-lab/sources';

/** Una colonna mentre la si definisce: il tipo resta scritto a pezzi finché non è completo. */
export interface ColumnRow {
  id: number;
  name: string;
  kind: ColumnType['kind'];
  /** Quello che completa il tipo: `9,2` per decimal, il tipo degli elementi per array, `string,int` per map. */
  detail: string;
  /** Posizione della colonna nel file di partenza; null se è nuova. */
  from: number | null;
  removed: boolean;
}

const DEFAULT_DETAILS: Partial<Record<ColumnType['kind'], string>> = { decimal: '10,2', array: 'string', map: 'string, string', struct: 'campo: string' };

export const newRow = (id: number, name = ''): ColumnRow => ({ id, name, kind: 'string', detail: '', from: null, removed: false });

const nextId = (rows: readonly ColumnRow[]) => Math.max(0, ...rows.map((row) => row.id)) + 1;

export function toRows(columns: readonly Column[], isExisting: boolean): ColumnRow[] {
  return columns.map(({ name, type }, i) => ({
    ...newRow(i + 1, name),
    kind: type.kind,
    detail: /[(<](.*)[)>]$/s.exec(typeName(type))?.[1] ?? '',
    from: isExisting ? i : null,
  }));
}

/** Il tipo della riga come lo scrive Spark, anche se non è ancora valido. */
function rowTypeText({ kind, detail }: ColumnRow): string {
  if (kind === 'decimal') return `decimal(${detail})`;
  return kind === 'array' || kind === 'map' || kind === 'struct' ? `${kind}<${detail}>` : kind;
}

export type RowsResult = { ok: true; columns: Column[] } | { ok: false; problem: string };

/** Le colonne rimaste, oppure cosa manca. */
export function readRows(rows: readonly ColumnRow[]): RowsResult {
  const columns: Column[] = [];
  for (const [i, row] of rows.filter(({ removed }) => !removed).entries()) {
    if (row.name.trim() === '') return { ok: false, problem: `Manca il nome della colonna ${i + 1}.` };
    const type = parseType(rowTypeText(row));
    if (!type.ok) return { ok: false, problem: `${row.name}: ${type.problem}.` };
    columns.push({ name: row.name, type: type.type });
  }
  if (columns.length === 0) return { ok: false, problem: 'Serve almeno una colonna.' };
  const duplicate = duplicateColumn(columns);
  return duplicate === null ? { ok: true, columns } : { ok: false, problem: `Ci sono due colonne ${duplicate}: dai nomi diversi.` };
}

const NAME_SEPARATORS = /[\n,;\t]+/;

/** Le azioni della tabella delle colonne, uguali quando si crea un file e quando se ne cambia la struttura. */
export function columnActions(rows: ColumnRow[], onChange: (rows: ColumnRow[]) => void) {
  return {
    onChange: (id: number, patch: Partial<Pick<ColumnRow, 'name' | 'kind' | 'detail'>>) =>
      onChange(
        rows.map((row) => {
          if (row.id !== id) return row;
          return { ...row, ...patch, ...(patch.kind && { detail: DEFAULT_DETAILS[patch.kind] ?? '' }) };
        }),
      ),
    onMove: (id: number, step: -1 | 1) => {
      const at = rows.findIndex((row) => row.id === id);
      let other = at + step;
      while (rows[other]?.removed) other += step;
      if (!rows[at] || !rows[other]) return;
      const next = [...rows];
      next.splice(at, 1);
      next.splice(other, 0, rows[at]);
      onChange(next);
    },
    /** Una colonna del file resta visibile, così si può ripristinare. */
    onRemove: (id: number) => onChange(rows.flatMap((row) => (row.id !== id ? [row] : row.from === null ? [] : [{ ...row, removed: true }]))),
    onRestore: (id: number) => onChange(rows.map((row) => (row.id === id ? { ...row, removed: false } : row))),
    onAdd: () => onChange([...rows, newRow(nextId(rows))]),
    /** Un elenco di nomi incollato in una riga ne riempie quante ne servono; falso se è un nome solo. */
    onPasteNames: (id: number, text: string): boolean => {
      const names = text.trim().split(NAME_SEPARATORS).map((name) => name.trim().replace(/^"(.*)"$/, '$1')).filter((name) => name !== '');
      if (names.length < 2) return false;
      const first = nextId(rows);
      onChange(rows.flatMap((row) => (row.id === id ? [{ ...row, name: names[0]! }, ...names.slice(1).map((name, i) => newRow(first + i, name))] : [row])));
      return true;
    },
  };
}
