import { useRef, type ChangeEvent } from 'react';
import styles from './SourceList.module.css';

export type SourceKind = 'csv' | 'copybook' | 'ebcdic';

const GLYPHS: Record<SourceKind, string> = { csv: 'CSV', copybook: 'CPY', ebcdic: 'EBC' };

export interface SourceListProps {
  sources: { name: string; detail: string; kind: SourceKind }[];
  selected: string | null;
  onSelect: (name: string) => void;
  onAddFiles: (files: File[]) => void;
}

export function SourceList({ sources, selected, onSelect, onAddFiles }: SourceListProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    if (files.length > 0) onAddFiles(files);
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
              <span className={`${styles.glyph} ${styles[source.kind]}`} aria-hidden="true">
                {GLYPHS[source.kind]}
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
        Carica file
      </button>
      <input ref={inputRef} type="file" multiple className="srOnly" tabIndex={-1} aria-hidden="true" onChange={handleFile} />
      <p className={styles.hint}>CSV, oppure un file EBCDIC con il suo copybook (.cpy).</p>
      <p className={styles.note}>I file restano nel browser: nessun dato viene inviato a un server.</p>
    </aside>
  );
}
