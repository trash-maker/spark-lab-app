import styles from './TextEditor.module.css';

export interface TextEditorProps {
  name: string;
  text: string;
  onChange: (text: string) => void;
}

/** Oltre questa soglia un campo di testo rallenta il browser: si mostra solo l'inizio. */
const MAX_EDITABLE_LENGTH = 1_000_000;

export function TextEditor({ name, text, onChange }: TextEditorProps) {
  const isLong = text.length > MAX_EDITABLE_LENGTH;
  return (
    <section className={styles.section} aria-label={`Contenuto di ${name}`}>
      <div className={styles.head}>
        <h2 className={styles.title}>{name}</h2>
        {isLong && <span>File molto lungo: si vede solo l’inizio e non si può modificare. La pipeline lo legge tutto.</span>}
      </div>
      <textarea
        className={styles.text}
        aria-label={`Testo di ${name}`}
        value={isLong ? text.slice(0, MAX_EDITABLE_LENGTH) : text}
        readOnly={isLong}
        wrap="off"
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
      />
    </section>
  );
}
