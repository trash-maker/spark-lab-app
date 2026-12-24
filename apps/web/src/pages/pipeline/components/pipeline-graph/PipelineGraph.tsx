import type { NodeState, RunState } from '@spark-lab/pipeline';
import { NODE_HEIGHT, NODE_WIDTH, type GraphLayout } from '../../lib/layout';
import { formatDuration, formatRows } from '../../lib/format';
import styles from './PipelineGraph.module.css';

export interface PipelineGraphProps {
  layout: GraphLayout;
  run: RunState;
  selected: string | null;
  onSelect: (id: string) => void;
}

const ICONS: Record<NodeState['status'], string> = {
  pending: 'M12 7v5l3 2',
  running: 'M12 3a9 9 0 1 0 9 9',
  done: 'M5 13l5 5L20 6',
  error: 'M6 6l12 12M18 6L6 18',
  skipped: 'M5 12h14',
};

const PENDING: NodeState = { status: 'pending' };

function describe(state: NodeState): string {
  switch (state.status) {
    case 'pending':
      return 'In attesa';
    case 'running':
      return 'In esecuzione';
    case 'done':
      return `${formatRows(state.output.rowCount)}, ${formatDuration(state.durationMs)}`;
    case 'error':
      return 'Errore';
    case 'skipped':
      return 'Saltato';
  }
}

export function PipelineGraph({ layout, run, selected, onSelect }: PipelineGraphProps) {
  return (
    <div className={styles.canvas}>
      <div className={styles.graph} style={{ width: layout.width, height: layout.height }}>
        <svg width={layout.width} height={layout.height} className={styles.edges} aria-hidden="true">
          {layout.edges.map(({ from, to, path }) => (
            <path key={`${from}-${to}`} d={path} className={styles[(run[to] ?? PENDING).status]} />
          ))}
        </svg>
        {layout.nodes.map(({ node, x, y }) => {
          const state = run[node.id] ?? PENDING;
          return (
            <button
              key={node.id}
              type="button"
              aria-pressed={node.id === selected}
              title={node.name}
              className={`${styles.node} ${styles[node.kind]} ${styles[state.status]} ${node.id === selected ? styles.selected : ''}`}
              style={{ left: x, top: y, width: NODE_WIDTH, height: NODE_HEIGHT }}
              onClick={() => onSelect(node.id)}
            >
              <svg className={styles.icon} width="24" height="24" viewBox="-6 -6 36 36" aria-hidden="true">
                <path d={ICONS[state.status]} />
              </svg>
              <span className={styles.text}>
                <span className={styles.name}>{node.name}</span>
                <span className={styles.detail}>{describe(state)}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
