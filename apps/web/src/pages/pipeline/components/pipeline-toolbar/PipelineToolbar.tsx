import { useRef, type ChangeEvent } from 'react';
import { ThemeToggle, type ThemeOption } from '@/components/theme-toggle';
import styles from './PipelineToolbar.module.css';

export interface PipelineToolbarProps {
  status: { text: string; tone: 'neutral' | 'success' | 'error' };
  busy: boolean;
  canRun: boolean;
  canStep: boolean;
  onRun: () => void;
  onStep: () => void;
  onReset: () => void;
  examples: { id: string; label: string }[];
  onLoadExample: (id: string) => void;
  onOpenProject: (file: File) => void;
  onDownloadProject: () => void;
  theme: ThemeOption;
  onThemeChange: (theme: ThemeOption) => void;
}

export function PipelineToolbar(props: PipelineToolbarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) props.onOpenProject(file);
    // Così si può riaprire lo stesso file.
    event.target.value = '';
  };

  return (
    <header className={styles.toolbar}>
      <h1 className={styles.brand}>
        <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="8" fill="var(--color-brand)" />
          <path d="M18 5 8 18h6l-2 9 11-14h-7z" fill="var(--color-on-brand)" />
        </svg>
        Spark Lab
      </h1>
      <div className={styles.actions} role="group" aria-label="Progetto">
        <button type="button" className={styles.button} onClick={() => inputRef.current?.click()} title="Riapre un progetto scaricato da Spark Lab">
          Apri progetto
        </button>
        <button type="button" className={styles.button} onClick={props.onDownloadProject} title="Scarica script, sorgenti e impostazioni in un solo file">
          Scarica progetto
        </button>
        <input ref={inputRef} type="file" accept=".zip" className="srOnly" tabIndex={-1} aria-hidden="true" onChange={handleFile} />
      </div>
      <div className={styles.actions} role="group" aria-label="Pipeline di esempio">
        {props.examples.map(({ id, label }) => (
          <button key={id} type="button" className={styles.button} onClick={() => props.onLoadExample(id)} title="Sostituisce script e sorgenti con quelli dell'esempio">
            {label}
          </button>
        ))}
      </div>

      <div className={styles.group}>
        <span role="status" className={`${styles.status} ${styles[props.status.tone]}`}>
          {props.status.text}
        </span>
        <button type="button" className={`${styles.button} ${styles.primary}`} onClick={props.onRun} disabled={props.busy || !props.canRun}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M7 4l13 8-13 8z" />
          </svg>
          Esegui
        </button>
        <button type="button" className={styles.button} onClick={props.onStep} disabled={props.busy || !props.canStep}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M5 5l9 7-9 7zM18 5v14" />
          </svg>
          Step
        </button>
        <button type="button" className={styles.button} onClick={props.onReset}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M4 12a8 8 0 1 0 2.5-5.8M4 4v5h5" />
          </svg>
          Reset
        </button>
        <ThemeToggle value={props.theme} onChange={props.onThemeChange} />
      </div>
    </header>
  );
}
