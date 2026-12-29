import { parseValue, type ColumnType, type Value } from './columns';

type Json = string | null | Json[] | { [key: string]: Json };

export type NestedResult = { ok: true; value: Value } | { ok: false; problem: string };

const isPlainNumber = (text: string) => /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(text);

/** Un valore scritto come JSON: `["a", "b"]`, `{"codice": 1}`. */
export function nestedText(value: Value, type: ColumnType): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    if (type.kind === 'array') return `[${value.map((item) => nestedText(item, type.element)).join(', ')}]`;
    if (type.kind === 'struct') return `{${type.fields.map((field, i) => `${JSON.stringify(field.name)}: ${nestedText(value[i] ?? null, field.type)}`).join(', ')}}`;
    if (type.kind !== 'map') return '';
    const entries = value as Value[][];
    // Una chiave annidata non può essere il nome di un campo JSON: si scrivono le coppie.
    if (['array', 'struct'].includes(type.key.kind)) return `[${entries.map(([key, item]) => `[${nestedText(key!, type.key)}, ${nestedText(item ?? null, type.value)}]`).join(', ')}]`;
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}: ${nestedText(item ?? null, type.value)}`).join(', ')}}`;
  }
  const isBare = type.kind === 'boolean' || (['tinyint', 'smallint', 'int', 'bigint', 'float', 'double', 'decimal'].includes(type.kind) && isPlainNumber(value));
  return isBare ? value : JSON.stringify(value);
}

/** Il contrario di `nestedText`. I numeri restano esatti anche oltre quelli di JavaScript. */
export function parseNested(type: ColumnType, text: string): NestedResult {
  let json: Json;
  try {
    // Numeri e booleani diventano testo prima che JSON.parse li arrotondi.
    json = JSON.parse(text.replace(/"(?:[^"\\]|\\.)*"|-?\d[\d.eE+-]*|\btrue\b|\bfalse\b/g, (token) => (token.startsWith('"') ? token : `"${token}"`))) as Json;
  } catch {
    return { ok: false, problem: `scrivi il valore in JSON, per esempio ${EXAMPLES[type.kind] ?? '"testo"'}` };
  }
  try {
    return { ok: true, value: read(json, type) };
  } catch (error) {
    return { ok: false, problem: error instanceof Error ? error.message : String(error) };
  }
}

const EXAMPLES: Partial<Record<ColumnType['kind'], string>> = { array: '["a", "b"]', struct: '{"campo": 1}', map: '{"chiave": 1}' };

function read(json: Json, type: ColumnType): Value {
  if (json === null) return null;
  const isObject = typeof json === 'object' && !Array.isArray(json);
  switch (type.kind) {
    case 'array':
      if (!Array.isArray(json)) throw new Error('serve un elenco tra parentesi quadre');
      return json.map((item) => read(item, type.element));
    case 'struct': {
      if (!isObject) throw new Error('servono i campi tra parentesi graffe');
      const unknown = Object.keys(json).find((key) => !type.fields.some((field) => field.name === key));
      if (unknown !== undefined) throw new Error(`il campo ${unknown} non c'è`);
      return type.fields.map((field) => read(Object.hasOwn(json, field.name) ? json[field.name]! : null, field.type));
    }
    case 'map': {
      const entries = Array.isArray(json) ? json : isObject ? Object.entries(json) : null;
      if (!entries?.every((entry) => Array.isArray(entry) && entry.length === 2)) throw new Error('servono chiavi e valori tra parentesi graffe');
      const values = (entries as Json[][]).map(([key, item]) => [read(key!, type.key), read(item!, type.value)]);
      const keys = values.map(([key]) => JSON.stringify(key));
      if (keys.includes('null')) throw new Error('una chiave non può essere null');
      if (new Set(keys).size < keys.length) throw new Error('una chiave compare due volte');
      return values;
    }
    default: {
      if (typeof json !== 'string') throw new Error(`«${JSON.stringify(json)}» non è un valore semplice`);
      const parsed = parseValue(type, json);
      if (!parsed.ok) throw new Error(parsed.problem);
      return parsed.value;
    }
  }
}
