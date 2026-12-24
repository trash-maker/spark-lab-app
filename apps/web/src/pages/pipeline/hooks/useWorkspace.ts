import { ANSI_BY_DEFAULT } from '@spark-lab/spark-dialect';
import { use, useCallback, useEffect, useRef, useState } from 'react';
import { EXAMPLES } from '../lib/example';
import { createWorkspaceStore, type Workspace } from '../lib/workspace-store';

export type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

const INITIAL: Workspace = { sql: EXAMPLES.csv.sql, files: EXAMPLES.csv.files, version: '3.5.3', ansi: ANSI_BY_DEFAULT['3.5.3'] };

/** Attesa dopo l'ultima modifica prima di salvare: breve, perché chiudendo la scheda il browser può interrompere la scrittura. */
const DELAY_MS = 150;
/** Oltre questo tempo si parte senza i dati salvati, invece di lasciare la pagina vuota. */
const READ_TIMEOUT_MS = 5000;

const store = createWorkspaceStore();

/** Letto una volta sola, alla prima apertura; chi esce dall'editor lascia qui il suo lavoro per quando ci torna. */
let restored: Promise<{ workspace: Workspace; failed: boolean }> = Promise.race([
  store.read(),
  new Promise<never>((_, reject) => setTimeout(() => reject(new Error('tempo scaduto')), READ_TIMEOUT_MS)),
]).then(
  (workspace) => ({ workspace: workspace ?? INITIAL, failed: false }),
  () => ({ workspace: INITIAL, failed: true }),
);

/** Script, sorgenti e impostazioni, salvati nel browser a ogni modifica. Sospende finché non li ha letti. */
export function useWorkspace() {
  // Nello stato, così resta la stessa promessa per tutta la vita della pagina.
  const [initial] = useState(restored);
  const { workspace: first, failed } = use(initial);
  const [workspace, setWorkspace] = useState(first);
  const [saveState, setSaveState] = useState<SaveState>(failed ? 'failed' : 'idle');
  const currentRef = useRef(first);
  const savedRef = useRef(first);

  const save = useCallback(() => {
    const next = currentRef.current;
    // Se la lettura non è riuscita potrebbe esserci un lavoro salvato: non lo si sovrascrive.
    if (failed || next === savedRef.current) return;
    savedRef.current = next;
    setSaveState('saving');
    store.save(next).then(
      () => savedRef.current === next && setSaveState('saved'),
      () => {
        if (savedRef.current !== next) return;
        // Così la prossima modifica, o l'uscita dalla pagina, riprova.
        savedRef.current = first;
        setSaveState('failed');
      },
    );
  }, [failed, first]);

  useEffect(() => {
    currentRef.current = workspace;
    if (workspace === savedRef.current) return;
    const timer = setTimeout(save, DELAY_MS);
    return () => clearTimeout(timer);
  }, [save, workspace]);

  useEffect(() => {
    // Lasciando la scheda non si aspetta: si salva subito ciò che manca.
    document.addEventListener('visibilitychange', save);
    window.addEventListener('pagehide', save);
    return () => {
      document.removeEventListener('visibilitychange', save);
      window.removeEventListener('pagehide', save);
    };
  }, [save]);

  useEffect(
    () => () => {
      save();
      restored = Promise.resolve({ workspace: currentRef.current, failed });
    },
    [failed, save],
  );

  /** Elimina i dati salvati e riparte dall'esempio. */
  const clear = useCallback(() => {
    currentRef.current = INITIAL;
    savedRef.current = INITIAL;
    setWorkspace(INITIAL);
    store.clear().then(
      () => setSaveState('idle'),
      () => setSaveState('failed'),
    );
  }, []);

  return { workspace, setWorkspace, saveState, clear };
}
