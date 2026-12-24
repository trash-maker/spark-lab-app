import { buildPlan, runPipeline, type RunState } from '@spark-lab/pipeline';
import { ANSI_BY_DEFAULT, type SparkVersion } from '@spark-lab/spark-dialect';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Engine } from '../runtime/engine';
import { EXAMPLES, type ExampleId } from '../lib/example';
import { mergeIssues } from '../lib/issues';
import { checkSources, readerOf, readSourceFile, sourceStatement, type SourceFile, type SourceFiles } from '../lib/source-files';
import { useSyntaxCheck } from './useSyntaxCheck';

type Activity = 'idle' | 'loading' | 'running';

interface Settings {
  sql: string;
  version: SparkVersion;
  ansi: boolean;
  files: SourceFiles;
}

const INITIAL: Settings = { sql: EXAMPLES.csv.sql, files: EXAMPLES.csv.files, version: '3.5.3', ansi: ANSI_BY_DEFAULT['3.5.3'] };

/** Stato della pagina: script, sorgenti ed esecuzione. Ogni modifica azzera i risultati, che non sarebbero più veri. */
export function usePipeline() {
  const [settings, setSettings] = useState<Settings>(INITIAL);
  const [run, setRun] = useState<RunState>({});
  const [activity, setActivity] = useState<Activity>('idle');
  const [engineError, setEngineError] = useState<string | null>(null);
  const engineRef = useRef<Promise<Engine> | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const lastRunRef = useRef<Promise<void>>(Promise.resolve());

  const { sql, version, ansi, files } = settings;
  const plan = useMemo(() => buildPlan(sql, version), [sql, version]);
  const syntax = useSyntaxCheck(sql, version);
  // I problemi si riferiscono all'ultimo testo controllato: mentre si scrive non lampeggiano.
  const checkedPlan = useMemo(
    () => (syntax.sql === sql && syntax.version === version ? plan : buildPlan(syntax.sql, syntax.version)),
    [plan, sql, syntax, version],
  );
  const issues = useMemo(
    () => mergeIssues([...checkedPlan.issues, ...checkSources(checkedPlan, files)], syntax),
    [checkedPlan, files, syntax],
  );

  const reset = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setRun({});
    setActivity('idle');
    setEngineError(null);
  }, []);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const change = useCallback(
    (update: (current: Settings) => Settings) => {
      reset();
      setSettings(update);
    },
    [reset],
  );

  /** Il motore (circa 15 MB) si scarica alla prima esecuzione; se fallisce si può riprovare. */
  const getEngine = useCallback(() => {
    engineRef.current ??= import('../runtime/engine')
      .then((module) => module.createEngine())
      .catch((error: unknown) => {
        engineRef.current = null;
        throw error;
      });
    return engineRef.current;
  }, []);

  const execute = useCallback(
    (initial: RunState, limit?: number) => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      const { signal } = controller;
      const isCurrent = () => controllerRef.current === controller;

      setEngineError(null);
      setRun(initial);
      setActivity('loading');
      const previous = lastRunRef.current;
      const start = async () => {
        // Un'esecuzione annullata finisce comunque il nodo in corso: senza attesa potrebbe
        // sovrascrivere le tabelle di questa.
        await previous;
        if (!isCurrent()) return;
        const engine = await getEngine();
        if (!isCurrent()) return;
        setActivity('running');
        if (Object.keys(initial).length === 0) await engine.clear();
        await runPipeline(plan, (node) => engine.execute(node, { ansi, files }), initial, {
          limit,
          signal,
          onChange: (state) => isCurrent() && setRun(state),
        });
      };
      lastRunRef.current = start()
        .catch((error: unknown) => {
          if (isCurrent()) setEngineError(`Motore non disponibile: ${error instanceof Error ? error.message : String(error)}`);
        })
        .finally(() => {
          if (isCurrent()) setActivity('idle');
        });
    },
    [ansi, files, getEngine, plan],
  );

  /** Aggiunge i file e, per quelli che lo script non legge ancora, l'istruzione di lettura. */
  const loadFiles = useCallback(
    async (added: File[]) => {
      const loaded = await Promise.all(added.map(async (file) => readSourceFile(file.name, new Uint8Array(await file.arrayBuffer()))));
      change((current) => {
        const files = { ...current.files, ...Object.fromEntries(loaded.map((file) => [file.name, file])) };
        const plan = buildPlan(current.sql, current.version);
        const statements = loaded.flatMap((file) => (readerOf(plan, file.name) ? [] : [sourceStatement(file, files)])).filter((text) => text !== null);
        return { ...current, files, sql: [...statements, current.sql].join('\n') };
      });
    },
    [change],
  );

  return {
    ...settings,
    plan,
    issues,
    /** Vero finché l'ultima modifica non è stata controllata. */
    checking: syntax.checking,
    run,
    activity,
    engineError,
    setSql: useCallback((next: string) => change((c) => ({ ...c, sql: next })), [change]),
    setVersion: useCallback((next: SparkVersion) => change((c) => ({ ...c, version: next, ansi: ANSI_BY_DEFAULT[next] })), [change]),
    setAnsi: useCallback((next: boolean) => change((c) => ({ ...c, ansi: next })), [change]),
    updateFile: useCallback((file: SourceFile) => change((c) => ({ ...c, files: { ...c.files, [file.name]: file } })), [change]),
    /** Carica un esempio lasciando versione e modalità scelte. */
    loadExample: useCallback((id: ExampleId) => change((c) => ({ ...c, sql: EXAMPLES[id].sql, files: EXAMPLES[id].files })), [change]),
    loadFiles,
    runAll: useCallback(() => execute({}), [execute]),
    runNext: useCallback(() => execute(run, 1), [execute, run]),
    reset,
  };
}
