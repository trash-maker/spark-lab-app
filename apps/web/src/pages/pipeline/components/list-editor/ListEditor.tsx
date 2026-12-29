import type { ListAction } from '@spark-lab/sources';
import { useEffect, useRef, useState } from 'react';
import type { RecordField, RecordList } from '../../lib/record-view';
import { ValueInput } from '../value-input';
import styles from './ListEditor.module.css';

export interface ListEditorProps {
  list: RecordList;
  /** Restituisce il motivo se il valore non entra nel campo. */
  onEditField: (field: number, text: string) => string | null;
  /** Restituisce il motivo se la lista non si può modificare così. */
  onEditList: (action: ListAction) => string | null;
}

const ICONS = {
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  duplicate: 'M9 9h11v11H9zM5 15H4V4h11v1',
  remove: 'M5 5l14 14M19 5L5 19',
};

export function ListEditor({ list, onEditField, onEditList }: ListEditorProps) {
  const { rows, columns, max, counter } = list;
  const name = list.path ? `${list.path}.${list.name}` : list.name;
  const [problem, setProblem] = useState<string | null>(null);
  const [current, setCurrent] = useState<{ row: number; column: number } | null>(null);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  // La riga da mettere a fuoco quando arriva: quella appena aggiunta.
  const pendingRef = useRef<number | null>(null);

  useEffect(() => {
    const row = pendingRef.current;
    if (row === null || row >= rows.length) return;
    pendingRef.current = null;
    bodyRef.current?.rows[row]?.querySelector('input')?.focus();
  }, [rows]);

  const change = (action: ListAction, focus: number | null = null) => {
    pendingRef.current = focus;
    const refused = onEditList(action);
    if (refused) pendingRef.current = null;
    setProblem(refused);
  };

  const detail: RecordField | undefined = current ? rows[current.row]?.[current.column] : undefined;
  const count = counter === null ? `sempre ${max}` : `${rows.length} di ${max} al massimo, contati da ${counter}`;

  return (
    <section className={styles.list} aria-label={`Lista ${name}`}>
      <div className={styles.head}>
        <h3 className={styles.title}>{name}</h3>
        <span>{count}</span>
        {counter !== null && (
          <button type="button" className={styles.button} disabled={!list.canAdd} onClick={() => change({ kind: 'add' }, rows.length)}>
            Aggiungi elemento
          </button>
        )}
      </div>
      {problem && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
      {rows.length === 0 ? (
        <p className={styles.empty}>Nessun elemento in questo record.</p>
      ) : (
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col" aria-label="Elemento" />
                {columns.map((column, i) => (
                  <th key={i} scope="col">
                    {column}
                  </th>
                ))}
                <th scope="col" aria-label="Azioni" />
              </tr>
            </thead>
            <tbody ref={bodyRef}>
              {rows.map((row, i) => (
                <tr key={i}>
                  <th scope="row">{i + 1}</th>
                  {row.map((field, k) => (
                    // La chiave cambia con i byte: il testo in modifica riparte dal valore salvato.
                    <td key={`${k}:${field.hex}`}>
                      <ValueInput
                        label={`${list.name} ${i + 1}, ${columns[k]}`}
                        value={field.value}
                        locked={field.locked}
                        onEdit={(text) => onEditField(field.id, text)}
                        onFocus={() => setCurrent({ row: i, column: k })}
                      />
                    </td>
                  ))}
                  <td className={styles.actions}>
                    <Action icon="up" label={`Sposta in alto l’elemento ${i + 1}`} disabled={i === 0} onClick={() => change({ kind: 'up', element: i })} />
                    <Action icon="down" label={`Sposta in basso l’elemento ${i + 1}`} disabled={i === rows.length - 1} onClick={() => change({ kind: 'down', element: i })} />
                    {counter === null ? (
                      <button type="button" className={styles.clear} aria-label={`Svuota l’elemento ${i + 1}`} onClick={() => change({ kind: 'clear', element: i })}>
                        Svuota
                      </button>
                    ) : (
                      <>
                        <Action icon="duplicate" label={`Duplica l’elemento ${i + 1}`} disabled={!list.canAdd} onClick={() => change({ kind: 'duplicate', element: i }, i + 1)} />
                        <Action icon="remove" label={`Elimina l’elemento ${i + 1}`} disabled={!list.canRemove} onClick={() => change({ kind: 'remove', element: i })} />
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {detail && current && (
        <p className={styles.detail}>
          {columns[current.column]} dell’elemento {current.row + 1}: <code>{detail.picture}</code>, dal byte {detail.position}, <code>{detail.hex}</code>
        </p>
      )}
    </section>
  );
}

function Action({ icon, label, disabled, onClick }: { icon: keyof typeof ICONS; label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" className={styles.icon} aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
        <path d={ICONS[icon]} />
      </svg>
    </button>
  );
}
