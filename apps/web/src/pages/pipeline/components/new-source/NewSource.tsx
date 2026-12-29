import { CODE_PAGE_NAMES, type LayoutField } from '@spark-lab/sources';
import { useId, useState } from 'react';
import type { useNewSource } from '../../hooks/useNewSource';
import { counterName, deciderFields } from '../../lib/layout-rows';
import type { NewSourceKind } from '../../lib/new-source';
import { ColumnTable } from '../column-table';
import { FormPage } from '../form-page';
import { LayoutTable } from '../layout-table';
import { NumberInput } from '../number-input';
import { Segmented } from '../segmented';
import styles from './NewSource.module.css';

export type NewSourceProps = NonNullable<ReturnType<typeof useNewSource>['editor']>;

const KINDS: { value: NewSourceKind; label: string }[] = [
  { value: 'csv', label: 'CSV' },
  { value: 'parquet', label: 'Parquet' },
  { value: 'ebcdic', label: 'EBCDIC' },
  { value: 'text', label: 'Testo' },
];

const DELIMITERS = [
  { value: ';', label: 'Punto e virgola ( ; )' },
  { value: ',', label: 'Virgola ( , )' },
  { value: '\t', label: 'Tabulazione' },
  { value: '|', label: 'Barra ( | )' },
];

export function NewSource(props: NewSourceProps) {
  const { draft, result, onChange } = props;
  const { kind } = draft;
  const id = useId();
  return (
    <FormPage title="Nuova sorgente" submitLabel="Crea sorgente" problem={props.problem} onSubmit={props.onCreate} onCancel={props.onCancel} side={<Side {...props} />}>
      <div className={styles.fields}>
        <div className={styles.field}>
          <span>Formato</span>
          <Segmented label="Formato" options={KINDS} value={kind} onChange={props.onKind} />
        </div>
        <div className={styles.field}>
          <label htmlFor={`${id}-name`}>Nome del file</label>
          <input id={`${id}-name`} className={`input ${styles.text}`} value={draft.name} spellCheck={false} autoFocus onFocus={(event) => event.target.select()} onChange={(event) => onChange({ name: event.target.value })} />
        </div>
        {kind === 'ebcdic' && (
          <div className={styles.field}>
            <label htmlFor={`${id}-copybook`}>Copybook</label>
            <input id={`${id}-copybook`} className={`input ${styles.text}`} value={draft.copybookName ?? result.copybookName} spellCheck={false} onChange={(event) => onChange({ copybookName: event.target.value })} />
          </div>
        )}
        {kind !== 'text' && (
          <div className={styles.field}>
            <label htmlFor={`${id}-rows`}>{kind === 'ebcdic' ? 'Record vuoti iniziali' : 'Righe vuote iniziali'}</label>
            <NumberInput id={`${id}-rows`} value={draft.emptyRows} onChange={(emptyRows) => onChange({ emptyRows })} />
          </div>
        )}
      </div>

      {kind === 'csv' && (
        <>
          <div className={styles.fields}>
            <div className={styles.field}>
              <label htmlFor={`${id}-delimiter`}>Separatore</label>
              <select id={`${id}-delimiter`} className="input" value={draft.delimiter} onChange={(event) => onChange({ delimiter: event.target.value })}>
                {DELIMITERS.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <label className={styles.check}>
              <input type="checkbox" checked={draft.header} onChange={(event) => onChange({ header: event.target.checked })} />
              Prima riga con i nomi delle colonne
            </label>
          </div>
          {!draft.header && <p className={styles.hint}>Senza la riga dei nomi, Spark chiama le colonne _c0, _c1 e così via.</p>}
        </>
      )}
      {(kind === 'csv' || kind === 'parquet') && (
        <>
          <h3 className={styles.title}>Colonne</h3>
          <ColumnTable rows={draft.columns} typed={kind === 'parquet'} {...props.columnActions} />
          <p className={styles.hint}>Puoi incollare più nomi insieme, uno per riga o separati da virgola.</p>
        </>
      )}
      {kind === 'ebcdic' && <Layout {...props} />}
      {kind === 'text' && <p className={styles.hint}>Il file nasce vuoto: il testo si scrive dopo averlo creato.</p>}
    </FormPage>
  );
}

function Layout({ draft, result, onChange, layoutActions }: NewSourceProps) {
  const id = useId();
  const isTable = draft.copybookText === null;
  return (
    <>
      <div className={styles.fields}>
        <div className={styles.field}>
          <label htmlFor={`${id}-format`}>Record</label>
          <select id={`${id}-format`} className="input" value={result.recordFormat} onChange={(event) => onChange({ recordFormat: event.target.value as 'F' | 'V' })}>
            <option value="F">Lunghezza fissa (F)</option>
            <option value="V">Lunghezza variabile (V)</option>
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor={`${id}-page`}>Code page</label>
          <select id={`${id}-page`} className="input" value={draft.codePage} onChange={(event) => onChange({ codePage: event.target.value })}>
            {CODE_PAGE_NAMES.map((name) => (
              <option key={name} value={name}>
                {name === 'cp1140' ? 'cp1140 (con euro)' : name}
              </option>
            ))}
          </select>
        </div>
        {result.hasVariableList && (
          <p className={styles.advice}>
            {result.recordFormat === 'V' ? 'Lunghezza variabile: la lista ha un numero variabile di elementi.' : 'Ogni record riserva lo spazio per il massimo di elementi.'}
          </p>
        )}
      </div>
      <div className={styles.titleRow}>
        <h3 className={styles.title}>Campi del tracciato</h3>
        <Segmented
          label="Come scrivere il tracciato"
          options={[
            { value: 'table', label: 'Tabella' },
            { value: 'text', label: 'Incolla copybook' },
          ]}
          value={isTable ? 'table' : 'text'}
          onChange={(mode) => onChange({ copybookText: mode === 'table' ? null : (draft.copybookText ?? result.copybook ?? '') })}
        />
      </div>
      {isTable ? (
        <LayoutTable fields={draft.layout} positions={result.positions} {...layoutActions} />
      ) : (
        <textarea
          className={`input ${styles.copybook}`}
          aria-label="Copybook"
          value={draft.copybookText ?? ''}
          spellCheck={false}
          wrap="off"
          placeholder={'       01  RECORD.\n           05  CODICE  PIC 9(6).'}
          onChange={(event) => onChange({ copybookText: event.target.value })}
        />
      )}
      <p className={styles.hint}>
        {isTable ? 'La lunghezza di un numero comprende i decimali. Liste e alternative una dentro l’altra si scrivono con «Incolla copybook».' : 'Tornando alla tabella questo testo si perde.'}
      </p>
    </>
  );
}

function Side({ draft, result, preview, schema, onChange, onSchema, layoutActions }: NewSourceProps) {
  const { kind } = draft;
  const isTable = kind === 'ebcdic' && draft.copybookText === null;
  return (
    <>
      {isTable && draft.layout.filter((field) => field.kind === 'list').map((list) => <ListOptions key={list.id} list={list} onChange={(patch) => layoutActions.onChange(list.id, patch)} />)}
      {isTable && draft.layout.filter((field) => field.kind === 'choice').map((choice) => <ChoiceOptions key={choice.id} choice={choice} layout={draft.layout} positions={result.positions} onChange={(patch) => layoutActions.onChange(choice.id, patch)} />)}
      {isTable && (
        <>
          <h3 className={styles.title}>Copybook generato</h3>
          {result.copybook ? <pre className={styles.code}>{result.copybook.replace(/^ {7}/gm, '')}</pre> : <p>Compare quando tutti i campi hanno un nome.</p>}
        </>
      )}
      {kind === 'ebcdic' && result.recordSize && <p>{describeSize(result.recordSize, result.recordFormat)}</p>}
      <h3 className={styles.title}>Lettura generata</h3>
      {result.sql === null ? (
        <p>Lo script legge già un file con questo nome: non serve aggiungere altro.</p>
      ) : (
        <>
          <pre className={`${styles.code} ${styles.sql}`}>{result.sql}</pre>
          <label className={styles.check}>
            <input type="checkbox" checked={draft.addRead} onChange={(event) => onChange({ addRead: event.target.checked })} />
            Aggiungi la lettura in cima allo script
          </label>
        </>
      )}
      {kind === 'csv' && (
        <>
          <h3 className={styles.title}>Anteprima del file</h3>
          {preview ? <pre className={styles.code}>{preview}</pre> : <p>Compare quando tutte le colonne hanno un nome.</p>}
          <p>In un CSV le colonne sono testo: i tipi si danno nello script con CAST o inferSchema.</p>
        </>
      )}
      {kind === 'parquet' && <SchemaText value={schema} onEdit={onSchema} />}
    </>
  );
}

function describeSize([min, max]: [number, number], format: 'F' | 'V'): string {
  return format === 'V' && min !== max ? `Record da ${min} a ${max} byte.` : `Record da ${max} byte.`;
}

function ListOptions({ list, onChange }: { list: LayoutField; onChange: (patch: Partial<LayoutField>) => void }) {
  const id = useId();
  const isVariable = list.counter !== null;
  return (
    <div className={styles.list}>
      <h3 className={styles.title}>Lista {list.name}</h3>
      <Segmented
        label={`Elementi di ${list.name || 'questa lista'}`}
        options={[
          { value: 'variable', label: 'Numero variabile' },
          { value: 'fixed', label: 'Numero fisso' },
        ]}
        value={isVariable ? 'variable' : 'fixed'}
        onChange={(mode) => onChange({ counter: mode === 'variable' ? '' : null })}
      />
      {isVariable && (
        <>
          <div className={styles.counter}>
            <label htmlFor={id}>Contatore</label>
            <input id={id} className="input" value={list.counter ?? ''} placeholder={counterName({ ...list, counter: '' }) ?? ''} spellCheck={false} onChange={(event) => onChange({ counter: event.target.value })} />
          </div>
          <p>Il contatore si crea da solo, prima della lista.</p>
        </>
      )}
    </div>
  );
}

function ChoiceOptions({ choice, layout, positions, onChange }: { choice: LayoutField; layout: LayoutField[]; positions: ReadonlyMap<number, string>; onChange: (patch: Partial<LayoutField>) => void }) {
  const id = useId();
  const candidates = deciderFields(layout);
  const isDecided = choice.decider !== null;
  // Cobrix sceglie la versione in un solo blocco di alternative.
  const isTaken = layout.some((field) => field.kind === 'choice' && field.id !== choice.id && field.decider !== null);
  const hasGaps = new Set(choice.fields.map((version) => positions.get(version.id))).size > 1;
  return (
    <div className={styles.list}>
      <h3 className={styles.title}>Alternative {choice.fields.map((version) => version.name).filter(Boolean).join(' o ')}</h3>
      {isTaken && !isDecided ? (
        <p>Spark legge tutte le versioni: un campo può decidere in un solo blocco di alternative, e qui ce n’è già uno.</p>
      ) : (
        <>
          <p>Quale versione vale lo decide</p>
          <Segmented
            label="Chi decide quale versione vale"
            options={[
              { value: 'field', label: 'Un campo' },
              { value: 'none', label: 'Nessuno' },
            ]}
            value={isDecided ? 'field' : 'none'}
            onChange={(mode) => onChange({ decider: mode === 'none' ? null : (choice.decider ?? candidates[0]?.id ?? 0) })}
          />
          {isDecided ? (
            <>
              <div className={styles.counter}>
                <label htmlFor={id}>Campo</label>
                <select id={id} className="input" value={candidates.some((field) => field.id === choice.decider) ? choice.decider! : ''} onChange={(event) => onChange({ decider: Number(event.target.value) })}>
                  <option value="" disabled>
                    Scegli un campo
                  </option>
                  {candidates.map((field) => (
                    <option key={field.id} value={field.id}>
                      {field.name || `campo ${layout.indexOf(field) + 1}`}
                    </option>
                  ))}
                </select>
              </div>
              <p>Più valori per la stessa versione si separano con la virgola.</p>
            </>
          ) : (
            <p>Spark legge gli stessi byte in tutti i modi.</p>
          )}
        </>
      )}
      {hasGaps && <p>Il posto riservato è quello della versione più lunga: nelle altre i byte liberi restano spazi.</p>}
    </div>
  );
}

/** Lo schema della tabella come testo: scrivendolo o incollandolo la tabella si riempie. */
function SchemaText({ value, onEdit }: { value: string; onEdit: (text: string) => string | null }) {
  const id = useId();
  // Mentre si scrive si tiene il testo com'è; finito, si torna a quello ricavato dalla tabella.
  const [written, setWritten] = useState<{ text: string; problem: string | null } | null>(null);
  return (
    <>
      <h3 className={styles.title}>
        <label htmlFor={id}>Schema come testo</label>
      </h3>
      <textarea
        id={id}
        className={`input ${styles.schema}`}
        value={written?.text ?? value}
        spellCheck={false}
        placeholder={'id BIGINT,\nnome STRING'}
        aria-invalid={Boolean(written?.problem)}
        onChange={(event) => setWritten({ text: event.target.value, problem: onEdit(event.target.value) })}
        onBlur={() => !written?.problem && setWritten(null)}
      />
      {written?.problem && (
        <p className={styles.problem} role="alert">
          La tabella non è aggiornata: {written.problem}.
        </p>
      )}
      <p>Puoi incollare uno schema Spark: la tabella si compila da sola.</p>
    </>
  );
}
