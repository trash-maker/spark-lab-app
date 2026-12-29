import { describe, expect, it } from 'vitest';
import { columnActions, type ColumnRow } from './column-rows';
import type { CsvFile, ParquetFile } from './source-files';
import { changeStructure, structureRows } from './structure';
import { describeRows, editCell } from './table-view';

const parquet: ParquetFile = {
  kind: 'parquet', name: 'v.parquet', bytes: new Uint8Array(1),
  columns: [{ name: 'id', type: { kind: 'bigint' } }, { name: 'quantita', type: { kind: 'int' } }, { name: 'cliente', type: { kind: 'string' } }],
  rows: [['1', '3', 'Rossi'], ['2', null, null], ['3', '300', 'Verdi']],
};
const csv: CsvFile = { kind: 'csv', name: 'c.csv', delimiter: ';', text: 'x', rows: [['id', 'nome'], ['1', 'Anna'], ['2'], ['3', '']] };

type Actions = ReturnType<typeof columnActions>;
const edit = (rows: ColumnRow[], ...steps: ((actions: Actions) => void)[]) =>
  steps.reduce((current, step) => {
    let next = current;
    step(columnActions(current, (changed) => (next = changed)));
    return next;
  }, rows);

describe('struttura di un file', () => {
  it('senza modifiche non cambia niente', () => {
    expect(changeStructure(parquet, structureRows(parquet, true), true, '')).toMatchObject({ hasChanges: false, problem: null, effects: [], losses: [] });
    expect(changeStructure(csv, structureRows(csv, true), true, '')).toMatchObject({ hasChanges: false });
  });

  it('Parquet: tipo, nome, colonne tolte e nuove', () => {
    const rows = edit(structureRows(parquet, true), (a) => a.onChange(2, { kind: 'tinyint' }), (a) => a.onChange(1, { name: 'codice' }), (a) => a.onRemove(3), (a) => a.onAdd(), (a) => a.onChange(4, { name: 'canale' }));
    const change = changeStructure(parquet, rows, true, "-- quantita\nSELECT `cliente`, 'id' FROM v");
    expect(change.file).toMatchObject({ columns: [{ name: 'codice' }, { name: 'quantita', type: { kind: 'tinyint' } }, { name: 'canale' }], rows: [['1', '3', null], ['2', null, null], ['3', null, null]], bytes: null });
    expect(change.losses).toEqual(['Togliendo cliente si cancellano 2 valori.', 'quantita: 1 valore non diventa tinyint e resta null.']);
    expect(change.usedNames).toEqual(['cliente']);
    expect([...change.notes.values()]).toEqual(['era id', 'era int']);
  });

  it('CSV: intestazione, righe corte e ordine', () => {
    const rows = edit(structureRows(csv, true), (a) => a.onMove(2, -1), (a) => a.onAdd(), (a) => a.onChange(3, { name: 'note' }));
    const change = changeStructure(csv, rows, true, '');
    expect(change.file).toMatchObject({ text: undefined, rows: [['nome', 'id', 'note'], ['Anna', '1', ''], ['', '2', ''], ['', '3', '']] });
    expect(change.effects).toEqual([{ name: 'note', text: 'parte vuota.' }, { name: 'Ordine', text: 'le colonne cambiano posto.' }]);
  });

  it('CSV: con una sola colonna le righe vuote spariscono, e si dice', () => {
    const change = changeStructure(csv, edit(structureRows(csv, true), (a) => a.onRemove(1)), true, '');
    expect(change.file).toMatchObject({ rows: [['nome'], ['Anna']] });
    expect(change.losses).toContain('Con una sola colonna 2 righe restano vuote e spariscono.');
  });

  it('CSV senza riga dei nomi: la prima riga è un dato', () => {
    const rows = structureRows(csv, false);
    expect(rows.map((row) => row.name)).toEqual(['_c0', '_c1']);
    expect(changeStructure(csv, edit(rows, (a) => a.onMove(1, 1)), false, '').file).toMatchObject({ rows: [['nome', 'id'], ['Anna', '1'], ['', '2'], ['', '3']] });
  });

  it('non si applica finché manca qualcosa', () => {
    expect(changeStructure(parquet, edit(structureRows(parquet, true), (a) => a.onAdd()), true, '')).toMatchObject({ file: null, problem: 'Manca il nome della colonna 4.' });
  });

  it('i valori annidati si scrivono in JSON', () => {
    const file: ParquetFile = { ...parquet, columns: [{ name: 'tag', type: { kind: 'array', element: { kind: 'string' } } }], rows: [[null]] };
    const edited = editCell(file, 0, 0, '["a", "b"]');
    if (!edited.ok) throw new Error(edited.problem);
    expect(edited.file.rows).toEqual([[['a', 'b']]]);
    expect(describeRows(edited.file, 5)[0]![0]).toEqual({ text: '["a", "b"]', isNull: false });
    expect(editCell(file, 0, 0, 'a')).toMatchObject({ ok: false });
  });
});
