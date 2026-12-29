import type { ReactNode } from 'react';
import styles from './FormPage.module.css';

export interface FormPageProps {
  title: string;
  /** Accanto al titolo. */
  toggle?: ReactNode;
  submitLabel: string;
  canSubmit?: boolean;
  /** Perché non si può confermare. */
  problem: string | null;
  onSubmit: () => void;
  onCancel: () => void;
  /** Il pannello a destra: conseguenze e anteprime. */
  side: ReactNode;
  children: ReactNode;
}

/** Una scheda da compilare e confermare, con le conseguenze a lato. */
export function FormPage({ title, toggle, submitLabel, canSubmit = true, problem, onSubmit, onCancel, side, children }: FormPageProps) {
  return (
    <section className={styles.page} aria-label={title}>
      <div className={styles.head}>
        <h2 className={styles.title}>{title}</h2>
        {toggle}
        <div className={styles.actions}>
          <button type="button" className={styles.cancel} onClick={onCancel}>
            Annulla
          </button>
          <button type="button" className={styles.submit} disabled={!canSubmit} onClick={onSubmit}>
            {submitLabel}
          </button>
        </div>
      </div>
      {problem && (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      )}
      <div className={styles.body}>
        <div className={styles.form}>{children}</div>
        <div className={styles.side}>{side}</div>
      </div>
    </section>
  );
}
