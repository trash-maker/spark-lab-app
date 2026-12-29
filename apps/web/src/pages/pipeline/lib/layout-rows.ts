import { cobolName, type Copybook, type Field, type LayoutField } from '@spark-lab/sources';

const blank = (id: number, kind: LayoutField['kind']): LayoutField => ({ id, name: '', kind, length: kind === 'text' ? 10 : 6, decimals: 0, signed: false, min: 0, max: 20, counter: '', fields: [], decider: null, when: '' });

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

/** Cosa si può aggiungere al tracciato: campi e versioni vanno dentro il campo indicato. */
export type NewField = 'number' | 'list' | 'choice' | 'version';

function create(kind: NewField, id: number, layout: readonly LayoutField[]): LayoutField {
  if (kind === 'number') return blank(id, 'number');
  if (kind !== 'choice') return { ...blank(id, kind), fields: [blank(id + 1, 'number')] };
  // Cobrix sceglie la versione in un solo blocco: il secondo nasce senza un campo che decide.
  const isDecided = layout.some((field) => field.kind === 'choice' && field.decider !== null);
  const candidates = deciderFields(layout);
  const decider = isDecided ? null : ((candidates.find((field) => field.kind === 'text') ?? candidates[0])?.id ?? null);
  return { ...blank(id, 'choice'), decider, fields: [create('version', id + 1, layout), create('version', id + 3, layout)] };
}

/** I campi che possono decidere tra le alternative: interi e testi del record, prima delle liste variabili. */
export function deciderFields(layout: readonly LayoutField[]): LayoutField[] {
  const variable = layout.findIndex((field) => field.kind === 'list' && field.counter !== null);
  return layout.slice(0, variable < 0 ? undefined : variable).filter(({ kind, decimals }) => kind === 'text' || ((kind === 'number' || kind === 'packed' || kind === 'binary') && decimals === 0));
}

const addInside = (fields: LayoutField[], parent: number, added: LayoutField): LayoutField[] =>
  fields.map((field) => ({ ...field, fields: field.id === parent ? [...field.fields, added] : addInside(field.fields, parent, added) }));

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
    /** Aggiunge in fondo al record, o dentro il campo indicato. */
    onAdd: (kind: NewField, parent: number | null = null) => {
      const field = create(kind, nextId(fields), fields);
      onChange(parent === null ? [...fields, field] : addInside(fields, parent, field));
    },
  };
}

/** I byte occupati da ogni campo, da 1; dentro liste e versioni si contano dall'inizio dell'elemento. */
export function bytePositions(fields: readonly LayoutField[], { roots }: Copybook, isCompact: boolean): Map<number, string> {
  const positions = new Map<number, string>();
  const visit = (group: readonly LayoutField[], parsed: readonly Field[], base: number) => {
    let moves = false;
    const find = (name: string) => parsed.find((other) => other.name === cobolName(name).replaceAll('-', '_'));
    const range = (start: number, size: number) => (moves ? 'varia' : size === 1 ? String(start) : `${start}–${start + size - 1}`);
    for (const field of group) {
      if (field.kind === 'choice') {
        for (const version of field.fields) {
          const found = find(version.name);
          if (found?.kind !== 'group') continue;
          const start = found.offset - base + 1;
          positions.set(field.id, range(start, found.totalSize));
          positions.set(version.id, range(start, found.size));
          visit(version.fields, found.children, found.offset);
        }
        continue;
      }
      const found = find(field.name);
      if (!found) continue;
      const start = found.offset - base + 1;
      // Dopo una lista variabile la posizione dipende da quanti elementi ha.
      positions.set(field.id, range(start, found.totalSize));
      if (field.kind === 'list' && found.kind === 'group') visit(field.fields, found.children, found.offset);
      if (isCompact && found.occurs?.dependingOn) moves = true;
    }
  };
  const [record] = roots;
  if (record?.kind === 'group') visit(fields, record.children, record.offset);
  return positions;
}
