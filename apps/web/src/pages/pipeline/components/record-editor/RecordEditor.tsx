import { useState } from 'react';
import type { HexLine, RecordField, RecordSummary } from '../../lib/record-view';
import styles from './RecordEditor.module.css';

export interface RecordEditorProps {
  name: string;
  /** Perché il file non si riesce a leggere: in questo caso si mostrano i suoi byte. */
  problem: string | null;
  dump: HexLine[];
  count: number;
  records: RecordSummary[];
  selected: number;
  fields: RecordField[];
  onSelect: (index: number) => void;
  /** Restituisce il motivo se il valore non entra nel campo. */
  onEditField: (field: number, text: string) => string | null;
  onRemove: () => void;
  onDuplicate: () => void;
}

export function RecordEditor(props: RecordEditorProps) {
  const { name, problem, records, count, selected } = props;
  return (
    <section className={styles.section} aria-label={`Contenuto di ${name}`}>
      <div className={styles.head}>
        <h2 className={styles.title}>{name}</h2>
        {!problem && <span>{count === 1 ? '1 record' : `${count.toLocaleString('it-IT')} record`}</span>}
        {count > records.length && <span>Si modificano i primi {records.length}; la pipeline li legge tutti.</span>}
        {records.length > 0 && (
          <div className={styles.actions}>
            <button type="button" className={styles.button} onClick={props.onDuplicate}>
              Duplica record
            </button>
            <button type="button" className={styles.button} onClick={props.onRemove}>
              Elimina record
            </button>
          </div>
        )}
      </div>
      {problem ? (
        <div className={styles.scroll}>
          <p className={styles.problem} role="alert">
            {problem}
          </p>
          <pre className={styles.dump} aria-label="Primi byte del file">
            {props.dump.map(({ offset, hex, text }) => `${String(offset).padStart(6)}  ${hex.padEnd(47)}  ${text}`).join('\n')}
          </pre>
        </div>
      ) : (
        <div className={styles.body}>
          <ol className={styles.records} aria-label="Record">
            {records.map((record, i) => (
              <li key={i}>
                <button
                  type="button"
                  aria-pressed={i === selected}
                  className={`${styles.record} ${i === selected ? styles.selected : ''}`}
                  onClick={() => props.onSelect(i)}
                >
                  <span className={styles.number}>{i + 1}</span>
                  <span className={styles.preview}>{record.text || '(vuoto)'}</span>
                  <span className={styles.size}>{record.size} byte</span>
                </button>
              </li>
            ))}
          </ol>
          <div className={styles.scroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Campo</th>
                  <th scope="col">Tipo</th>
                  <th scope="col">Byte</th>
                  <th scope="col">Valore</th>
                  <th scope="col">Esadecimale</th>
                </tr>
              </thead>
              <tbody>
                {props.fields.map((field, i) => (
                  // La chiave cambia con i byte: il testo in modifica riparte dal valore salvato.
                  <FieldRow key={`${selected}:${field.id}:${field.hex}`} field={field} onEdit={(text) => props.onEditField(i, text)} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

function FieldRow({ field, onEdit }: { field: RecordField; onEdit: (text: string) => string | null }) {
  const [draft, setDraft] = useState(field.value ?? '');
  const [problem, setProblem] = useState<string | null>(null);

  const save = () => setProblem(draft === (field.value ?? '') ? null : onEdit(draft));
  const cancel = () => {
    setDraft(field.value ?? '');
    setProblem(null);
  };

  return (
    <tr>
      <th scope="row">
        {field.path && <span className={styles.path}>{field.path}.</span>}
        {field.name}
      </th>
      <td className={styles.code}>{field.picture}</td>
      <td className={styles.code}>{field.position}</td>
      <td>
        <input
          aria-label={`Valore di ${field.path ? `${field.path}.` : ''}${field.name}`}
          aria-invalid={problem !== null}
          value={draft}
          placeholder={field.value === null ? 'null' : ''}
          readOnly={field.locked !== null}
          title={field.locked ?? undefined}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === 'Enter') save();
            if (event.key === 'Escape') cancel();
          }}
        />
        {problem && (
          <span className={styles.fieldProblem} role="alert">
            {problem}
          </span>
        )}
      </td>
      <td className={styles.code}>{field.hex}</td>
    </tr>
  );
}
