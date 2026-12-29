import { useId, useRef, useState, type ChangeEvent } from 'react';
import styles from './SourceList.module.css';

export type SourceKind = 'csv' | 'copybook' | 'ebcdic' | 'text' | 'parquet';

const GLYPHS: Record<SourceKind, string> = { csv: 'CSV', copybook: 'CPY', ebcdic: 'EBC', text: 'TXT', parquet: 'PQT' };

export type NewKind = Exclude<SourceKind, 'copybook'>;

const NEW_KINDS: { kind: NewKind; label: string; detail: string }[] = [
  { kind: 'csv', label: 'CSV', detail: 'Colonne di testo, con o senza intestazione' },
  { kind: 'parquet', label: 'Parquet', detail: 'Colonne con il loro tipo' },
  { kind: 'ebcdic', label: 'EBCDIC', detail: 'File host a record, con il suo copybook' },
  { kind: 'text', label: 'Testo', detail: 'Un file vuoto da scrivere' },
];

export interface SourceListProps {
  sources: { name: string; detail: string; kind: SourceKind }[];
  selected: string | null;
  onSelect: (name: string) => void;
  onAddFiles: (files: File[]) => void;
  /** Apre la creazione di un file nel formato scelto. */
  onNew: (kind: NewKind) => void;
  onRemove: (name: string) => void;
  saveNote: string;
  onClear: () => void;
}

export function SourceList({ sources, selected, onSelect, onAddFiles, onNew, onRemove, saveNote, onClear }: SourceListProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [menuPosition, setMenuPosition] = useState({ left: 0, top: 0 });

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
          <li key={source.name} className={styles.row}>
            <button
              type="button"
              aria-pressed={source.name === selected}
              className={`${styles.item} ${source.name === selected ? styles.selected : ''}`}
              onClick={() => onSelect(source.name)}
            >
              <Glyph kind={source.kind} />
              <span className={styles.text}>
                <span className={styles.name}>{source.name}</span>
                <span className={styles.detail}>{source.detail}</span>
              </span>
            </button>
            <button type="button" className={styles.remove} aria-label={`Rimuovi ${source.name}`} title="Rimuovi" onClick={() => onRemove(source.name)}>
              <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 5l14 14M19 5L5 19" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
      <div className={styles.addRow}>
        <button
          type="button"
          className={styles.add}
          popoverTarget={menuId}
          onClick={(event) => {
            const { left, bottom } = event.currentTarget.getBoundingClientRect();
            setMenuPosition({ left, top: bottom + 6 });
          }}
        >
          Nuova
        </button>
        <button type="button" className={styles.add} onClick={() => inputRef.current?.click()}>
          Carica file
        </button>
      </div>
      <div ref={menuRef} id={menuId} popover="auto" className={styles.menu} style={menuPosition} role="group" aria-label="Nuova sorgente">
        {NEW_KINDS.map(({ kind, label, detail }) => (
          <button
            key={kind}
            type="button"
            className={styles.choice}
            onClick={() => {
              menuRef.current?.hidePopover();
              onNew(kind);
            }}
          >
            <Glyph kind={kind} />
            <span className={styles.text}>
              <span className={styles.name}>{label}</span>
              <span className={styles.detail}>{detail}</span>
            </span>
          </button>
        ))}
      </div>
      <input ref={inputRef} type="file" multiple className="srOnly" tabIndex={-1} aria-hidden="true" onChange={handleFile} />
      <p className={styles.hint}>CSV, Parquet, testo, oppure un file EBCDIC con il suo copybook (.cpy).</p>
      <div className={styles.note}>
        <p>Script e file sono salvati in questo browser: nessun dato viene inviato a un server.</p>
        <p className={styles.saveNote} aria-live="polite">
          {saveNote}
        </p>
        <button type="button" className={styles.clear} onClick={onClear}>
          Cancella tutto
        </button>
      </div>
    </aside>
  );
}

function Glyph({ kind }: { kind: SourceKind }) {
  return (
    <span className={`${styles.glyph} ${styles[kind === 'text' ? 'textFile' : kind]}`} aria-hidden="true">
      {GLYPHS[kind]}
    </span>
  );
}
