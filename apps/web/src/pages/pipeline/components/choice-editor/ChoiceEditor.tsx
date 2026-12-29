import { useId, useState, type FormEvent, type ReactNode } from 'react';
import type { RecordChoice, VersionSwitch } from '../../lib/record-view';
import styles from './ChoiceEditor.module.css';

export interface ChoiceEditorProps {
  choice: RecordChoice;
  /** I dati di un'altra versione rimasti in quella appena scelta. */
  stale: VersionSwitch | null;
  onKeepBytes: () => void;
  /** Le funzioni restituiscono il motivo se la modifica non si può fare. */
  onChoose: (version: string) => string | null;
  onClear: (version: string) => string | null;
  onDecide: (versions: { name: string; values: string }[], field: string) => string | null;
  /** I campi delle versioni che si leggono. */
  children: ReactNode;
}

const quoteAll = (values: string[]) => values.map((value) => `«${value}»`).join(', ');

/** Le alternative (REDEFINES) di un record: la versione che vale, o tutte se nessun campo decide. */
export function ChoiceEditor({ choice, stale, onKeepBytes, onChoose, onClear, onDecide, children }: ChoiceEditorProps) {
  const { versions, decider, active, position, candidates } = choice;
  const [problem, setProblem] = useState<string | null>(null);
  const [isDeciding, setIsDeciding] = useState(false);
  const names = versions.map((version) => version.name).join(' o ');
  const bytes = position[0] === position[1] ? `byte ${position[0]}` : `byte ${position[0]}–${position[1]}`;
  const selectable = versions.filter((version) => version.ids.length > 0);
  const others = selectable.filter((version) => version.name !== active);

  return (
    <section className={styles.choice} aria-label={`Alternative ${names}`}>
      <div className={styles.head}>
        <h3 className={styles.title}>{active ?? names}</h3>
        <span>
          {decider === null ? `${versions.length} letture degli stessi dati, ${bytes}` : active === null ? bytes : `versione per ${decider.name} = ${decider.value}, ${bytes}`}
        </span>
        {candidates.length > 0 && !isDeciding && (
          <button type="button" className={`${styles.button} ${styles.end}`} onClick={() => setIsDeciding(true)}>
            Scegli il campo che decide
          </button>
        )}
      </div>
      {problem && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
      {isDeciding && candidates.length > 0 && <DecideForm choice={choice} onDecide={onDecide} onCancel={() => setIsDeciding(false)} />}
      {stale && active !== null && (
        <div className={styles.warning} role="status">
          <p>
            <strong>{stale.from === null ? 'Questi byte contengono già dei dati' : `Questi byte contengono ancora ${stale.from}`}</strong>
            {stale.from === null ? `Controlla che siano di ${active}, oppure azzerali.` : `Ora vale ${active}: i valori qui sotto non hanno senso finché non li riscrivi.`}
          </p>
          <button type="button" className={`${styles.button} ${styles.primary}`} onClick={() => setProblem(onClear(active))}>
            Azzera {active}
          </button>
          <button type="button" className={styles.button} onClick={onKeepBytes}>
            Tieni i byte
          </button>
        </div>
      )}
      {decider !== null && active === null && (
        <div className={styles.empty}>
          <p>
            {decider.value === ''
              ? `${decider.name} è vuoto: nessuna versione vale per questo record.`
              : `${decider.name} vale «${decider.value}», ma le versioni sono per ${quoteAll(selectable.flatMap((version) => version.ids))}: Spark le legge come null.`}
          </p>
          <div className={styles.buttons}>
            {selectable.map(({ name }) => (
              <button key={name} type="button" className={styles.button} onClick={() => setProblem(onChoose(name))}>
                Usa {name}
              </button>
            ))}
          </div>
        </div>
      )}
      {children}
      {decider !== null && active === null && (
        <p className={styles.note}>
          {bytes[0]!.toUpperCase() + bytes.slice(1)} <code>{choice.hex}</code>
        </p>
      )}
      {active !== null && others.length > 0 && (
        <p className={styles.note}>{others.map(({ name, ids }) => `${name} vale per ${decider!.name} = ${ids.join(', ')}`).join('; ')}: in questo record non si legge.</p>
      )}
      {decider === null && <p className={styles.note}>Se modifichi una lettura cambiano anche le altre.</p>}
    </section>
  );
}

function DecideForm({ choice, onDecide, onCancel }: { choice: RecordChoice; onCancel: () => void } & Pick<ChoiceEditorProps, 'onDecide'>) {
  const id = useId();
  const [field, setField] = useState(choice.candidates[0]!);
  const [values, setValues] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const refused = onDecide(choice.versions.map(({ name }) => ({ name, values: values[name] ?? '' })), field);
    setProblem(refused);
    if (refused === null) onCancel();
  };
  return (
    <form className={styles.form} aria-label="Il campo che decide" onSubmit={handleSubmit} onChange={() => setProblem(null)}>
      <div className={styles.fields}>
        <div className={styles.field}>
          <label htmlFor={`${id}-field`}>Campo</label>
          <select id={`${id}-field`} className="input" autoFocus value={field} onChange={(event) => setField(event.target.value)}>
            {choice.candidates.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
        {choice.versions.map(({ name }) => (
          <div key={name} className={styles.field}>
            <label htmlFor={`${id}-${name}`}>{name} quando vale</label>
            <input id={`${id}-${name}`} className="input" value={values[name] ?? ''} spellCheck={false} onChange={(event) => setValues({ ...values, [name]: event.target.value })} />
          </div>
        ))}
      </div>
      {problem && (
        <p className={styles.refused} role="alert">
          {problem}
        </p>
      )}
      <p>Aggiunge segment_field e redefine-segment-id-map alla lettura di questo file nello script. Più valori si separano con la virgola.</p>
      <div className={styles.buttons}>
        <button type="submit" className={`${styles.button} ${styles.primary}`}>
          Aggiungi allo script
        </button>
        <button type="button" className={styles.button} onClick={onCancel}>
          Annulla
        </button>
      </div>
    </form>
  );
}
