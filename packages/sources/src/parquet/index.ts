import { parquetMetadataAsync, parquetRead, type FileMetaData, type SchemaElement } from 'hyparquet';
import { decompressGzip, decompressLz4, decompressLz4Raw, decompressSnappy, decompressZstd } from 'hyparquet-compressors';
import { parquetWriteBuffer } from 'hyparquet-writer';
import { duplicateColumn, type Column, type ColumnType, type Value } from '../columns';
import { checkSparkSchema, planColumn, schemaFor, schemaTree, type Plan } from './schema';
import { decodeLeaf, encodeLeaf, type Raw } from './values';

export interface ParquetTable {
  columns: Column[];
  rows: Value[][];
}

/** Le compressioni che Spark sa leggere senza librerie aggiuntive. */
const compressors = {
  GZIP: decompressGzip,
  LZ4: decompressLz4,
  LZ4_RAW: decompressLz4Raw,
  SNAPPY: decompressSnappy,
  ZSTD: (input: Uint8Array) => decompressZstd(input),
};

type RawTree = Raw | null | RawTree[] | { [name: string]: RawTree };

/** Senza annotazioni hyparquet restituisce i valori com'erano scritti: i suoi numeri a virgola mobile perderebbero cifre. */
const plain = ({ converted_type, logical_type, ...element }: SchemaElement): SchemaElement => element;

/** Legge un Parquet con i tipi che gli darebbe Spark. */
export async function readParquet(bytes: Uint8Array): Promise<ParquetTable> {
  const file = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  let metadata: FileMetaData;
  try {
    metadata = await parquetMetadataAsync(file, { geoparquet: false });
  } catch {
    throw new Error('non è un file Parquet leggibile');
  }
  checkSparkSchema(metadata);
  const codec = metadata.row_groups.flatMap((group) => group.columns.map((column) => column.meta_data?.codec)).find((name) => name && name !== 'UNCOMPRESSED' && !(name in compressors));
  if (codec) throw new Error(`usa la compressione ${codec}, che Spark non legge`);
  const nodes = schemaTree(metadata.schema).children;
  const plans = nodes.map((node) => planColumn(node));
  const columns = nodes.map(({ element }, i) => ({ name: element.name, type: plans[i]!.type }));
  const duplicate = duplicateColumn(columns);
  if (duplicate !== null) throw new Error(`ha due colonne ${duplicate} nello stesso livello`);

  let raw: RawTree[][] = [];
  await parquetRead({
    file,
    metadata: { ...metadata, schema: metadata.schema.map(plain) },
    compressors,
    utf8: false,
    geoparquet: false,
    // INT96: i nanosecondi restano interi.
    parsers: { timestampFromNanoseconds: (nanos: bigint) => nanos },
    onComplete: (rows: RawTree[][]) => {
      raw = rows;
    },
  });
  return { columns, rows: raw.map((row) => plans.map((plan, i) => decode(row[i] ?? null, plan))) };
}

function decode(raw: RawTree, plan: Plan): Value {
  if (raw === null || raw === undefined) return null;
  if (plan.kind === 'leaf') return decodeLeaf(raw as Raw, plan.type, plan.element);
  if (plan.kind === 'list') {
    const items = (plan.repeated === null ? raw : (raw as Record<string, RawTree>)[plan.repeated]) as RawTree[];
    return items.map((item) => decode(plan.wrapped === null ? item : ((item as Record<string, RawTree>)[plan.wrapped] ?? null), plan.element));
  }
  const group = raw as Record<string, RawTree>;
  if (plan.kind === 'struct') return plan.fields.map(({ name, plan: field }) => decode(group[name] ?? null, field));
  return (group[plan.repeated] as Record<string, RawTree>[]).map((entry) => [
    decode(entry[plan.keyName] ?? null, plan.key),
    decode(entry[plan.valueName] ?? null, plan.value),
  ]);
}

/** Scrive un Parquet (snappy) con lo schema che userebbe Spark. */
export function writeParquet({ columns, rows }: ParquetTable): Uint8Array {
  const columnData = columns.map(({ name, type }, i) => ({ name, data: rows.map((row) => encode(row[i] ?? null, type)) }));
  return new Uint8Array(parquetWriteBuffer({ schema: schemaFor(columns), columnData, createdBy: 'spark-lab' }));
}

function encode(value: Value, type: ColumnType): unknown {
  if (value === null) return null;
  if (typeof value === 'string') return encodeLeaf(value, type);
  if (type.kind === 'array') return value.map((item) => encode(item, type.element));
  if (type.kind === 'map') return value.map((entry) => ({ key: encode(entry![0] as Value, type.key), value: encode(entry![1] as Value, type.value) }));
  if (type.kind !== 'struct') return null;
  return Object.fromEntries(type.fields.map((field, i) => [field.name, encode(value[i] ?? null, field.type)]));
}
