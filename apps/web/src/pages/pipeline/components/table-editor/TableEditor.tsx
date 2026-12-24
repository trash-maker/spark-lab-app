import { useState } from 'react';
import type { TableCell, TableColumn } from '../../lib/table-view';
import styles from './TableEditor.module.css';

export interface TableEditorProps {
  name: string;
  columns: TableColumn[];
  /** Le righe da mostrare: possono essere meno di quelle del file. */
  rows: TableCell[][];
  rowCount: number;
  /** Restituisce il motivo se il valore non va bene per la colonna. */
  onEditCell: (row: number, column: number, text: string) => string | null;
  onAddRow: () => void;
  onRemoveRow: (row: number) => void;
}

/** Oltre questa lunghezza il testo scorre dentro la cella. */
const MAX_CELL_CHARACTERS = 48;

export function TableEditor({ name, columns, rows, rowCount, onEditCell, onAddRow, onRemoveRow }: TableEditorProps) {
  return (
    <section className={styles.section} aria-label={`Contenuto di ${name}`}>
      <div className={styles.head}>
        <h2 className={styles.title}>{name}</h2>
        <span>Scrivi null per un valore assente.</span>
        {rowCount > rows.length && <span>Si modificano le prime {rows.length} righe; la pipeline le legge tutte.</span>}
        {rowCount <= rows.length && (
          <button type="button" className={styles.add} onClick={onAddRow}>
            Aggiungi riga
          </button>
        )}
      </div>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col" aria-label="Riga" />
              {columns.map((column) => (
                <th key={column.name} scope="col">
                  {column.name} <span className={styles.type}>{column.type}</span>
                </th>
              ))}
              <th scope="col" aria-label="Azioni" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                <th scope="row">{i + 1}</th>
                {row.map((cell, k) => (
                  <td key={k}>
                    {columns[k]!.editable ? (
                      // La chiave cambia col valore: il testo in modifica riparte da quello salvato.
                      <Cell key={`${cell.isNull}:${cell.text}`} label={`Riga ${i + 1}, ${columns[k]!.name}`} cell={cell} onEdit={(text) => onEditCell(i, k, text)} />
                    ) : (
                      <span className={`${styles.nested} ${cell.isNull ? styles.null : ''}`} title="I valori annidati non si modificano qui">
                        {cell.isNull ? 'null' : cell.text}
                      </span>
                    )}
                  </td>
                ))}
                <td>
                  <button type="button" className={styles.remove} aria-label={`Elimina riga ${i + 1}`} onClick={() => onRemoveRow(i)}>
                    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M5 5l14 14M19 5L5 19" />
                    </svg>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Cell({ label, cell, onEdit }: { label: string; cell: TableCell; onEdit: (text: string) => string | null }) {
  const [draft, setDraft] = useState(cell.text);
  const [problem, setProblem] = useState<string | null>(null);

  const save = () => {
    const isSame = draft === cell.text;
    const next = isSame ? null : onEdit(draft);
    setProblem(next);
    // Un valore accettato ma identico a prima (per esempio "null" su un null) torna alla forma salvata.
    if (next === null && cell.isNull && draft === 'null') setDraft('');
  };

  return (
    <>
      <input
        aria-label={label}
        aria-invalid={problem !== null}
        value={draft}
        style={{ minWidth: `max(96px, calc(${Math.min(draft.length, MAX_CELL_CHARACTERS)}ch + 20px))` }}
        placeholder={cell.isNull ? 'null' : ''}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === 'Enter') save();
          if (event.key === 'Escape') {
            setDraft(cell.text);
            setProblem(null);
          }
        }}
      />
      {problem && (
        <span className={styles.problem} role="alert">
          {problem}
        </span>
      )}
    </>
  );
}
