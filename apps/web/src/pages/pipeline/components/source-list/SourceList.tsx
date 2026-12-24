import { useRef, type ChangeEvent } from 'react';
import styles from './SourceList.module.css';

export interface SourceListProps {
  sources: { name: string; detail: string }[];
  selected: string | null;
  onSelect: (name: string) => void;
  onAddFile: (file: File) => void;
}

export function SourceList({ sources, selected, onSelect, onAddFile }: SourceListProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) onAddFile(file);
    // Così si può ricaricare lo stesso file dopo averlo modificato.
    event.target.value = '';
  };

  return (
    <aside className={styles.panel}>
      <h2 className={styles.title}>Sorgenti</h2>
      <ul className={styles.list}>
        {sources.map((source) => (
          <li key={source.name}>
            <button
              type="button"
              aria-pressed={source.name === selected}
              className={`${styles.item} ${source.name === selected ? styles.selected : ''}`}
              onClick={() => onSelect(source.name)}
            >
              <span className={styles.glyph} aria-hidden="true">
                CSV
              </span>
              <span className={styles.text}>
                <span className={styles.name}>{source.name}</span>
                <span className={styles.detail}>{source.detail}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className={styles.add} onClick={() => inputRef.current?.click()}>
        Carica un CSV
      </button>
      <input ref={inputRef} type="file" accept=".csv,.txt,.tsv,text/csv" className="srOnly" tabIndex={-1} aria-hidden="true" onChange={handleFile} />
      <p className={styles.note}>I file restano nel browser: nessun dato viene inviato a un server.</p>
    </aside>
  );
}
