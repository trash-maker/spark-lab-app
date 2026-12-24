import type { PipelineNode, PipelinePlan } from './plan';

export interface OutputColumn {
  name: string;
  type: string;
}

export interface NodeOutput {
  columns: OutputColumn[];
  /** Anteprima: può contenere meno righe di `rowCount`. */
  rows: (string | null)[][];
  rowCount: number;
  /** SQL eseguito dal motore. */
  executedSql: string;
}

export type NodeState =
  | { status: 'pending' }
  | { status: 'running' }
  | { status: 'done'; output: NodeOutput; durationMs: number }
  | { status: 'error'; message: string }
  | { status: 'skipped'; because: string };

/** Stato per id; un nodo assente è in attesa. */
export type RunState = Readonly<Record<string, NodeState>>;

/** Esegue un nodo e ne restituisce l'output. Lancia un errore se il nodo fallisce. */
export type NodeExecutor = (node: PipelineNode) => Promise<NodeOutput>;

export interface RunOptions {
  onChange?: (state: RunState) => void;
  /** Interrompe la pipeline prima del nodo successivo. */
  signal?: AbortSignal;
  /** Si ferma dopo questo numero di nodi (saltati compresi). */
  limit?: number;
  now?: () => number;
}

const isFinal = (state: NodeState | undefined) =>
  state?.status === 'done' || state?.status === 'error' || state?.status === 'skipped';

/**
 * Esegue i nodi non ancora conclusi. Se un nodo fallisce, quelli che ne dipendono vengono
 * saltati e i rami indipendenti proseguono.
 */
export async function runPipeline(plan: PipelinePlan, execute: NodeExecutor, initial: RunState = {}, options: RunOptions = {}): Promise<RunState> {
  const { onChange, signal, limit = Infinity, now = () => performance.now() } = options;
  let state = initial;
  const update = (id: string, next: NodeState) => {
    state = { ...state, [id]: next };
    onChange?.(state);
  };

  let executed = 0;
  for (const node of plan.nodes) {
    if (isFinal(state[node.id])) continue;
    if (executed >= limit || signal?.aborted) break;
    executed++;

    const failed = node.dependsOn.find((id) => state[id]?.status === 'error' || state[id]?.status === 'skipped');
    if (failed !== undefined) {
      update(node.id, { status: 'skipped', because: failed });
      continue;
    }
    update(node.id, { status: 'running' });
    const start = now();
    let result: NodeState;
    try {
      const output = await execute(node);
      result = { status: 'done', output, durationMs: now() - start };
    } catch (error) {
      result = { status: 'error', message: error instanceof Error ? error.message : String(error) };
    }
    // Un'esecuzione annullata non deve sovrascrivere lo stato di quella nuova.
    if (signal?.aborted) break;
    update(node.id, result);
  }
  return state;
}

export type RunSummary = 'idle' | 'partial' | 'done' | 'failed';

export function summarize(plan: PipelinePlan, state: RunState): RunSummary {
  const finished = plan.nodes.filter((node) => isFinal(state[node.id])).length;
  if (plan.nodes.some((node) => state[node.id]?.status === 'error')) return 'failed';
  if (finished === 0) return 'idle';
  return finished === plan.nodes.length ? 'done' : 'partial';
}
