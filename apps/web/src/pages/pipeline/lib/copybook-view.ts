import { parseCopybook, type Field } from '@spark-lab/sources';

export interface LayoutRow {
  id: number;
  depth: number;
  name: string;
  detail: string;
  /** Primo byte, da 1, con gli OCCURS alla dimensione massima. */
  position: number;
  size: number;
}

export type LayoutView = { ok: true; size: number; rows: LayoutRow[] } | { ok: false; problem: string };

/** Il tracciato con posizioni e lunghezze calcolate. */
export function describeLayout(text: string): LayoutView {
  try {
    const { roots, size } = parseCopybook(text);
    const rows: LayoutRow[] = [];
    const visit = (field: Field, depth: number) => {
      const { occurs } = field;
      const details = [
        field.kind === 'elementary' && (field.type.kind === 'float' ? (field.type.double ? 'COMP-2' : 'COMP-1') : field.picture),
        field.kind === 'elementary' && field.type.kind === 'number' && field.type.usage !== 'DISPLAY' && field.type.usage,
        field.redefines && `ridefinisce ${field.redefines}`,
        occurs && (occurs.dependingOn ? `fino a ${occurs.max} volte, secondo ${occurs.dependingOn}` : `${occurs.max} volte`),
      ];
      rows.push({
        id: rows.length,
        depth,
        name: field.name,
        detail: details.filter(Boolean).join(' · '),
        position: field.offset + 1,
        size: field.size * (occurs?.max ?? 1),
      });
      if (field.kind === 'group') field.children.forEach((child) => visit(child, depth + 1));
    };
    roots.forEach((root) => visit(root, 0));
    return { ok: true, size, rows };
  } catch (error) {
    return { ok: false, problem: error instanceof Error ? error.message : String(error) };
  }
}
