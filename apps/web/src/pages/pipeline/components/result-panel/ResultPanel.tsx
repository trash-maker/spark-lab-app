import type { NodeState, PipelineNode } from '@spark-lab/pipeline';
import { useState } from 'react';
import { formatRows } from '../../lib/format';
import { isNumericType } from '../../lib/spark-types';
import { TabBar } from '../tab-bar';
import styles from './ResultPanel.module.css';

export interface ResultPanelProps {
  node: PipelineNode | null;
  state: NodeState | undefined;
  /** Scarica tutte le righe dello step. */
  onDownload: () => void;
}

const TABS = [
  { id: 'output', label: 'Output' },
  { id: 'schema', label: 'Schema' },
  { id: 'sql', label: 'SQL eseguito' },
];

export function ResultPanel({ node, state, onDownload }: ResultPanelProps) {
  const [tab, setTab] = useState('output');
  const output = state?.status === 'done' ? state.output : null;

  return (
    <section className={styles.panel} aria-label="Risultati">
      <TabBar label="Risultati dello step" tabs={TABS} active={tab} onSelect={setTab}>
        {node && <strong className={styles.name}>{node.name}</strong>}
        {output && (
          <span>
            {formatRows(output.rowCount)}
            {output.rows.length < output.rowCount && `, prime ${output.rows.length}`}
          </span>
        )}
        {output && (
          <button type="button" className={styles.download} onClick={onDownload}>
            Scarica CSV
          </button>
        )}
      </TabBar>
      <div className={styles.body}>
        {!output ? (
          <Message node={node} state={state} />
        ) : tab === 'output' ? (
          <table className={styles.table}>
            <thead>
              <tr>
                {output.columns.map((column) => (
                  <th key={column.name} scope="col" className={isNumericType(column.type) ? styles.number : undefined}>
                    {column.name} <span className={styles.type}>{column.type}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {output.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((value, j) => (
                    <td key={j} className={`${isNumericType(output.columns[j]?.type ?? '') ? styles.number : ''} ${value === null ? styles.null : ''}`}>
                      {value ?? 'null'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <pre className={styles.code}>
            {tab === 'schema' ? ['root', ...output.columns.map((c) => ` |-- ${c.name}: ${c.type}`)].join('\n') : output.executedSql}
          </pre>
        )}
      </div>
    </section>
  );
}

function Message({ node, state }: Pick<ResultPanelProps, 'node' | 'state'>) {
  if (state?.status === 'error') {
    return (
      <pre className={`${styles.code} ${styles.error}`} role="alert">
        {state.message}
      </pre>
    );
  }
  let text = 'Premi Esegui per vedere l’output di ogni step.';
  if (!node) text = 'Seleziona uno step nel grafo.';
  else if (state?.status === 'running') text = 'In esecuzione…';
  else if (state?.status === 'skipped') text = `Saltato: ${state.because} non è riuscito.`;
  return <p className={styles.message}>{text}</p>;
}
