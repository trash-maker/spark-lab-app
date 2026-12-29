import { summarize } from '@spark-lab/pipeline';
import { SPARK_VERSIONS, type SparkVersion } from '@spark-lab/spark-dialect';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EXAMPLE_PARAM } from '@/routes';
import { useTheme } from '@/theme';
import { CopybookEditor } from './components/copybook-editor';
import { NewSource } from './components/new-source';
import { PipelineGraph } from './components/pipeline-graph';
import { PipelineToolbar, type PipelineToolbarProps } from './components/pipeline-toolbar';
import { RecordEditor } from './components/record-editor';
import { ResultPanel } from './components/result-panel';
import { SourceGrid } from './components/source-grid';
import { SourceList } from './components/source-list';
import { Segmented } from './components/segmented';
import { SqlEditor } from './components/sql-editor';
import { StructureEditor } from './components/structure-editor';
import { TabBar } from './components/tab-bar';
import { TableEditor } from './components/table-editor';
import { TextEditor } from './components/text-editor';
import { useNewSource } from './hooks/useNewSource';
import { usePipeline } from './hooks/usePipeline';
import type { SaveState } from './hooks/useWorkspace';
import { useRecordEditor } from './hooks/useRecordEditor';
import { useStructureEditor } from './hooks/useStructureEditor';
import { describeLayout } from './lib/copybook-view';
import { EXAMPLES, type ExampleId } from './lib/example';
import { formatBytes, formatDuration, formatRows } from './lib/format';
import { downloadFile, sourceContent } from './lib/download';
import { layoutGraph } from './lib/layout';
import { keepLineEndings, type SourceFile } from './lib/source-files';
import { addRow, describeColumns, describeRows, editCell, removeRow } from './lib/table-view';
import styles from './PipelinePage.module.css';

const PIPELINE_TAB = 'pipeline.sql';
const NEW_TAB = 'nuova';

const SAVE_NOTES: Record<SaveState, string> = { idle: '', saving: 'Salvo…', saved: 'Modifiche salvate.', failed: 'Modifiche non salvate.' };

/** Oltre questa soglia una tabella di campi modificabili rallenta il browser. */
const MAX_EDITABLE_ROWS = 300;

const EXAMPLE_LIST = Object.entries(EXAMPLES).map(([id, { label }]) => ({ id, label }));

function describeFile(file: SourceFile): string {
  if (file.kind === 'csv' || file.kind === 'parquet') return formatRows(file.rows.length);
  if (file.kind === 'text') return `${file.text.length.toLocaleString('it-IT')} caratteri`;
  return file.kind === 'copybook' ? 'Copybook' : formatBytes(file.bytes.length);
}

export function PipelinePage() {
  const { theme, setTheme } = useTheme();
  const pipeline = usePipeline();
  const { plan, run, issues, activity, files } = pipeline;
  const [openFile, setOpenFile] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  const layout = useMemo(() => layoutGraph(plan.nodes), [plan]);
  const newSource = useNewSource(files, plan, (created, statement) => {
    pipeline.addSources(created, statement);
    setIsCreating(false);
    setOpenFile(created[0]!.name);
  });
  // La creazione resta aperta in una sua scheda anche mentre si guarda altro.
  const creation = isCreating ? newSource.editor : null;
  const opened = openFile !== null ? files[openFile] : undefined;
  const file = creation ? undefined : opened;
  const recordEditor = useRecordEditor(file, plan, files, pipeline.updateFile, pipeline.sql, pipeline.setSql);
  const structure = useStructureEditor(file, plan, pipeline.sql, pipeline.updateFile);
  const copybookLayout = useMemo(() => (file?.kind === 'copybook' ? describeLayout(file.text) : null), [file]);
  const parquetView = useMemo(() => (file?.kind === 'parquet' ? { columns: describeColumns(file), rows: describeRows(file, MAX_EDITABLE_ROWS) } : null), [file]);
  // Senza una scelta si segue l'esecuzione: l'ultimo nodo raggiunto, o la fine della pipeline.
  const reached = plan.nodes.filter((node) => run[node.id] && run[node.id]?.status !== 'skipped').pop();
  const node = plan.nodes.find((n) => n.id === selected) ?? reached ?? plan.nodes[plan.nodes.length - 1] ?? null;

  const summary = summarize(plan, run);
  const busy = activity !== 'idle';
  const canRun = plan.nodes.length > 0 && issues.length === 0 && !pipeline.checking;

  const status = ((): PipelineToolbarProps['status'] => {
    const finished = plan.nodes.filter((n) => run[n.id] && run[n.id]?.status !== 'running').length;
    if (activity === 'loading') return { text: 'Preparo il motore…', tone: 'neutral' };
    if (activity === 'running') return { text: `${finished} di ${plan.nodes.length}`, tone: 'neutral' };
    if (pipeline.engineError) return { text: 'Motore non disponibile', tone: 'error' };
    if (issues.length > 0) return { text: issues.length === 1 ? '1 problema' : `${issues.length} problemi`, tone: 'error' };
    if (summary === 'failed') return { text: 'Fallita', tone: 'error' };
    if (summary === 'done') {
      const total = Object.values(run).reduce((sum, s) => sum + (s.status === 'done' ? s.durationMs : 0), 0);
      return { text: `Completata in ${formatDuration(total)}`, tone: 'success' };
    }
    return { text: summary === 'partial' ? `${finished} di ${plan.nodes.length}` : 'Da eseguire', tone: 'neutral' };
  })();

  /** Mostra un file, o lo script se è null. */
  const showFile = (name: string | null) => {
    setIsCreating(false);
    setOpenFile(name);
  };
  const handleView = (view: 'data' | 'structure') => {
    if (view === 'structure') {
      if (!structure?.editor) structure?.open();
    } else if (!structure?.editor?.change.hasChanges || window.confirm('Lasciare le modifiche alla struttura senza applicarle?')) structure?.close();
  };
  const viewToggle = structure && (
    <Segmented
      label="Vista del file"
      options={[
        { value: 'data', label: 'Dati' },
        { value: 'structure', label: 'Struttura' },
      ]}
      value={structure.editor ? 'structure' : 'data'}
      onChange={handleView}
    />
  );
  const handleRun = () => {
    showFile(null);
    setSelected(null);
    pipeline.runAll();
  };
  const handleStep = () => {
    showFile(null);
    setSelected(null);
    pipeline.runNext();
  };
  const handleExample = (id: string) => {
    if (pipeline.hasOwnWork && !window.confirm('L’esempio sostituisce lo script e le sorgenti attuali. Continuare?')) return;
    showFile(null);
    setSelected(null);
    pipeline.loadExample(id as ExampleId);
  };


  // Dalla home si arriva con un esempio già scelto. Il parametro si toglie: ricaricando la pagina non deve tornare.
  const [params, setParams] = useSearchParams();
  const requested = params.get(EXAMPLE_PARAM);
  const handledRef = useRef<string | null>(null);
  useEffect(() => {
    if (requested === handledRef.current) return;
    handledRef.current = requested;
    if (requested === null) return;
    setParams({}, { replace: true });
    if (Object.hasOwn(EXAMPLES, requested)) handleExample(requested);
  });

  const handleOpenProject = async (chosen: File) => {
    const project = await pipeline.readProjectFile(chosen);
    if (!project) return;
    if (pipeline.hasOwnWork && !window.confirm(`Aprire ${chosen.name}? Sostituisce lo script e le sorgenti attuali.`)) return;
    showFile(null);
    setSelected(null);
    pipeline.openProject(project);
  };
  const handleAddFiles = (added: File[]) => {
    const [first] = added;
    if (added.length === 1 && first && /\.zip$/i.test(first.name)) void handleOpenProject(first);
    else void pipeline.loadFiles(added);
  };
  const handleRemove = (name: string) => {
    if (!window.confirm(`Rimuovere ${name}? Le modifiche che non hai scaricato vanno perse.`)) return;
    if (openFile === name) setOpenFile(null);
    pipeline.removeFile(name);
  };
  const handleClear = () => {
    if (!window.confirm('Cancellare script e file salvati in questo browser? Si riparte dall’esempio.')) return;
    showFile(null);
    setSelected(null);
    pipeline.clearAll();
  };
  const handleDownload = async () => (file ? downloadFile(file.name, await sourceContent(file)) : downloadFile(PIPELINE_TAB, pipeline.sql));

  return (
    <div className={styles.page}>
      <PipelineToolbar
        status={status}
        busy={busy}
        canRun={canRun}
        canStep={canRun && plan.nodes.some((n) => !run[n.id])}
        onRun={handleRun}
        onStep={handleStep}
        onReset={pipeline.reset}
        examples={EXAMPLE_LIST}
        onLoadExample={handleExample}
        onOpenProject={(chosen) => void handleOpenProject(chosen)}
        onDownloadProject={() => void pipeline.downloadProject()}
        theme={theme}
        onThemeChange={setTheme}
      />
      <div className={styles.workspace}>
        <SourceList
          sources={Object.values(files).map((f) => ({ name: f.name, detail: describeFile(f), kind: f.kind }))}
          selected={creation ? null : openFile}
          onSelect={showFile}
          onNew={(kind) => {
            newSource.open(kind);
            setIsCreating(true);
          }}
          onAddFiles={handleAddFiles}
          onRemove={handleRemove}
          saveNote={SAVE_NOTES[pipeline.saveState]}
          onClear={handleClear}
        />
        <main className={styles.main}>
          <TabBar
            label="Viste"
            tabs={[
              { id: PIPELINE_TAB, label: PIPELINE_TAB },
              ...(opened ? [{ id: `file:${opened.name}`, label: opened.name }] : []),
              ...(newSource.editor ? [{ id: NEW_TAB, label: 'Nuova sorgente' }] : []),
            ]}
            active={creation ? NEW_TAB : file ? `file:${file.name}` : PIPELINE_TAB}
            onSelect={(id) => {
              setIsCreating(id === NEW_TAB);
              if (id === PIPELINE_TAB) setOpenFile(null);
            }}
          >
            {!creation && (
              <button type="button" className={styles.download} onClick={() => void handleDownload()}>
                Scarica {file?.name ?? PIPELINE_TAB}
              </button>
            )}
            <label className={styles.ansi}>
              <input type="checkbox" checked={pipeline.ansi} onChange={(event) => pipeline.setAnsi(event.target.checked)} />
              Modalità ANSI
            </label>
            <select
              className={`input ${styles.version}`}
              aria-label="Versione di Spark SQL"
              value={pipeline.version}
              onChange={(event) => pipeline.setVersion(event.target.value as SparkVersion)}
            >
              {SPARK_VERSIONS.map((version) => (
                <option key={version} value={version}>
                  Spark {version}
                </option>
              ))}
            </select>
          </TabBar>

          {(issues.length > 0 || pipeline.engineError || pipeline.saveState === 'failed' || pipeline.loadProblems.length > 0) && (
            <ul className={styles.issues} role="alert">
              {pipeline.saveState === 'failed' && <li>Il browser non permette di salvare: scarica il progetto prima di chiudere la pagina.</li>}
              {pipeline.loadProblems.map((problem) => (
                <li key={problem}>
                  Non riesco ad aprire {problem}{' '}
                  <button type="button" className={styles.dismiss} onClick={pipeline.dismissLoadProblems}>
                    Chiudi
                  </button>
                </li>
              ))}
              {pipeline.engineError && <li>{pipeline.engineError}</li>}
              {issues.map((issue, i) => (
                <li key={i}>
                  Riga {issue.line}: {issue.message}
                </li>
              ))}
            </ul>
          )}

          {structure?.editor && <StructureEditor key={file?.name} {...structure.editor} toggle={viewToggle} />}
          {file?.kind === 'csv' && !structure?.editor && <SourceGrid name={file.name} toggle={viewToggle} rows={file.rows} onChange={(rows) => pipeline.updateFile({ ...file, rows, text: undefined })} />}
          {file?.kind === 'copybook' && copybookLayout && (
            <CopybookEditor name={file.name} text={file.text} layout={copybookLayout} onChange={(text) => pipeline.updateFile({ ...file, text: keepLineEndings(file.text, text) })} />
          )}
          {file?.kind === 'text' && <TextEditor name={file.name} text={file.text} onChange={(text) => pipeline.updateFile({ ...file, text: keepLineEndings(file.text, text) })} />}
          {file?.kind === 'parquet' && parquetView && !structure?.editor && (
            <TableEditor
              key={file.name}
              name={file.name}
              toggle={viewToggle}
              {...parquetView}
              rowCount={file.rows.length}
              onEditCell={(row, column, text) => {
                const result = editCell(file, row, column, text);
                if (!result.ok) return result.problem;
                pipeline.updateFile(result.file);
                return null;
              }}
              onAddRow={() => pipeline.updateFile(addRow(file))}
              onRemoveRow={(row) => pipeline.updateFile(removeRow(file, row))}
            />
          )}
          {recordEditor && <RecordEditor {...recordEditor} />}
          {creation && <NewSource {...creation} />}
          {!file && !creation && (
            <div className={styles.pipeline}>
              <div className={styles.split}>
                <SqlEditor value={pipeline.sql} issues={issues} onChange={pipeline.setSql} />
                <PipelineGraph layout={layout} run={run} selected={node?.id ?? null} onSelect={setSelected} />
              </div>
              <ResultPanel node={node} state={node ? run[node.id] : undefined} onDownload={() => node && void pipeline.downloadOutput(node)} />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
