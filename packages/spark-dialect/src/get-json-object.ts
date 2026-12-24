/*
 * get_json_object di Spark. Legge il JSON un elemento alla volta, come Spark: quello che viene dopo il punto in cui
 * la ricerca si ferma non conta, nemmeno se è scritto male.
 */

type Step = { kind: 'key' | 'subscript' | 'wildcard' } | { kind: 'name'; name: string } | { kind: 'index'; index: number };

const KEY: Step = { kind: 'key' };
const SUBSCRIPT: Step = { kind: 'subscript' };
const WILDCARD: Step = { kind: 'wildcard' };

/** Spark salta gli spazi (solo quelli ASCII) prima di un nome, ma non dopo. */
const PATTERNS = {
  wildcard: /[ \t-\r]*(?:\.\*|\['\*'\])/y,
  name: /\.[ \t-\r]*([^.[ \t-\r][^.[]*)/y,
  quotedName: /[ \t-\r]*\['[ \t-\r]*([^' \t-\r][^']*)'\]/y,
  everyItem: /\[\*\]/y,
  item: /\[[ \t-\r]*(\d+)\]/y,
};

/** I passi di un percorso come $.a['b'][0][*], oppure null se Spark non lo riconosce. */
function parsePath(path: string): Step[] | null {
  if (!path.startsWith('$')) return null;
  const steps: Step[] = [];
  let at = 1;
  const take = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = at;
    const match = pattern.exec(path);
    if (match) at = pattern.lastIndex;
    return match;
  };
  while (at < path.length) {
    if (take(PATTERNS.wildcard)) {
      // Senza il passo "key" davanti, Spark non trova mai niente: succede davvero.
      steps.push(WILDCARD);
      continue;
    }
    const name = take(PATTERNS.name) ?? take(PATTERNS.quotedName);
    if (name) {
      steps.push(KEY, { kind: 'name', name: name[1]! });
      continue;
    }
    if (take(PATTERNS.everyItem)) {
      steps.push(SUBSCRIPT, WILDCARD);
      continue;
    }
    const index = take(PATTERNS.item);
    if (index) {
      steps.push(SUBSCRIPT, { kind: 'index', index: Number(index[1]) });
      continue;
    }
    return /^[ \t-\r]*$/.test(path.slice(at)) ? steps : null;
  }
  return steps;
}

class JsonError extends Error {}

type Token =
  | { kind: '{' | '}' | '[' | ']' }
  | { kind: 'field'; name: string }
  | { kind: 'string'; value: string }
  /** Numeri, true, false e null, già nella forma in cui si riscrivono. */
  | { kind: 'literal'; text: string };

const ESCAPES: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\', '/': '/', "'": "'" };

const SPACES = new Set([0x20, 0x09, 0x0a, 0x0d]);

/** I caratteri che si copiano così come sono, tra due escape. */
const PLAIN = { '"': /[^"\\]+/y, "'": /[^'\\]+/y };

const LITERAL = /(?:true|false|null)(?![\p{L}\p{N}_$])|(-?(?:0|[1-9]\d*))(\.\d+)?([eE][+-]?\d+)?/uy;

/** Lettore di JSON a passi. Accetta anche gli apici singoli e i caratteri di controllo nei testi, come Spark. */
class Reader {
  current: Token | null = null;
  private at = 0;
  private readonly open: { kind: '{' | '['; isEmpty: boolean }[] = [];

  constructor(private readonly text: string) {
    this.next();
  }

  next(): Token | null {
    this.current = this.read();
    return this.current;
  }

  /** Dall'apertura di un oggetto o di un array passa alla sua chiusura. */
  skipChildren(): void {
    if (this.current?.kind !== '{' && this.current?.kind !== '[') return;
    for (let depth = 1; depth > 0; ) {
      const { kind } = this.next()!;
      if (kind === '{' || kind === '[') depth += 1;
      else if (kind === '}' || kind === ']') depth -= 1;
    }
  }

  private read(): Token | null {
    const parent = this.open.at(-1);
    this.skipSpace();
    if (this.at >= this.text.length) {
      if (parent) throw new JsonError();
      return null;
    }
    // Dopo il nome di un campo viene il suo valore.
    if (this.current?.kind === 'field') return this.readValue();
    if (!parent) return this.readValue();
    if (this.text[this.at] === (parent.kind === '{' ? '}' : ']')) {
      this.at += 1;
      this.open.pop();
      return { kind: parent.kind === '{' ? '}' : ']' };
    }
    if (!parent.isEmpty) this.expect(',');
    parent.isEmpty = false;
    if (parent.kind === '[') return this.readValue();
    const name = this.readString();
    this.expect(':');
    return { kind: 'field', name };
  }

  private skipSpace(): void {
    while (SPACES.has(this.text.charCodeAt(this.at))) this.at += 1;
  }

  private expect(char: string): void {
    this.skipSpace();
    if (this.text[this.at] !== char) throw new JsonError();
    this.at += 1;
    this.skipSpace();
  }

  private readValue(): Token {
    const char = this.text[this.at];
    if (char === '{' || char === '[') {
      this.at += 1;
      this.open.push({ kind: char, isEmpty: true });
      return { kind: char };
    }
    if (char === '"' || char === "'") return { kind: 'string', value: this.readString() };
    LITERAL.lastIndex = this.at;
    const match = LITERAL.exec(this.text);
    if (!match) throw new JsonError();
    this.at = LITERAL.lastIndex;
    if (match[1] === undefined) return { kind: 'literal', text: match[0] };
    // Un numero deve finire: 12abc non è valido. Fuori da oggetti e array può seguirlo solo uno spazio.
    if (!(this.open.length > 0 ? /[\s,\]}]|^$/ : /\s|^$/).test(this.text[this.at] ?? '')) throw new JsonError();
    const isWhole = match[2] === undefined && match[3] === undefined;
    return { kind: 'literal', text: isWhole ? String(BigInt(match[0])) : javaDouble(Number(match[0])) };
  }

  private readString(): string {
    const quote = this.text[this.at];
    if (quote !== '"' && quote !== "'") throw new JsonError();
    const plain = PLAIN[quote];
    let value = '';
    for (this.at += 1; this.text[this.at] !== quote; ) {
      plain.lastIndex = this.at;
      const run = plain.exec(this.text)?.[0];
      if (run) {
        value += run;
        this.at += run.length;
        continue;
      }
      if (this.text[this.at++] !== '\\') throw new JsonError();
      const escape = this.text[this.at++] ?? '';
      if (escape === 'u') {
        const code = this.text.slice(this.at, this.at + 4);
        if (!/^[\da-f]{4}$/i.test(code)) throw new JsonError();
        value += String.fromCharCode(Number.parseInt(code, 16));
        this.at += 4;
      } else if (escape in ESCAPES) value += ESCAPES[escape];
      else throw new JsonError();
    }
    this.at += 1;
    return value;
  }
}

/** Un numero con la virgola come lo scrive Java: 1.0, 1.0E10. */
function javaDouble(value: number): string {
  if (!Number.isFinite(value)) return `"${value > 0 ? '' : '-'}Infinity"`;
  if (value === 0) return Object.is(value, -0) ? '-0.0' : '0.0';
  const size = Math.abs(value);
  if (size >= 1e-3 && size < 1e7) return Number.isInteger(value) ? `${value}.0` : String(value);
  const [digits, exponent] = value.toExponential().split('e') as [string, string];
  return `${digits.includes('.') ? digits : `${digits}.0`}E${Number(exponent)}`;
}

/** Scrive i risultati mettendo le virgole negli array e uno spazio tra i valori fuori. */
class Writer {
  text = '';
  private readonly counts = [0];

  /** `escapeAll`: i caratteri oltre U+FFFF, come le emoji, diventano due \uXXXX. */
  constructor(readonly escapeAll: boolean) {}

  value(text: string): void {
    this.separate();
    this.text += text;
  }

  raw(text: string): void {
    this.text += text;
  }

  startArray(): void {
    this.separate();
    this.text += '[';
    this.counts.push(0);
  }

  endArray(): void {
    this.text += ']';
    this.counts.pop();
  }

  private separate(): void {
    const last = this.counts.length - 1;
    if (this.counts[last]! > 0) this.text += last === 0 ? ' ' : ',';
    this.counts[last]! += 1;
  }
}

const SHORT_ESCAPES: Record<string, string> = { '\b': '\\b', '\t': '\\t', '\n': '\\n', '\f': '\\f', '\r': '\\r', '"': '\\"', '\\': '\\\\' };

const quote = (text: string, escapeAll: boolean) =>
  `"${text.replace(escapeAll ? /[\0-\x1f"\\\ud800-\udfff]/g : /[\0-\x1f"\\]/g, (unit) => SHORT_ESCAPES[unit] ?? escapeUnit(unit))}"`;

const escapeUnit = (unit: string) => `\\u${unit.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;

/** Riscrive il valore su cui si trova il lettore, senza spazi. */
function copy(reader: Reader, escapeAll: boolean): string {
  const token = reader.current;
  if (token === null) throw new JsonError();
  if (token.kind === 'string') return quote(token.value, escapeAll);
  if (token.kind === 'literal') return token.text;
  const items: string[] = [];
  if (token.kind === '[') {
    while (reader.next()!.kind !== ']') items.push(copy(reader, escapeAll));
    return `[${items.join(',')}]`;
  }
  for (let field = reader.next()!; field.kind === 'field'; field = reader.next()!) {
    reader.next();
    items.push(`${quote(field.name, escapeAll)}:${copy(reader, escapeAll)}`);
  }
  return `{${items.join(',')}}`;
}

/** Come scrivere un testo trovato: da solo va senza virgolette, dentro un array con. */
type Style = 'raw' | 'quoted' | 'flat';

/** Le regole di Spark (ereditate da Hive), nello stesso ordine. Dice se ha trovato qualcosa. */
function search(reader: Reader, writer: Writer, style: Style, path: readonly Step[]): boolean {
  const token = reader.current;
  const kind = token?.kind;
  const [first, second, third, fourth] = path;

  if (!first) {
    if (token?.kind === 'string' && style === 'raw') {
      writer.raw(token.value);
      return true;
    }
    if (kind === '[' && style === 'flat') return searchItems(reader, writer, style, path) > 0;
    writer.value(copy(reader, writer.escapeAll));
    return true;
  }

  if (kind === '{' && first.kind === 'key') {
    let isFound = false;
    while (reader.next()!.kind !== '}') {
      if (isFound) reader.skipChildren();
      else isFound = search(reader, writer, style, path.slice(1));
    }
    return isFound;
  }

  if (kind === '[' && first.kind === 'subscript' && second?.kind === 'wildcard') {
    const isDouble = third?.kind === 'subscript' && fourth?.kind === 'wildcard';
    if (isDouble || style === 'quoted') {
      writer.startArray();
      const found = isDouble ? searchItems(reader, writer, 'flat', path.slice(4)) : searchItems(reader, writer, 'quoted', path.slice(2));
      writer.endArray();
      return found > 0;
    }
    // Un solo risultato resta senza parentesi quadre. Spark qui passa da un testo intermedio, che lascia le emoji come sono.
    const items = new Writer(false);
    items.startArray();
    const found = searchItems(reader, items, style === 'raw' ? 'quoted' : 'flat', path.slice(2));
    items.endArray();
    if (found > 1) writer.value(items.text);
    else if (found === 1) writer.value(items.text.slice(1, -1));
    return found > 0;
  }

  if (kind === '[' && first.kind === 'subscript' && second?.kind === 'index') {
    reader.next();
    for (let left = second.index; left > 0 && reader.current!.kind !== ']'; left--) {
      reader.skipChildren();
      reader.next();
    }
    if (reader.current!.kind === ']') return false;
    const isMany = third?.kind === 'subscript' && fourth?.kind === 'wildcard';
    const isFound = search(reader, writer, isMany ? 'quoted' : style, path.slice(2));
    while (reader.next()!.kind !== ']') reader.skipChildren();
    return isFound;
  }

  if (token?.kind === 'field' && first.kind === 'name' && token.name === first.name) {
    const value = reader.next()!;
    return !(value.kind === 'literal' && value.text === 'null') && search(reader, writer, style, path.slice(1));
  }

  reader.skipChildren();
  return false;
}

/** Cerca in ogni elemento dell'array e conta quelli in cui ha trovato qualcosa. */
function searchItems(reader: Reader, writer: Writer, style: Style, path: readonly Step[]): number {
  let found = 0;
  while (reader.next()!.kind !== ']') if (search(reader, writer, style, path)) found += 1;
  return found;
}

/** Il percorso è quasi sempre lo stesso per tutte le righe. */
let lastPath: { text: string; steps: Step[] | null } | null = null;

export function getJsonObject(json: string, path: string): string | null {
  if (lastPath?.text !== path) lastPath = { text: path, steps: parsePath(path) };
  if (!lastPath.steps) return null;
  try {
    // Mezza emoji da sola non è un testo valido: Spark dà null.
    const writer = new Writer(true);
    return search(new Reader(json), writer, 'raw', lastPath.steps) && !/\p{Surrogate}/u.test(writer.text) ? writer.text : null;
  } catch (error) {
    if (error instanceof JsonError) return null;
    throw error;
  }
}
