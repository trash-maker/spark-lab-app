import { typeName, type Column, type ColumnType, type SimpleKind } from './columns';

export type SchemaResult = { ok: true; columns: Column[] } | { ok: false; problem: string };
export type TypeResult = { ok: true; type: ColumnType } | { ok: false; problem: string };

/** I tipi semplici, con gli altri nomi che Spark accetta. */
const SIMPLE: Record<string, SimpleKind> = {
  string: 'string', boolean: 'boolean', tinyint: 'tinyint', byte: 'tinyint', smallint: 'smallint', short: 'smallint',
  int: 'int', integer: 'int', bigint: 'bigint', long: 'bigint', float: 'float', real: 'float', double: 'double',
  binary: 'binary', date: 'date', timestamp: 'timestamp', timestamp_ltz: 'timestamp', timestamp_ntz: 'timestamp_ntz',
};

export const SIMPLE_KINDS: readonly SimpleKind[] = [...new Set(Object.values(SIMPLE))];

const MAX_PRECISION = 38;

/** Legge uno schema scritto come in Spark: `id BIGINT, prezzo DECIMAL(9,2), etichette ARRAY<STRING>`. */
export function parseSchema(text: string): SchemaResult {
  try {
    const reader = new SchemaReader(text);
    const columns = reader.atEnd() ? [] : reader.columns(false);
    reader.finish();
    return { ok: true, columns };
  } catch (error) {
    return { ok: false, problem: error instanceof Error ? error.message : String(error) };
  }
}

export function parseType(text: string): TypeResult {
  try {
    const reader = new SchemaReader(text);
    const type = reader.type();
    reader.finish();
    return { ok: true, type };
  } catch (error) {
    return { ok: false, problem: error instanceof Error ? error.message : String(error) };
  }
}

const quoteName = (name: string) => (/^[A-Za-z_]\w*$/.test(name) ? name : `\`${name.replaceAll('`', '``')}\``);

function typeText(type: ColumnType): string {
  switch (type.kind) {
    case 'array':
      return `ARRAY<${typeText(type.element)}>`;
    case 'map':
      return `MAP<${typeText(type.key)}, ${typeText(type.value)}>`;
    case 'struct':
      return `STRUCT<${type.fields.map((field) => `${quoteName(field.name)}: ${typeText(field.type)}`).join(', ')}>`;
    default:
      return typeName(type).toUpperCase();
  }
}

/** Il contrario di `parseSchema`, una colonna per riga. */
export const schemaText = (columns: readonly Column[]): string => columns.map(({ name, type }) => `${quoteName(name)} ${typeText(type)}`).join(',\n');

class SchemaReader {
  private readonly tokens: string[];
  private position = 0;

  constructor(text: string) {
    this.tokens = [...text.matchAll(/`(?:[^`]|``)*`|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|[\p{L}\p{N}_]+|\S/gu)].map(([token]) => token);
  }

  atEnd(): boolean {
    return this.position >= this.tokens.length;
  }

  finish() {
    if (!this.atEnd()) this.unexpected();
  }

  columns(nested: boolean): Column[] {
    const columns: Column[] = [];
    do {
      const name = this.name();
      // Dentro STRUCT i due punti sono facoltativi; fuori si accettano lo stesso.
      this.take(':');
      const type = this.type();
      if (this.take('NOT') && !this.take('NULL')) this.unexpected();
      if (this.take('COMMENT')) this.position += 1;
      columns.push({ name, type });
    } while (this.take(','));
    if (nested && !this.take('>')) this.unexpected();
    return columns;
  }

  type(): ColumnType {
    const word = this.tokens[this.position]?.toLowerCase();
    if (word === undefined) throw new Error('manca un tipo alla fine');
    this.position += 1;
    if (word === 'array') {
      this.expect('<');
      const element = this.type();
      this.expect('>');
      return { kind: 'array', element };
    }
    if (word === 'map') {
      this.expect('<');
      const key = this.type();
      this.expect(',');
      const value = this.type();
      this.expect('>');
      if (key.kind === 'map') throw new Error('la chiave di una map non può essere una map');
      return { kind: 'map', key, value };
    }
    if (word === 'struct') {
      this.expect('<');
      return { kind: 'struct', fields: this.columns(true) };
    }
    if (['decimal', 'dec', 'numeric'].includes(word)) {
      if (!this.take('(')) return { kind: 'decimal', precision: 10, scale: 0 };
      const precision = this.integer();
      const scale = this.take(',') ? this.integer() : 0;
      this.expect(')');
      if (precision < 1 || precision > MAX_PRECISION) throw new Error(`un decimal ha da 1 a ${MAX_PRECISION} cifre`);
      if (scale > precision) throw new Error('in un decimal i decimali non possono superare le cifre');
      return { kind: 'decimal', precision, scale };
    }
    if (word === 'varchar' || word === 'char') {
      this.expect('(');
      this.integer();
      this.expect(')');
      return { kind: 'string' };
    }
    if (!Object.hasOwn(SIMPLE, word)) throw new Error(`«${this.tokens[this.position - 1]}» non è un tipo`);
    return { kind: SIMPLE[word]! };
  }

  private name(): string {
    const token = this.tokens[this.position];
    if (token === undefined) throw new Error('manca il nome di una colonna alla fine');
    this.position += 1;
    if (token.startsWith('`') && token.length > 2) return token.slice(1, -1).replaceAll('``', '`');
    if (!/^[\p{L}\p{N}_]+$/u.test(token)) throw new Error(`«${token}» non è il nome di una colonna`);
    return token;
  }

  private integer(): number {
    const token = this.tokens[this.position] ?? '';
    if (!/^\d+$/.test(token)) this.unexpected();
    this.position += 1;
    return Number(token);
  }

  private take(text: string): boolean {
    if (this.tokens[this.position]?.toUpperCase() !== text) return false;
    this.position += 1;
    return true;
  }

  private expect(text: string) {
    if (!this.take(text)) throw new Error(this.atEnd() ? `manca «${text}» alla fine` : `serve «${text}» prima di «${this.tokens[this.position]}»`);
  }

  private unexpected(): never {
    throw new Error(this.atEnd() ? 'il testo si interrompe' : `«${this.tokens[this.position]}» non è al suo posto`);
  }
}
