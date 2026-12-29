import { buildPlan, runPipeline, type PipelineNode, type RunState } from '@spark-lab/pipeline';
import { ANSI_BY_DEFAULT, type SparkVersion } from '@spark-lab/spark-dialect';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Engine } from '../runtime/engine';
import { EXAMPLES, type ExampleId } from '../lib/example';
import { downloadFile, outputCsv, projectFileName } from '../lib/download';
import { mergeIssues } from '../lib/issues';
import { checkSources, readerOf, readSourceFile, sameContent, sourceStatement, type SourceFile, type SourceFiles } from '../lib/source-files';
import type { Workspace } from '../lib/workspace-store';
import { useSyntaxCheck } from './useSyntaxCheck';
import { useWorkspace } from './useWorkspace';

type Activity = 'idle' | 'loading' | 'running';

/** Gli esempi riletti dal browser sono copie: si confronta il contenuto. */
const sameFiles = (a: SourceFiles, b: SourceFiles) => {
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every((name) => b[name] !== undefined && sameContent(a[name]!, b[name]));
};

/** Stato della pagina: script, sorgenti ed esecuzione. Ogni modifica azzera i risultati, che non sarebbero più veri. */
export function usePipeline() {
  const { workspace, setWorkspace, saveState, clear } = useWorkspace();
  const [run, setRun] = useState<RunState>({});
  const [activity, setActivity] = useState<Activity>('idle');
  const [engineError, setEngineError] = useState<string | null>(null);
  const [loadProblems, setLoadProblems] = useState<string[]>([]);
  const engineRef = useRef<Promise<Engine> | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const lastRunRef = useRef<Promise<void>>(Promise.resolve());

  const { sql, version, ansi, files } = workspace;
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
    (update: (current: Workspace) => Workspace) => {
      reset();
      setWorkspace(update);
    },
    [reset, setWorkspace],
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
        await runPipeline(plan, (node) => engine.execute(node, { ansi, version, files }), initial, {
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
    [ansi, files, getEngine, plan, version],
  );

  /** Aggiunge i file e, per quelli che lo script non legge ancora, l'istruzione di lettura. */
  const loadFiles = useCallback(
    async (added: File[]) => {
      const results = await Promise.allSettled(added.map(async (file) => readSourceFile(file.name, new Uint8Array(await file.arrayBuffer()))));
      const loaded = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
      setLoadProblems(
        results.flatMap((result, i) =>
          result.status === 'rejected' ? [`${added[i]!.name}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}.`] : [],
        ),
      );
      if (loaded.length === 0) return;
      change((current) => {
        const files = { ...current.files, ...Object.fromEntries(loaded.map((file) => [file.name, file])) };
        const plan = buildPlan(current.sql, current.version);
        const statements = loaded.flatMap((file) => (readerOf(plan, file.name) ? [] : [sourceStatement(file, files)])).filter((text) => text !== null);
        return { ...current, files, sql: [...statements, current.sql].join('\n') };
      });
    },
    [change],
  );

  /** Script, sorgenti e impostazioni in un solo file. */
  const downloadProject = useCallback(async () => {
    try {
      const { writeProject } = await import('../lib/project-file');
      downloadFile(projectFileName(new Date()), await writeProject(workspace));
    } catch (error) {
      setEngineError(`Download non riuscito: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, [workspace]);

  /** Legge un progetto senza ancora aprirlo; null se non ci riesce. */
  const readProjectFile = useCallback(async (file: File): Promise<Workspace | null> => {
    setLoadProblems([]);
    try {
      const { readProject } = await import('../lib/project-file');
      return await readProject(new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
      setLoadProblems([`${file.name}: ${error instanceof Error ? error.message : String(error)}.`]);
      return null;
    }
  }, []);

  /** Scarica tutte le righe di uno step, non solo quelle mostrate. */
  const downloadOutput = useCallback(
    async (node: PipelineNode) => {
      try {
        const { columns, rows } = await (await getEngine()).readAll(node);
        downloadFile(`${node.name}.csv`, outputCsv(columns, rows));
      } catch (error) {
        setEngineError(`Download non riuscito: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    [getEngine],
  );

  return {
    ...workspace,
    saveState,
    plan,
    issues,
    /** Vero finché l'ultima modifica non è stata controllata. */
    checking: syntax.checking,
    run,
    activity,
    engineError,
    /** File scelti che non si è riusciti ad aprire. */
    loadProblems,
    dismissLoadProblems: useCallback(() => setLoadProblems([]), []),
    setSql: useCallback((next: string) => change((c) => ({ ...c, sql: next })), [change]),
    setVersion: useCallback((next: SparkVersion) => change((c) => ({ ...c, version: next, ansi: ANSI_BY_DEFAULT[next] })), [change]),
    setAnsi: useCallback((next: boolean) => change((c) => ({ ...c, ansi: next })), [change]),
    updateFile: useCallback((file: SourceFile) => change((c) => ({ ...c, files: { ...c.files, [file.name]: file } })), [change]),
    /** Aggiunge file già pronti e, se c'è, l'istruzione che li legge. */
    addSources: useCallback(
      (added: SourceFile[], statement: string | null) =>
        change((c) => ({
          ...c,
          files: { ...c.files, ...Object.fromEntries(added.map((file) => [file.name, file])) },
          sql: statement === null ? c.sql : `${statement}\n${c.sql}`,
        })),
      [change],
    ),
    removeFile: useCallback(
      (name: string) => change((c) => ({ ...c, files: Object.fromEntries(Object.entries(c.files).filter(([key]) => key !== name)) })),
      [change],
    ),
    /** Falso se sullo schermo c'è un esempio intatto: sostituirlo non fa perdere niente. */
    hasOwnWork: !Object.values(EXAMPLES).some((example) => example.sql === sql && sameFiles(example.files, files)),
    clearAll: useCallback(() => {
      reset();
      clear();
    }, [clear, reset]),
    downloadOutput,
    downloadProject,
    readProjectFile,
    openProject: useCallback((project: Workspace) => change(() => project), [change]),
    /** Carica un esempio lasciando versione e modalità scelte. */
    loadExample: useCallback((id: ExampleId) => change((c) => ({ ...c, sql: EXAMPLES[id].sql, files: EXAMPLES[id].files })), [change]),
    loadFiles,
    runAll: useCallback(() => execute({}), [execute]),
    runNext: useCallback(() => execute(run, 1), [execute, run]),
    reset,
  };
}
