import type { ReactNode } from 'react';
import styles from './SourceGrid.module.css';

export interface SourceGridProps {
  name: string;
  /** Il passaggio tra dati e struttura, accanto al titolo. */
  toggle?: ReactNode;
  /** Righe grezze del file, intestazione compresa. */
  rows: string[][];
  onChange: (rows: string[][]) => void;
}

/** Oltre questa soglia una tabella di campi modificabili rallenta il browser. */
const MAX_EDITABLE_ROWS = 300;

export function SourceGrid({ name, toggle, rows, onChange }: SourceGridProps) {
  const width = Math.max(1, ...rows.slice(0, MAX_EDITABLE_ROWS).map((row) => row.length));
  const columns = Array.from({ length: width }, (_, i) => i);

  const handleCell = (rowIndex: number, column: number, value: string) =>
    onChange(
      rows.map((row, i) => {
        if (i !== rowIndex) return row;
        const next = Array.from({ length: Math.max(row.length, column + 1) }, (_, k) => row[k] ?? '');
        next[column] = value;
        return next;
      }),
    );

  return (
    <section className={styles.section} aria-label={`Contenuto di ${name}`}>
      <div className={styles.head}>
        <h2 className={styles.title}>{name}</h2>
        {toggle}
        {rows.length > MAX_EDITABLE_ROWS && <span>Si modificano le prime {MAX_EDITABLE_ROWS} righe; la pipeline le legge tutte.</span>}
        <button type="button" className={styles.add} onClick={() => onChange([...rows, columns.map(() => '')])}>
          Aggiungi riga
        </button>
      </div>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <tbody>
            {rows.slice(0, MAX_EDITABLE_ROWS).map((row, i) => (
              <tr key={i}>
                <th scope="row">{i + 1}</th>
                {columns.map((column) => (
                  <td key={column}>
                    <input
                      aria-label={`Riga ${i + 1}, campo ${column + 1}`}
                      value={row[column] ?? ''}
                      onChange={(event) => handleCell(i, column, event.target.value)}
                    />
                  </td>
                ))}
                <td>
                  <button type="button" className={styles.remove} aria-label={`Elimina riga ${i + 1}`} onClick={() => onChange(rows.filter((_, k) => k !== i))}>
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
