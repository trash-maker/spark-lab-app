import { summarize } from '@spark-lab/pipeline';
import { SPARK_VERSIONS, type SparkVersion } from '@spark-lab/spark-dialect';
import { useMemo, useState } from 'react';
import { useTheme } from '@/theme';
import { PipelineGraph } from './components/pipeline-graph';
import { PipelineToolbar, type PipelineToolbarProps } from './components/pipeline-toolbar';
import { ResultPanel } from './components/result-panel';
import { SourceGrid } from './components/source-grid';
import { SourceList } from './components/source-list';
import { SqlEditor } from './components/sql-editor';
import { TabBar } from './components/tab-bar';
import { usePipeline } from './hooks/usePipeline';
import { formatDuration, formatRows } from './lib/format';
import { layoutGraph } from './lib/layout';
import styles from './PipelinePage.module.css';

const PIPELINE_TAB = 'pipeline.sql';

export function PipelinePage() {
  const { theme, setTheme } = useTheme();
  const pipeline = usePipeline();
  const { plan, run, issues, activity, files } = pipeline;
  const [openFile, setOpenFile] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const layout = useMemo(() => layoutGraph(plan.nodes), [plan]);
  const file = openFile !== null ? files[openFile] : undefined;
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

  const handleRun = () => {
    setOpenFile(null);
    setSelected(null);
    pipeline.runAll();
  };
  const handleStep = () => {
    setOpenFile(null);
    setSelected(null);
    pipeline.runNext();
  };
  const handleExample = () => {
    setOpenFile(null);
    setSelected(null);
    pipeline.loadExample();
  };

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
        onLoadExample={handleExample}
        theme={theme}
        onThemeChange={setTheme}
      />
      <div className={styles.workspace}>
        <SourceList
          sources={Object.values(files).map((f) => ({ name: f.name, detail: formatRows(f.rows.length) }))}
          selected={openFile}
          onSelect={setOpenFile}
          onAddFile={(added) => void pipeline.loadFile(added)}
        />
        <main className={styles.main}>
          <TabBar
            label="Viste"
            tabs={[{ id: PIPELINE_TAB, label: PIPELINE_TAB }, ...(file ? [{ id: `file:${file.name}`, label: file.name }] : [])]}
            active={file ? `file:${file.name}` : PIPELINE_TAB}
            onSelect={(id) => id === PIPELINE_TAB && setOpenFile(null)}
          >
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

          {(issues.length > 0 || pipeline.engineError) && (
            <ul className={styles.issues} role="alert">
              {pipeline.engineError && <li>{pipeline.engineError}</li>}
              {issues.map((issue, i) => (
                <li key={i}>
                  Riga {issue.line}: {issue.message}
                </li>
              ))}
            </ul>
          )}

          {file ? (
            <SourceGrid name={file.name} rows={file.rows} onChange={(rows) => pipeline.setRows(file.name, rows)} />
          ) : (
            <div className={styles.pipeline}>
              <div className={styles.split}>
                <SqlEditor value={pipeline.sql} issues={issues} onChange={pipeline.setSql} />
                <PipelineGraph layout={layout} run={run} selected={node?.id ?? null} onSelect={setSelected} />
              </div>
              <ResultPanel node={node} state={node ? run[node.id] : undefined} />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
