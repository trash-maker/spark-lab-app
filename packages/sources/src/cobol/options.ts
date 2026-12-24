import { columnName, DEFAULT_COPYBOOK_OPTIONS, type CopybookOptions } from './copybook';
import { CODE_PAGE_NAMES } from './code-pages';

export type RecordFormat = 'F' | 'FB' | 'V' | 'VB';
export type Trimming = 'none' | 'left' | 'right' | 'both' | 'keep_all';

export interface CobolOptions {
  codePage: string;
  recordFormat: RecordFormat;
  recordLength: number | null;
  recordLengthField: string | null;
  rdw: { bigEndian: boolean; includesHeader: boolean; adjustment: number };
  bdw: { bigEndian: boolean; adjustment: number; blockLength: number | null; recordsPerBlock: number | null };
  /** `max_size`: gli OCCURS variabili occupano sempre lo spazio massimo. */
  variableOccurs: 'max_size' | 'shift_record' | 'pad_record';
  keepRoot: boolean;
  trimming: Trimming;
  segmentField: string | null;
  segmentFilter: string[] | null;
  copybook: CopybookOptions;
  recordId: boolean;
  strictOverpunch: boolean;
  zerosAreNull: boolean;
  float: 'ibm' | 'ibm_little_endian' | 'ieee754' | 'ieee754_little_endian';
  displayAsText: boolean;
  exactIntegers: boolean;
}

const KNOWN = new Set([
  'path', 'copybook', 'copybook_contents', 'encoding', 'ebcdic_code_page', 'record_format', 'record_length', 'record_length_field',
  'is_rdw_big_endian', 'is_rdw_part_of_record_length', 'rdw_adjustment', 'is_bdw_big_endian', 'bdw_adjustment', 'block_length',
  'records_per_block', 'variable_size_occurs', 'schema_retention_policy', 'string_trimming_policy', 'segment_field', 'segment_filter',
  'drop_group_fillers', 'drop_value_fillers', 'truncate_comments', 'comments_lbound', 'comments_ubound', 'generate_record_id',
  'strict_sign_overpunching', 'improved_null_detection', 'floating_point_format', 'display_pic_always_string', 'strict_integral_precision',
]);

const SEGMENT_MAP = /^redefine[-_]segment[-_]id[-_]map/;

export type OptionsResult = { ok: true; options: CobolOptions } | { ok: false; problem: string };

/** Interpreta le opzioni di `USING cobol`, con gli stessi valori predefiniti di Cobrix. Le chiavi sono in minuscolo. */
export function readCobolOptions(values: Readonly<Record<string, string>>): OptionsResult {
  try {
    return { ok: true, options: interpret(values) };
  } catch (error) {
    return { ok: false, problem: error instanceof Error ? error.message : String(error) };
  }
}

function interpret(values: Readonly<Record<string, string>>): CobolOptions {
  const flag = (key: string, fallback: boolean): boolean => {
    const value = values[key]?.toLowerCase();
    if (value === undefined) return fallback;
    if (value !== 'true' && value !== 'false') throw new Error(`l'opzione ${key} vuole true o false, non '${values[key]}'`);
    return value === 'true';
  };
  const integer = (key: string): number | null => {
    const value = values[key];
    if (value === undefined) return null;
    if (!/^[+-]?\d+$/.test(value)) throw new Error(`l'opzione ${key} vuole un numero intero, non '${value}'`);
    return Number(value);
  };
  const positive = (key: string): number | null => {
    const value = integer(key);
    if (value !== null && value < 1) throw new Error(`l'opzione ${key} deve essere maggiore di zero`);
    return value;
  };
  const choice = <T extends string>(key: string, allowed: Record<string, T>, fallback: T): T => {
    const value = values[key];
    if (value === undefined) return fallback;
    const found = allowed[value.toLowerCase()];
    if (!found) throw new Error(`l'opzione ${key} non accetta '${value}': usa ${Object.keys(allowed).join(', ')}`);
    return found;
  };
  const together = (key: string, others: string[]) => {
    if (values[key] === undefined) return;
    const other = others.find((name) => values[name] !== undefined);
    if (other) throw new Error(`le opzioni ${key} e ${other} non si possono usare insieme`);
  };

  const unknown = Object.keys(values).find((key) => !KNOWN.has(key) && !SEGMENT_MAP.test(key));
  if (unknown) throw new Error(`l'opzione ${unknown} non è ancora supportata`);
  if (values.encoding !== undefined && values.encoding.toLowerCase() !== 'ebcdic') throw new Error(`encoding '${values.encoding}' non è ancora supportato, per ora solo ebcdic`);

  const recordFormat = (values.record_format ?? 'F') as RecordFormat;
  if (!['F', 'FB', 'V', 'VB'].includes(recordFormat)) throw new Error(`record_format '${recordFormat}' non è ancora supportato: usa F, FB, V o VB`);
  const codePage = values.ebcdic_code_page ?? 'common';
  if (!CODE_PAGE_NAMES.includes(codePage)) throw new Error(`la code page '${codePage}' non è supportata`);

  together('record_length', ['record_length_field', 'is_rdw_big_endian', 'is_rdw_part_of_record_length', 'rdw_adjustment']);
  together('block_length', ['records_per_block']);
  if (values.record_length_field !== undefined && recordFormat !== 'F') throw new Error("l'opzione record_length_field si usa solo con record_format F");
  if (values.record_length_field !== undefined && /[+*/()]/.test(values.record_length_field)) throw new Error('le espressioni in record_length_field non sono ancora supportate');
  const includesHeader = flag('is_rdw_part_of_record_length', false);
  // Con VB Cobrix ignora questa opzione e legge male i record.
  if (includesHeader && recordFormat === 'VB') throw new Error("con record_format VB Cobrix ignora is_rdw_part_of_record_length: usa rdw_adjustment '-4'");

  const truncate = flag('truncate_comments', true);
  if (!truncate) {
    together('truncate_comments', ['comments_lbound', 'comments_ubound']);
  }
  const [from, to] = DEFAULT_COPYBOOK_OPTIONS.columns!;

  const segments = new Map<string, string>();
  for (const [key, value] of Object.entries(values)) {
    if (!SEGMENT_MAP.test(key)) continue;
    const [group, ids, ...rest] = value.split('=>');
    if (!group || ids === undefined || rest.length > 0) throw new Error(`l'opzione ${key} va scritta come 'GRUPPO => ID1,ID2'`);
    for (const id of ids.split(',')) segments.set(id.trim(), columnName(group.trim()));
  }
  const segmentField = values.segment_field ?? null;
  if (segmentField === null && (segments.size > 0 || values.segment_filter !== undefined)) throw new Error("manca l'opzione segment_field");
  if (flag('display_pic_always_string', false) && flag('strict_integral_precision', false))
    throw new Error('le opzioni display_pic_always_string e strict_integral_precision non si possono usare insieme');

  return {
    codePage,
    recordFormat,
    recordLength: positive('record_length'),
    recordLengthField: values.record_length_field ?? null,
    rdw: { bigEndian: flag('is_rdw_big_endian', false), includesHeader, adjustment: integer('rdw_adjustment') ?? 0 },
    bdw: {
      bigEndian: flag('is_bdw_big_endian', false),
      adjustment: integer('bdw_adjustment') ?? 0,
      blockLength: positive('block_length'),
      recordsPerBlock: positive('records_per_block'),
    },
    variableOccurs: choice(
      'variable_size_occurs',
      { false: 'max_size', max_size: 'max_size', true: 'shift_record', shift_record: 'shift_record', pad_record: 'pad_record' },
      'max_size',
    ),
    keepRoot: choice('schema_retention_policy', { collapse_root: 'no', keep_original: 'yes' }, 'no') === 'yes',
    trimming: choice<Trimming>('string_trimming_policy', { none: 'none', left: 'left', right: 'right', both: 'both', keep_all: 'keep_all' }, 'both'),
    segmentField,
    segmentFilter: values.segment_filter?.split(',') ?? null,
    copybook: {
      columns: truncate ? [integer('comments_lbound') ?? from, integer('comments_ubound') ?? to] : null,
      dropGroupFillers: flag('drop_group_fillers', false),
      dropValueFillers: flag('drop_value_fillers', true),
      segments,
    },
    recordId: flag('generate_record_id', false),
    strictOverpunch: flag('strict_sign_overpunching', true),
    zerosAreNull: flag('improved_null_detection', true),
    float: choice(
      'floating_point_format',
      { ibm: 'ibm', ibm_little_endian: 'ibm_little_endian', ieee754: 'ieee754', ieee754_little_endian: 'ieee754_little_endian' },
      'ibm',
    ),
    displayAsText: flag('display_pic_always_string', false),
    exactIntegers: flag('strict_integral_precision', false),
  };
}
