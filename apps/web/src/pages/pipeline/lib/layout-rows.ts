import { cobolName, type Copybook, type Field, type LayoutField } from '@spark-lab/sources';

const blank = (id: number, kind: LayoutField['kind']): LayoutField => ({ id, name: '', kind, length: kind === 'text' ? 10 : 6, decimals: 0, signed: false, min: 0, max: 20, counter: '', fields: [] });

const allIds = (fields: readonly LayoutField[]): number[] => fields.flatMap((field) => [field.id, ...allIds(field.fields)]);
const nextId = (fields: readonly LayoutField[]) => Math.max(0, ...allIds(fields)) + 1;

/** Applica una modifica al gruppo che contiene il campo. */
function inGroup(fields: LayoutField[], id: number, change: (group: LayoutField[], at: number) => LayoutField[]): LayoutField[] {
  const at = fields.findIndex((field) => field.id === id);
  if (at >= 0) return change(fields, at);
  return fields.map((field) => (field.fields.length > 0 ? { ...field, fields: inGroup(field.fields, id, change) } : field));
}

export const newLayout = (): LayoutField[] => [blank(1, 'number')];

/** Il nome del contatore di una lista: quello scritto, o uno ricavato dal nome della lista. */
export const counterName = ({ name, counter }: LayoutField): string | null => (counter === '' ? `NUM-${cobolName(name)}`.slice(0, 30).replace(/-+$/, '') : counter);

export const withCounters = (fields: readonly LayoutField[]): LayoutField[] => fields.map((field) => (field.kind === 'list' ? { ...field, counter: counterName(field) } : field));

export function layoutActions(fields: LayoutField[], onChange: (fields: LayoutField[]) => void) {
  return {
    onChange: (id: number, patch: Partial<LayoutField>) =>
      onChange(
        inGroup(fields, id, (group, at) =>
          group.map((field, i) => {
            if (i !== at) return field;
            const next = { ...field, ...patch };
            // Una lista vuota non si può scrivere: parte con un campo.
            return next.kind === 'list' && next.fields.length === 0 ? { ...next, fields: [blank(nextId(fields), 'number')] } : next;
          }),
        ),
      ),
    onMove: (id: number, step: -1 | 1) =>
      onChange(
        inGroup(fields, id, (group, at) => {
          const next = [...group];
          if (group[at + step]) [next[at], next[at + step]] = [group[at + step]!, group[at]!];
          return next;
        }),
      ),
    onRemove: (id: number) => onChange(inGroup(fields, id, (group, at) => group.filter((_, i) => i !== at))),
    /** Aggiunge un campo in fondo al record, o alla lista indicata. */
    onAdd: (kind: 'number' | 'list', list: number | null = null) => {
      const id = nextId(fields);
      const field = kind === 'list' ? { ...blank(id, 'list'), fields: [blank(id + 1, 'number')] } : blank(id, 'number');
      onChange(list === null ? [...fields, field] : fields.map((parent) => (parent.id === list ? { ...parent, fields: [...parent.fields, field] } : parent)));
    },
  };
}

/** I byte occupati da ogni campo, da 1; dentro le liste si contano dall'inizio dell'elemento. */
export function bytePositions(fields: readonly LayoutField[], { roots }: Copybook, isCompact: boolean): Map<number, string> {
  const positions = new Map<number, string>();
  const visit = (group: readonly LayoutField[], parsed: readonly Field[], base: number) => {
    let moves = false;
    for (const field of group) {
      const found = parsed.find((other) => other.name === cobolName(field.name).replaceAll('-', '_'));
      if (!found) continue;
      const start = found.offset - base + 1;
      // Dopo una lista variabile la posizione dipende da quanti elementi ha.
      positions.set(field.id, moves ? 'varia' : `${start}–${start + found.totalSize - 1}`);
      if (field.kind === 'list' && found.kind === 'group') visit(field.fields, found.children, found.offset);
      if (isCompact && found.occurs?.dependingOn) moves = true;
    }
  };
  const [record] = roots;
  if (record?.kind === 'group') visit(fields, record.children, record.offset);
  return positions;
}
