import type { LayoutField } from '@spark-lab/sources';
import { useEffect, useRef, type ReactNode } from 'react';
import { IconButton } from '../icon-button';
import { NumberInput } from '../number-input';
import styles from './LayoutTable.module.css';

export interface LayoutTableProps {
  fields: LayoutField[];
  /** I byte di ogni campo, per id. */
  positions: ReadonlyMap<number, string>;
  onChange: (id: number, patch: Partial<LayoutField>) => void;
  onMove: (id: number, step: -1 | 1) => void;
  onRemove: (id: number) => void;
  /** Aggiunge un campo al record, o alla lista indicata. */
  onAdd: (kind: 'number' | 'list', list?: number) => void;
}

const KINDS: { value: LayoutField['kind']; label: string }[] = [
  { value: 'number', label: 'Numero' },
  { value: 'text', label: 'Testo' },
  { value: 'packed', label: 'Compresso (COMP-3)' },
  { value: 'binary', label: 'Binario (COMP)' },
  { value: 'list', label: 'Lista' },
];

/** I campi di un tracciato COBOL; quelli di una lista stanno rientrati sotto di lei. */
export function LayoutTable({ fields, positions, onAdd, ...actions }: LayoutTableProps) {
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const knownRef = useRef<Set<string> | null>(null);
  const addedRef = useRef(false);

  // Il nome del primo campo comparso dopo un'aggiunta è quello da scrivere.
  useEffect(() => {
    const inputs = [...(bodyRef.current?.querySelectorAll<HTMLInputElement>('input[data-field]') ?? [])];
    if (addedRef.current) inputs.find((input) => !knownRef.current?.has(input.dataset.field!))?.focus();
    addedRef.current = false;
    knownRef.current = new Set(inputs.map((input) => input.dataset.field!));
  }, [fields]);

  const add = (kind: 'number' | 'list', list?: number) => {
    addedRef.current = true;
    onAdd(kind, list);
  };

  const renderRows = (group: LayoutField[], parent: LayoutField | null): ReactNode[] =>
    group.flatMap((field, i) => {
      const label = field.name || (parent ? `campo ${i + 1} della lista ${parent.name}` : `campo ${i + 1}`);
      const isList = field.kind === 'list';
      const isNumber = !isList && field.kind !== 'text';
      return [
        <tr key={field.id} className={isList ? styles.list : undefined}>
          <th scope="row">{parent ? '' : i + 1}</th>
          <td className={parent ? styles.inside : undefined}>
            <input
              className={`input ${styles.name}`}
              data-field={field.id}
              aria-label={`Nome del ${parent ? `campo ${i + 1} della lista ${parent.name}` : `campo ${i + 1}`}`}
              value={field.name}
              spellCheck={false}
              onChange={(event) => actions.onChange(field.id, { name: event.target.value })}
            />
          </td>
          <td>
            <select className={`input ${styles.kind}`} aria-label={`Tipo di ${label}`} value={field.kind} onChange={(event) => actions.onChange(field.id, { kind: event.target.value as LayoutField['kind'] })}>
              {KINDS.filter(({ value }) => value !== 'list' || !parent).map(({ value, label: text }) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          </td>
          <td colSpan={isList ? 3 : 1}>
            {isList ? (
              <div className={styles.range}>
                {field.counter !== null && (
                  <>
                    <span>da</span>
                    <NumberInput label={`Minimo di elementi di ${label}`} value={field.min} onChange={(min) => actions.onChange(field.id, { min })} />
                    <span>a</span>
                  </>
                )}
                <NumberInput label={`${field.counter === null ? 'Numero' : 'Massimo'} di elementi di ${label}`} value={field.max} min={1} onChange={(max) => actions.onChange(field.id, { max })} />
                {field.counter === null && <span>elementi</span>}
              </div>
            ) : (
              <NumberInput label={`Lunghezza di ${label}`} value={field.length} min={1} onChange={(length) => actions.onChange(field.id, { length })} />
            )}
          </td>
          {!isList && (
            <>
              <td>{isNumber && <NumberInput label={`Decimali di ${label}`} value={field.decimals} onChange={(decimals) => actions.onChange(field.id, { decimals })} />}</td>
              <td>
                {isNumber && (
                  <input type="checkbox" className={styles.check} aria-label={`${label} ha il segno`} checked={field.signed} onChange={(event) => actions.onChange(field.id, { signed: event.target.checked })} />
                )}
              </td>
            </>
          )}
          <td>{positions.get(field.id) ?? '–'}</td>
          <td className={styles.actions}>
            <IconButton icon="up" label={`Sposta in alto ${label}`} disabled={i === 0} onClick={() => actions.onMove(field.id, -1)} />
            <IconButton icon="down" label={`Sposta in basso ${label}`} disabled={i === group.length - 1} onClick={() => actions.onMove(field.id, 1)} />
            <IconButton icon="remove" label={`Togli ${label}`} onClick={() => actions.onRemove(field.id)} />
          </td>
        </tr>,
        ...(isList
          ? [
              ...renderRows(field.fields, field),
              <tr key={`${field.id}-add`}>
                <th aria-hidden="true" />
                <td colSpan={7} className={styles.inside}>
                  <button type="button" className={styles.button} onClick={() => add('number', field.id)}>
                    Aggiungi campo della lista
                  </button>
                </td>
              </tr>,
            ]
          : []),
      ];
    });

  return (
    <>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col" aria-label="Posizione" />
              <th scope="col">Nome</th>
              <th scope="col">Tipo</th>
              <th scope="col">Lunghezza</th>
              <th scope="col">Decimali</th>
              <th scope="col">Segno</th>
              <th scope="col">Byte</th>
              <th scope="col" aria-label="Azioni" />
            </tr>
          </thead>
          <tbody ref={bodyRef}>{renderRows(fields, null)}</tbody>
        </table>
      </div>
      <div className={styles.range}>
        <button type="button" className={styles.button} onClick={() => add('number')}>
          Aggiungi campo
        </button>
        <button type="button" className={styles.button} onClick={() => add('list')}>
          Aggiungi lista
        </button>
      </div>
    </>
  );
}
