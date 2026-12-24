import type { FileMetaData, SchemaElement } from 'hyparquet';
import type { Column, ColumnType, SimpleKind } from '../columns';

/** Un nodo dello schema con i suoi figli. */
export interface SchemaNode {
  element: SchemaElement;
  children: SchemaNode[];
}

/** Come arrivare dai valori scritti nel file a quelli della colonna. */
export type Plan =
  | { kind: 'leaf'; type: ColumnType; element: SchemaElement }
  /** `wrapped`: ogni elemento sta dentro un gruppo ripetuto con un solo campo. */
  | { kind: 'list'; type: ColumnType; repeated: string | null; wrapped: string | null; element: Plan }
  | { kind: 'map'; type: ColumnType; repeated: string; keyName: string; valueName: string; key: Plan; value: Plan }
  | { kind: 'struct'; type: ColumnType; fields: { name: string; plan: Plan }[] };

export function schemaTree(schema: readonly SchemaElement[]): SchemaNode {
  let next = 0;
  const visit = (): SchemaNode => {
    const element = schema[next++]!;
    return { element, children: Array.from({ length: element.num_children ?? 0 }, visit) };
  };
  return visit();
}

const simple = (kind: SimpleKind): ColumnType => ({ kind });

/** Le regole con cui Spark sceglie il tipo di ogni colonna di un Parquet. */
export function planColumn(node: SchemaNode, path = node.element.name): Plan {
  const plan = node.children.length > 0 ? planGroup(node, path) : planLeaf(node.element, path);
  // Un campo ripetuto senza l'annotazione LIST è comunque un array.
  return node.element.repetition_type === 'REPEATED' ? listOf(plan, null, null) : plan;
}

const listOf = (element: Plan, repeated: string | null, wrapped: string | null): Plan => ({
  kind: 'list',
  type: { kind: 'array', element: element.type },
  repeated,
  wrapped,
  element,
});

const annotation = ({ converted_type, logical_type }: SchemaElement) => logical_type?.type ?? converted_type;

function planGroup({ element, children }: SchemaNode, path: string): Plan {
  const kind = annotation(element);
  const [repeated] = children;
  if (kind === 'LIST' && repeated) {
    const [only] = repeated.children;
    const { name } = repeated.element;
    // Regole di compatibilità del formato: negli schemi più vecchi il gruppo ripetuto è già l'elemento.
    const isElement = !only || repeated.children.length > 1 || name === 'array' || name === `${element.name}_tuple`;
    const inner = isElement
      ? planColumn({ ...repeated, element: { ...repeated.element, repetition_type: 'REQUIRED' } }, path)
      : planColumn(only, path);
    return listOf(inner, name, isElement ? null : only!.element.name);
  }
  if ((kind === 'MAP' || kind === 'MAP_KEY_VALUE') && repeated?.children.length === 2) {
    const [keyNode, valueNode] = repeated.children as [SchemaNode, SchemaNode];
    const key = planColumn(keyNode, `${path}.key`);
    const value = planColumn(valueNode, `${path}.value`);
    return {
      kind: 'map',
      type: { kind: 'map', key: key.type, value: value.type },
      repeated: repeated.element.name,
      keyName: keyNode.element.name,
      valueName: valueNode.element.name,
      key,
      value,
    };
  }
  if (kind) throw unsupported(path, kind);
  const fields = children.map((child) => ({ name: child.element.name, plan: planColumn(child, `${path}.${child.element.name}`) }));
  return { kind: 'struct', type: { kind: 'struct', fields: fields.map(({ name, plan }) => ({ name, type: plan.type })) }, fields };
}

const unsupported = (path: string, type: string) => new Error(`la colonna ${path} è di tipo ${type}, che non è supportato`);

function planLeaf(element: SchemaElement, path: string): Plan {
  const type = leafType(element);
  if (typeof type === 'string') throw unsupported(path, type);
  return { kind: 'leaf', type, element };
}

/** Il tipo Spark di un valore semplice, o il nome di quello che Spark non legge. */
function leafType(element: SchemaElement): ColumnType | string {
  const { type, converted_type: converted, logical_type: logical } = element;
  const name = [type, logical ? logical.type : converted].filter(Boolean).join(' ');
  if (converted === 'DECIMAL' || logical?.type === 'DECIMAL') {
    const { precision, scale } = logical?.type === 'DECIMAL' ? logical : element;
    if (precision === undefined || precision > 38) return `DECIMAL(${precision})`;
    return { kind: 'decimal', precision, scale: scale ?? 0 };
  }
  switch (type) {
    case 'BOOLEAN':
      return simple('boolean');
    case 'FLOAT':
      return simple('float');
    case 'DOUBLE':
      return simple('double');
    case 'INT96':
      return simple('timestamp');
    case 'INT32':
      if (converted === 'DATE' || logical?.type === 'DATE') return simple('date');
      return integerType(element, 32) ?? name;
    case 'INT64':
      if (logical?.type === 'TIMESTAMP') return logical.unit === 'NANOS' ? 'TIMESTAMP(NANOS)' : simple(logical.isAdjustedToUTC ? 'timestamp' : 'timestamp_ntz');
      if (converted === 'TIMESTAMP_MILLIS' || converted === 'TIMESTAMP_MICROS') return simple('timestamp');
      return integerType(element, 64) ?? name;
    case 'BYTE_ARRAY':
      if (converted === 'UTF8' || converted === 'ENUM' || converted === 'JSON') return simple('string');
      if (logical?.type === 'STRING' || logical?.type === 'ENUM' || logical?.type === 'JSON') return simple('string');
      return (!converted && !logical) || converted === 'BSON' || logical?.type === 'BSON' ? simple('binary') : name;
    case 'FIXED_LEN_BYTE_ARRAY':
      return !converted && !logical ? simple('binary') : name;
    default:
      return name;
  }
}

/** Larghezza e segno di un intero; quelli senza segno passano al tipo più largo. */
function integerType({ converted_type: converted, logical_type: logical }: SchemaElement, physical: 32 | 64): ColumnType | null {
  let bits: number = physical;
  let signed = true;
  if (logical?.type === 'INTEGER') ({ bitWidth: bits, isSigned: signed } = logical);
  else if (converted) {
    const [, unsigned, width] = /^(U?)INT_(\d+)$/.exec(converted) ?? [];
    if (!width) return null;
    bits = Number(width);
    signed = !unsigned;
  } else if (logical) return null;
  if (!signed && bits === 64) return { kind: 'decimal', precision: 20, scale: 0 };
  const kinds: SimpleKind[] = ['tinyint', 'smallint', 'int', 'bigint'];
  return simple(kinds[Math.log2(bits / 8) + (signed ? 0 : 1)]!);
}

/** Spark annota nel file lo schema originale: qui serve solo per i tipi che nel Parquet non si riconoscono. */
export function checkSparkSchema({ key_value_metadata: metadata }: FileMetaData): void {
  const text = metadata?.find(({ key }) => key === 'org.apache.spark.sql.parquet.row.metadata')?.value;
  if (!text) return;
  const { fields } = JSON.parse(text) as { fields: { name: string; type: unknown }[] };
  for (const { name, type } of fields) {
    const found = /"(interval[^"]*|variant|udt|time\(\d\))"/.exec(JSON.stringify(type));
    if (found) throw unsupported(name, found[1]!);
  }
}

/** Lo schema con cui Spark scriverebbe queste colonne. */
export function schemaFor(columns: readonly Column[]): SchemaElement[] {
  return [{ name: 'spark_schema', num_children: columns.length }, ...columns.flatMap(({ name, type }) => elementsFor(name, type, 'OPTIONAL'))];
}

function elementsFor(name: string, type: ColumnType, repetition_type: 'OPTIONAL' | 'REQUIRED'): SchemaElement[] {
  const leaf = (element: Omit<SchemaElement, 'name' | 'repetition_type'>): SchemaElement[] => [{ name, repetition_type, ...element }];
  switch (type.kind) {
    case 'array':
      return [
        { name, repetition_type, num_children: 1, converted_type: 'LIST' },
        { name: 'list', repetition_type: 'REPEATED', num_children: 1 },
        ...elementsFor('element', type.element, 'OPTIONAL'),
      ];
    case 'map':
      return [
        { name, repetition_type, num_children: 1, converted_type: 'MAP' },
        { name: 'key_value', repetition_type: 'REPEATED', num_children: 2 },
        ...elementsFor('key', type.key, 'REQUIRED'),
        ...elementsFor('value', type.value, 'OPTIONAL'),
      ];
    case 'struct':
      return [{ name, repetition_type, num_children: type.fields.length }, ...type.fields.flatMap((field) => elementsFor(field.name, field.type, 'OPTIONAL'))];
    case 'decimal': {
      const { precision, scale } = type;
      const decimal = { converted_type: 'DECIMAL', precision, scale } as const;
      if (precision <= 9) return leaf({ type: 'INT32', ...decimal });
      if (precision <= 18) return leaf({ type: 'INT64', ...decimal });
      return leaf({ type: 'FIXED_LEN_BYTE_ARRAY', type_length: decimalBytes(precision), ...decimal });
    }
    case 'string':
      return leaf({ type: 'BYTE_ARRAY', converted_type: 'UTF8' });
    case 'binary':
      return leaf({ type: 'BYTE_ARRAY' });
    case 'boolean':
      return leaf({ type: 'BOOLEAN' });
    case 'tinyint':
      return leaf({ type: 'INT32', converted_type: 'INT_8' });
    case 'smallint':
      return leaf({ type: 'INT32', converted_type: 'INT_16' });
    case 'int':
      return leaf({ type: 'INT32' });
    case 'bigint':
      return leaf({ type: 'INT64' });
    case 'float':
      return leaf({ type: 'FLOAT' });
    case 'double':
      return leaf({ type: 'DOUBLE' });
    case 'date':
      return leaf({ type: 'INT32', converted_type: 'DATE' });
    case 'timestamp':
    case 'timestamp_ntz':
      return leaf({ type: 'INT64', logical_type: { type: 'TIMESTAMP', isAdjustedToUTC: type.kind === 'timestamp', unit: 'MICROS' } });
  }
}

/** I byte che servono a un decimale con segno di tante cifre. */
function decimalBytes(precision: number): number {
  let bytes = 1;
  while (1n << BigInt(8 * bytes - 1) < 10n ** BigInt(precision)) bytes += 1;
  return bytes;
}
