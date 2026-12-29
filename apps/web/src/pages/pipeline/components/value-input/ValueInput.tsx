import { useState } from 'react';
import styles from './ValueInput.module.css';

export interface ValueInputProps {
  label: string;
  value: string | null;
  /** Perché il valore non si può modificare, se è così. */
  locked: string | null;
  /** Restituisce il motivo se il valore non va bene. */
  onEdit: (text: string) => string | null;
  onFocus?: () => void;
}

/** Un valore che si salva con Invio o uscendo dal campo, e si annulla con Esc. */
export function ValueInput({ label, value, locked, onEdit, onFocus }: ValueInputProps) {
  const [draft, setDraft] = useState(value ?? '');
  const [problem, setProblem] = useState<string | null>(null);

  const save = () => setProblem(draft === (value ?? '') ? null : onEdit(draft));

  return (
    <>
      <input
        className={styles.input}
        aria-label={label}
        aria-invalid={problem !== null}
        value={draft}
        placeholder={value === null ? 'null' : ''}
        readOnly={locked !== null}
        title={locked ?? undefined}
        onFocus={onFocus}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === 'Enter') save();
          if (event.key === 'Escape') {
            setDraft(value ?? '');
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
