import { sql } from '@codemirror/lang-sql';
import { lintGutter, setDiagnostics } from '@codemirror/lint';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { useEffect, useRef } from 'react';
import { editorTheme } from './editorTheme';
import { sparkDialect } from './sparkDialect';
import styles from './SqlEditor.module.css';

export interface SqlEditorProps {
  value: string;
  /** Problemi da sottolineare nel testo e segnare accanto al numero di riga. */
  issues: { start: number; end: number; message: string }[];
  onChange: (value: string) => void;
}

/** Editor Spark SQL (CodeMirror). Componente controllato: `value` in ingresso, `onChange` in uscita. */
export function SqlEditor({ value, issues, onChange }: SqlEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const propsRef = useRef({ value, onChange });

  useEffect(() => {
    propsRef.current = { value, onChange };
  }, [value, onChange]);

  useEffect(() => {
    if (!hostRef.current) return;
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        extensions: [
          basicSetup,
          sql({ dialect: sparkDialect, upperCaseKeywords: true }),
          lintGutter(),
          editorTheme,
          EditorView.contentAttributes.of({ 'aria-label': 'Codice Spark SQL' }),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            const next = update.state.doc.toString();
            // Il testo arrivato dalle props non è una modifica dell'utente: segnalarlo
            // azzererebbe l'esecuzione in corso ogni volta che l'editor si rimonta.
            if (next !== propsRef.current.value) propsRef.current.onChange(next);
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Anche il primo valore passa di qui: l'editor viene creato vuoto dall'effetto sopra.
  useEffect(() => {
    const view = viewRef.current;
    if (view && view.state.doc.toString() !== value) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const { length } = view.state.doc;
    // Nel frattempo il testo può essersi accorciato: il prossimo controllo riallinea le posizioni.
    const diagnostics = issues
      .filter(({ start }) => start <= length)
      .map(({ start, end, message }) => ({ from: start, to: Math.min(end, length), severity: 'error' as const, message }));
    view.dispatch(setDiagnostics(view.state, diagnostics));
  }, [issues]);

  return <div ref={hostRef} className={styles.editor} />;
}
