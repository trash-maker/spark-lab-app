import type { ReactNode } from 'react';
import type { useStructureEditor } from '../../hooks/useStructureEditor';
import { ColumnTable } from '../column-table';
import { FormPage } from '../form-page';
import styles from './StructureEditor.module.css';

type Editor = NonNullable<NonNullable<ReturnType<typeof useStructureEditor>>['editor']>;

export interface StructureEditorProps extends Editor {
  /** Il passaggio tra dati e struttura, accanto al titolo. */
  toggle: ReactNode;
}

export function StructureEditor({ name, typed, hasHeader, rowCount, rows, change, columnActions, onApply, onCancel, toggle }: StructureEditorProps) {
  const { effects, losses, usedNames } = change;
  return (
    <FormPage
      title={name}
      toggle={toggle}
      submitLabel="Applica"
      canSubmit={change.hasChanges && change.problem === null}
      problem={change.hasChanges ? change.problem : null}
      onSubmit={onApply}
      onCancel={onCancel}
      side={
        <>
          <h3 className={styles.title}>{rowCount === 1 ? 'Cosa cambia nella riga' : `Cosa cambia nelle ${rowCount.toLocaleString('it-IT')} righe`}</h3>
          {!change.hasChanges && <p>Ancora niente.</p>}
          {effects.length > 0 && (
            <ul className={styles.effects}>
              {effects.map((effect, i) => (
                <li key={i}>
                  <strong>{effect.name}</strong>: {effect.text}
                </li>
              ))}
            </ul>
          )}
          {losses.length > 0 && (
            <div className={styles.warning}>
              <h4>Si perdono dei dati</h4>
              {losses.map((loss) => (
                <p key={loss}>{loss}</p>
              ))}
            </div>
          )}
          {usedNames.length > 0 && (
            <div className={styles.warning}>
              <h4>{usedNames.length === 1 ? 'Lo script usa un nome che sparisce' : 'Lo script usa nomi che spariscono'}</h4>
              <p>
                {usedNames.map((used) => `«${used}»`).join(', ')} {usedNames.length === 1 ? 'compare' : 'compaiono'} in pipeline.sql. Lo script non viene modificato da solo.
              </p>
            </div>
          )}
        </>
      }
    >
      <h3 className={styles.title}>Colonne</h3>
      <ColumnTable rows={rows} typed={typed} marksNew notes={change.notes} {...columnActions} />
      {!hasHeader && <p className={styles.hint}>Lo script legge questo file senza la riga dei nomi: Spark li ricava dalla posizione, quindi quelli scritti qui non si salvano.</p>}
    </FormPage>
  );
}
