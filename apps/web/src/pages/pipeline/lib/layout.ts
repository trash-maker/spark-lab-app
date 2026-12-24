import type { PipelineNode } from '@spark-lab/pipeline';

export const NODE_WIDTH = 168;
export const NODE_HEIGHT = 56;
const GAP_X = 20;
const GAP_Y = 44;
const MARGIN = 20;

export interface PlacedNode {
  node: PipelineNode;
  x: number;
  y: number;
}

export interface GraphLayout {
  nodes: PlacedNode[];
  edges: { from: string; to: string; path: string }[];
  width: number;
  height: number;
}

/**
 * Dispone il grafo dall'alto in basso: ogni nodo sta sotto tutti quelli da cui legge.
 * Una sorgente sta appena sopra il primo step che la usa, così le linee non attraversano altri nodi.
 */
export function layoutGraph(nodes: readonly PipelineNode[]): GraphLayout {
  const depth = new Map<string, number>();
  const rows: PipelineNode[][] = [];
  for (const node of nodes) {
    const level = Math.max(-1, ...node.dependsOn.map((id) => depth.get(id) ?? -1)) + 1;
    depth.set(node.id, level);
  }
  for (const node of nodes) {
    if (node.kind !== 'source') continue;
    const readers = nodes.filter((other) => other.dependsOn.includes(node.id)).map((other) => depth.get(other.id) ?? 1);
    if (readers.length > 0) depth.set(node.id, Math.min(...readers) - 1);
  }
  for (const node of nodes) (rows[depth.get(node.id) ?? 0] ??= []).push(node);

  const widest = Math.max(1, ...rows.map((row) => row.length));
  const width = widest * (NODE_WIDTH + GAP_X) - GAP_X + 2 * MARGIN;
  const placed = new Map<string, PlacedNode>();
  rows.forEach((row, level) => {
    // Sotto la prima riga, l'ordine segue la posizione media dei genitori: meno incroci.
    const center = (node: PipelineNode) =>
      node.dependsOn.length === 0
        ? Infinity // le sorgenti vanno a destra degli step
        : node.dependsOn.reduce((sum, id) => sum + (placed.get(id)?.x ?? 0), 0) / node.dependsOn.length;
    const sorted = level === 0 ? row : [...row].sort((a, b) => (center(a) < center(b) ? -1 : center(a) > center(b) ? 1 : 0));
    const start = (width - (sorted.length * (NODE_WIDTH + GAP_X) - GAP_X)) / 2;
    sorted.forEach((node, i) => {
      placed.set(node.id, { node, x: start + i * (NODE_WIDTH + GAP_X), y: MARGIN + level * (NODE_HEIGHT + GAP_Y) });
    });
  });

  const edges = nodes.flatMap((node) =>
    node.dependsOn.flatMap((from) => {
      const a = placed.get(from);
      const b = placed.get(node.id);
      if (!a || !b) return [];
      const x1 = a.x + NODE_WIDTH / 2;
      const y1 = a.y + NODE_HEIGHT;
      const x2 = b.x + NODE_WIDTH / 2;
      const bend = GAP_Y / 2;
      return [{ from, to: node.id, path: `M${x1} ${y1}C${x1} ${y1 + bend} ${x2} ${b.y - bend} ${x2} ${b.y}` }];
    }),
  );
  return { nodes: [...placed.values()], edges, width, height: rows.length * (NODE_HEIGHT + GAP_Y) - GAP_Y + 2 * MARGIN };
}
