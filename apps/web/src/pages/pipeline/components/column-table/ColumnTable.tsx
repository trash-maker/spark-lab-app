import { SIMPLE_KINDS } from '@spark-lab/sources';
import { useEffect, useRef } from 'react';
import type { ColumnRow } from '../../lib/column-rows';
import { IconButton } from '../icon-button';
import { NumberInput } from '../number-input';
import styles from './ColumnTable.module.css';

export interface ColumnTableProps {
  rows: ColumnRow[];
  /** Falso per i CSV: le loro colonne non hanno un tipo. */
  typed: boolean;
  /** Com'era ogni colonna del file, se è cambiata: per esempio «era quando». */
  notes?: ReadonlyMap<number, string>;
  /** Segna le colonne che nel file non c'erano. */
  marksNew?: boolean;
  onChange: (id: number, patch: Partial<Pick<ColumnRow, 'name' | 'kind' | 'detail'>>) => void;
  onMove: (id: number, step: -1 | 1) => void;
  onRemove: (id: number) => void;
  onRestore: (id: number) => void;
  onAdd: () => void;
  /** Restituisce falso se il testo incollato è un nome solo. */
  onPasteNames: (id: number, text: string) => boolean;
}

const KINDS: ColumnRow['kind'][] = [...SIMPLE_KINDS, 'decimal', 'array', 'map', 'struct'];

export function ColumnTable({ rows, typed, notes, marksNew = false, onAdd, ...actions }: ColumnTableProps) {
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const addedRef = useRef(false);

  useEffect(() => {
    if (!addedRef.current) return;
    addedRef.current = false;
    [...(bodyRef.current?.querySelectorAll<HTMLInputElement>('input[data-name]') ?? [])].pop()?.focus();
  }, [rows]);

  const kept = rows.filter((row) => !row.removed);
  const hasNotes = typed || marksNew;
  return (
    <>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col" aria-label="Posizione" />
              <th scope="col">Nome</th>
              {typed && <th scope="col">Tipo</th>}
              {hasNotes && <th scope="col">{typed ? 'Dettagli' : ''}</th>}
              <th scope="col" aria-label="Azioni" />
            </tr>
          </thead>
          <tbody ref={bodyRef}>
            {rows.map((row) => {
              const position = kept.indexOf(row) + 1;
              if (row.removed)
                return (
                  <tr key={row.id} className={styles.removed}>
                    <td />
                    <td>
                      <s>{row.name}</s>
                    </td>
                    {typed && (
                      <td>
                        <s>{row.kind}</s>
                      </td>
                    )}
                    {hasNotes && <td>tolta</td>}
                    <td>
                      <button type="button" className={styles.button} aria-label={`Ripristina ${row.name}`} onClick={() => actions.onRestore(row.id)}>
                        Ripristina
                      </button>
                    </td>
                  </tr>
                );
              const label = row.name || `colonna ${position}`;
              return (
                <tr key={row.id}>
                  <th scope="row">{position}</th>
                  <td>
                    <input
                      className={`input ${styles.name}`}
                      data-name
                      aria-label={`Nome della colonna ${position}`}
                      value={row.name}
                      spellCheck={false}
                      onChange={(event) => actions.onChange(row.id, { name: event.target.value })}
                      onPaste={(event) => {
                        if (actions.onPasteNames(row.id, event.clipboardData.getData('text'))) event.preventDefault();
                      }}
                    />
                  </td>
                  {typed && (
                    <td>
                      <select className={`input ${styles.kind}`} aria-label={`Tipo di ${label}`} value={row.kind} onChange={(event) => actions.onChange(row.id, { kind: event.target.value as ColumnRow['kind'] })}>
                        {KINDS.map((kind) => (
                          <option key={kind}>{kind}</option>
                        ))}
                      </select>
                    </td>
                  )}
                  {hasNotes && (
                    <td>
                      <div className={styles.details}>
                        {typed && <Detail row={row} label={label} onChange={(detail) => actions.onChange(row.id, { detail })} />}
                        {marksNew && row.from === null && <span className={styles.new}>nuova</span>}
                        {notes?.get(row.id)}
                      </div>
                    </td>
                  )}
                  <td className={styles.actions}>
                    <IconButton icon="up" label={`Sposta in alto ${label}`} disabled={position === 1} onClick={() => actions.onMove(row.id, -1)} />
                    <IconButton icon="down" label={`Sposta in basso ${label}`} disabled={position === kept.length} onClick={() => actions.onMove(row.id, 1)} />
                    <IconButton icon="remove" label={`Togli ${label}`} onClick={() => actions.onRemove(row.id)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button
        type="button"
        className={styles.button}
        onClick={() => {
          addedRef.current = true;
          onAdd();
        }}
      >
        Aggiungi colonna
      </button>
    </>
  );
}

/** Quello che completa il tipo: cifre di un decimal, elementi di un array, campi di una struct. */
function Detail({ row, label, onChange }: { row: ColumnRow; label: string; onChange: (detail: string) => void }) {
  if (row.kind === 'decimal') {
    const [precision = '', scale = '0'] = row.detail.split(',');
    const text = (value: number) => (Number.isNaN(value) ? '' : String(value));
    return (
      <>
        <NumberInput label={`Cifre di ${label}`} value={parseInt(precision, 10)} min={1} onChange={(value) => onChange(`${text(value)},${scale}`)} />
        <NumberInput label={`Decimali di ${label}`} value={parseInt(scale, 10)} onChange={(value) => onChange(`${precision},${text(value)}`)} />
        <span>cifre, decimali</span>
      </>
    );
  }
  if (row.kind === 'array') {
    const kinds: string[] = [...SIMPLE_KINDS];
    if (!kinds.includes(row.detail)) kinds.push(row.detail);
    return (
      <>
        <span>di</span>
        <select className={`input ${styles.kind}`} aria-label={`Elementi di ${label}`} value={row.detail} onChange={(event) => onChange(event.target.value)}>
          {kinds.map((kind) => (
            <option key={kind}>{kind}</option>
          ))}
        </select>
      </>
    );
  }
  if (row.kind !== 'map' && row.kind !== 'struct') return null;
  return (
    <input
      className={`input ${styles.nested}`}
      aria-label={row.kind === 'map' ? `Chiave e valore di ${label}` : `Campi di ${label}`}
      value={row.detail}
      spellCheck={false}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
