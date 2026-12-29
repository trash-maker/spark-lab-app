import type { ListAction } from '@spark-lab/sources';
import type { ReactNode } from 'react';
import type { HexLine, RecordField, RecordSection, RecordSummary, VersionSwitch } from '../../lib/record-view';
import { ChoiceEditor } from '../choice-editor';
import { ListEditor } from '../list-editor';
import { ValueInput } from '../value-input';
import styles from './RecordEditor.module.css';

export interface RecordEditorProps {
  name: string;
  /** Perché il file non si riesce a leggere: in questo caso si mostrano i suoi byte. */
  problem: string | null;
  dump: HexLine[];
  /** Perché l'ultimo record non si è potuto aggiungere. */
  refusal: string | null;
  count: number;
  records: RecordSummary[];
  selected: number;
  /** Il record aperto: campi singoli, liste e alternative, dall'alto in basso. */
  sections: RecordSection[];
  onSelect: (index: number) => void;
  /** Restituisce il motivo se il valore non entra nel campo. */
  onEditField: (field: number, text: string) => string | null;
  /** Restituisce il motivo se la lista non si può modificare così. */
  onEditList: (list: number, action: ListAction) => string | null;
  /** I dati di un'altra versione rimasti in quella appena scelta. */
  stale: VersionSwitch | null;
  onKeepBytes: () => void;
  /** Le funzioni sulle versioni restituiscono il motivo se la modifica non si può fare. */
  onChooseVersion: (choice: number, name: string) => string | null;
  onClearVersion: (choice: number, name: string) => string | null;
  onDecide: (versions: { name: string; values: string }[], field: string) => string | null;
  onAdd: () => void;
  onRemove: () => void;
  onDuplicate: () => void;
}

export function RecordEditor(props: RecordEditorProps) {
  const { name, problem, records, count, selected } = props;
  const renderSection = (section: RecordSection): ReactNode => {
    if (section.kind === 'fields') return <FieldTable key={`fields-${section.fields[0]!.id}`} fields={section.fields} selected={selected} onEditField={props.onEditField} />;
    if (section.kind === 'list') {
      const { list } = section;
      return <ListEditor key={`list-${selected}-${list.id}`} list={list} onEditField={props.onEditField} onEditList={(action) => props.onEditList(list.id, action)} />;
    }
    const { choice } = section;
    return (
      <ChoiceEditor
        key={`choice-${selected}-${choice.id}`}
        choice={choice}
        stale={props.stale?.choice === choice.id ? props.stale : null}
        onKeepBytes={props.onKeepBytes}
        onChoose={(version) => props.onChooseVersion(choice.id, version)}
        onClear={(version) => props.onClearVersion(choice.id, version)}
        onDecide={props.onDecide}
      >
        {choice.sections.map(renderSection)}
      </ChoiceEditor>
    );
  };
  return (
    <section className={styles.section} aria-label={`Contenuto di ${name}`}>
      <div className={styles.head}>
        <h2 className={styles.title}>{name}</h2>
        {!problem && <span>{count === 1 ? '1 record' : `${count.toLocaleString('it-IT')} record`}</span>}
        {count > records.length && <span>Si modificano i primi {records.length}; la pipeline li legge tutti.</span>}
        {!problem && (
          <div className={styles.actions}>
            {count <= records.length && (
              <button type="button" className={styles.button} onClick={props.onAdd}>
                Aggiungi record
              </button>
            )}
            {records.length > 0 && (
              <>
                <button type="button" className={styles.button} onClick={props.onDuplicate}>
                  Duplica record
                </button>
                <button type="button" className={styles.button} onClick={props.onRemove}>
                  Elimina record
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {props.refusal && (
        <p className={styles.problem} role="alert">
          {props.refusal}
        </p>
      )}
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
            {props.sections.map(renderSection)}
          </div>
        </div>
      )}
    </section>
  );
}

function FieldTable({ fields, selected, onEditField }: { fields: RecordField[] } & Pick<RecordEditorProps, 'selected' | 'onEditField'>) {
  return (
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
        {fields.map((field) => (
          <tr key={field.id}>
            <th scope="row">
              {field.path && <span className={styles.path}>{field.path}.</span>}
              {field.name}
            </th>
            <td className={styles.code}>{field.picture}</td>
            <td className={styles.code}>{field.position}</td>
            <td>
              <ValueInput
                // La chiave cambia con i byte: il testo in modifica riparte dal valore salvato.
                key={`${selected}:${field.hex}`}
                label={`Valore di ${field.path ? `${field.path}.` : ''}${field.name}`}
                value={field.value}
                locked={field.locked}
                onEdit={(text) => onEditField(field.id, text)}
              />
            </td>
            <td className={styles.code}>{field.hex}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
