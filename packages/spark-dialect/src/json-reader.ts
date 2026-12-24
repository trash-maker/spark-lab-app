export class JsonError extends Error {}

export type Token =
  | { kind: '{' | '}' | '[' | ']' }
  | { kind: 'field'; name: string }
  /** Il testo si legge con `textValue()`. */
  | { kind: 'string' }
  /** Numeri, true, false e null: `text` è la forma in cui si riscrivono, `source` quella nel file. */
  | { kind: 'literal'; text: string; source: string };

export interface ReaderOptions {
  /** Accetta anche a capo e altri caratteri di controllo dentro ai testi. */
  controlCharacters?: boolean;
  /** Accetta NaN e Infinity. */
  nonNumeric?: boolean;
}

const ESCAPES: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\', '/': '/', "'": "'" };

const SPACES = new Set([0x20, 0x09, 0x0a, 0x0d]);

/** I caratteri che si copiano così come sono, tra due escape. */
const PLAIN = { '"': /[^"\\]+/y, "'": /[^'\\]+/y };

const NON_NUMERIC = /(?:NaN|[+-]INF|[+-]?Infinity)(?![\p{L}\p{N}_$])/uy;

const LITERAL = /(?:true|false|null)(?![\p{L}\p{N}_$])|(-?(?:0|[1-9]\d*))(\.\d+)?([eE][+-]?\d+)?/uy;

/** Lettore di JSON a passi. Accetta anche gli apici singoli, come Spark. */
export class Reader {
  current: Token | null = null;
  private fieldValue: Token | null = null;
  private isTextPending = false;
  private lastText = '';
  private at = 0;
  private readonly open: { kind: '{' | '['; isEmpty: boolean; name: string | null }[] = [];

  constructor(
    private readonly text: string,
    private readonly options: ReaderOptions,
  ) {
    this.next();
  }

  /** Il campo in cui si trova l'elemento corrente; dopo una chiusura, quello dell'oggetto o array appena chiuso. */
  get currentName(): string | null {
    const isOpening = this.current?.kind === '{' || this.current?.kind === '[';
    return this.open.at(isOpening ? -2 : -1)?.name ?? null;
  }

  /** Se dà errore, `current` resta com'era e la lettura può riprendere dopo il punto sbagliato: Spark lo fa. */
  next(): Token | null {
    this.current = this.read();
    return this.current;
  }

  /** Avanza, e dice se c'è ancora un elemento prima della chiusura. */
  nextUntil(end: '}' | ']'): boolean {
    const token = this.next();
    return token !== null && token.kind !== end;
  }

  /** Dall'apertura di un oggetto o di un array passa alla sua chiusura. */
  skipChildren(): void {
    if (this.current?.kind !== '{' && this.current?.kind !== '[') return;
    for (let depth = 1; depth > 0; ) {
      const kind = this.next()?.kind;
      if (!kind) return;
      if (kind === '{' || kind === '[') depth += 1;
      else if (kind === '}' || kind === ']') depth -= 1;
    }
  }

  /** Il testo dell'elemento corrente. Un testo rovinato dà errore solo qui o quando si va oltre, come in Spark. */
  textValue(): string {
    if (this.isTextPending) {
      this.isTextPending = false;
      this.lastText = this.readRest('"');
    }
    return this.lastText;
  }

  /**
   * I byte del testo corrente, scritto in base64. Come Jackson decodifica direttamente il JSON: se un gruppo di quattro
   * caratteri è troncato può mangiare le virgolette di chiusura, e allora anche i campi dopo vanno persi.
   */
  bytes(): number[] {
    if (!this.isTextPending) return decodeBase64(this.charsOf(`${this.lastText}"`));
    const bytes = decodeBase64({
      take: () => {
        const char = this.text[this.at++];
        if (char === undefined) throw new JsonError();
        return char === '\\' ? this.readEscape() : char;
      },
      putBack: () => (this.at -= 1),
    });
    this.isTextPending = false;
    return bytes;
  }

  private charsOf(text: string): Chars {
    let at = 0;
    return { take: () => text[at++] ?? '"', putBack: () => (at -= 1) };
  }

  private read(): Token | null {
    // Il valore di un campo si legge insieme al nome: se è sbagliato l'errore arriva già lì.
    if (this.current?.kind === 'field') {
      const value = this.fieldValue;
      this.fieldValue = null;
      return this.enter(value);
    }
    if (this.isTextPending) this.textValue();
    const parent = this.open.at(-1);
    this.skipSpace();
    if (this.at >= this.text.length) {
      if (parent) throw new JsonError();
      return null;
    }
    if (!parent) return this.enter(this.readValue());
    if (this.text[this.at] === (parent.kind === '{' ? '}' : ']')) {
      this.at += 1;
      this.open.pop();
      return { kind: parent.kind === '{' ? '}' : ']' };
    }
    if (!parent.isEmpty) this.expect(',');
    parent.isEmpty = false;
    if (parent.kind === '[') return this.enter(this.readValue());
    const name = this.readString();
    this.expect(':');
    parent.name = name;
    this.current = { kind: 'field', name };
    this.fieldValue = this.readValue();
    return this.current;
  }

  private enter(token: Token | null): Token | null {
    if (token?.kind === '{' || token?.kind === '[') this.open.push({ kind: token.kind, isEmpty: true, name: null });
    return token;
  }

  private skipSpace(): void {
    while (SPACES.has(this.text.charCodeAt(this.at))) this.at += 1;
  }

  private expect(char: string): void {
    this.skipSpace();
    if (this.text[this.at++] !== char) throw new JsonError();
    this.skipSpace();
  }

  private readValue(): Token {
    const char = this.text[this.at];
    if (char === '{' || char === '[') {
      this.at += 1;
      return { kind: char };
    }
    if (char === '"') {
      this.at += 1;
      this.isTextPending = true;
      return { kind: 'string' };
    }
    if (char === "'") {
      this.lastText = this.readString();
      return { kind: 'string' };
    }
    LITERAL.lastIndex = this.at;
    const match = LITERAL.exec(this.text);
    if (!match) {
      NON_NUMERIC.lastIndex = this.at;
      const special = this.options.nonNumeric ? NON_NUMERIC.exec(this.text)?.[0] : undefined;
      if (special === undefined) {
        // Si riprende dopo la parola che non si capisce.
        this.at += /^[\p{L}\p{N}_$]*/u.exec(this.text.slice(this.at, this.at + 100))![0].length || 1;
        throw new JsonError();
      }
      this.at = NON_NUMERIC.lastIndex;
      const text = special === 'NaN' ? special : `${special.startsWith('-') ? '-' : ''}Infinity`;
      return { kind: 'literal', text: `"${text}"`, source: special };
    }
    this.at = LITERAL.lastIndex;
    if (match[1] === undefined) return { kind: 'literal', text: match[0], source: match[0] };
    // Un numero solo, fuori da oggetti e array, può essere seguito solo da uno spazio.
    const after = this.text[this.at] ?? '';
    if (this.open.length === 0 && this.current === null && !/\s|^$/.test(after)) throw new JsonError();
    if (/^-?0$/.test(match[0]) && /\d/.test(after)) throw new JsonError();
    if (/[.e]/i.test(after) && after !== '') {
      this.at += 1;
      throw new JsonError();
    }
    const isWhole = match[2] === undefined && match[3] === undefined;
    return { kind: 'literal', text: isWhole ? String(BigInt(match[0])) : javaDouble(Number(match[0])), source: match[0] };
  }

  private readString(): string {
    const quote = this.text[this.at++];
    if (quote !== '"' && quote !== "'") throw new JsonError();
    return this.readRest(quote);
  }

  /** Il testo fino alle virgolette che lo chiudono. */
  private readRest(quote: '"' | "'"): string {
    const plain = PLAIN[quote];
    let value = '';
    while (this.text[this.at] !== quote) {
      plain.lastIndex = this.at;
      const run = plain.exec(this.text)?.[0];
      if (run) {
        const control = this.options.controlCharacters ? -1 : run.search(/[\0-\x1f]/);
        this.at += control < 0 ? run.length : control + 1;
        if (control >= 0) throw new JsonError();
        value += run;
      } else if (this.text[this.at++] === '\\') value += this.readEscape();
      else throw new JsonError();
    }
    this.at += 1;
    return value;
  }

  private readEscape(): string {
    const escape = this.text[this.at++] ?? '';
    if (escape !== 'u') {
      if (escape in ESCAPES) return ESCAPES[escape]!;
      throw new JsonError();
    }
    const code = this.text.slice(this.at, this.at + 4);
    if (!/^[\da-f]{4}$/i.test(code)) throw new JsonError();
    this.at += 4;
    return String.fromCharCode(Number.parseInt(code, 16));
  }
}

interface Chars {
  take: () => string;
  putBack: () => void;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64({ take, putBack }: Chars): number[] {
  const bytes: number[] = [];
  const digit = (char: string) => {
    const value = BASE64.indexOf(char);
    if (value < 0) throw new JsonError();
    return value;
  };
  for (;;) {
    let char = take();
    while (char <= ' ') char = take();
    if (char === '"') return bytes;
    let bits = (digit(char) << 6) | digit(take());
    for (const position of [2, 3]) {
      char = take();
      if (char === '=') {
        if (position === 2 && take() !== '=') throw new JsonError();
        if (position === 2) bytes.push(bits >> 4);
        else bytes.push(bits >> 10, (bits >> 2) & 255);
        break;
      }
      if (char === '"') {
        putBack();
        throw new JsonError();
      }
      bits = (bits << 6) | digit(char);
      if (position === 3) bytes.push(bits >> 16, (bits >> 8) & 255, bits & 255);
    }
  }
}

/** Un numero con la virgola come lo scrive Java: 1.0, 1.0E10. */
export function javaDouble(value: number): string {
  if (Number.isNaN(value)) return '"NaN"';
  if (!Number.isFinite(value)) return `"${value > 0 ? '' : '-'}Infinity"`;
  if (value === 0) return Object.is(value, -0) ? '-0.0' : '0.0';
  const size = Math.abs(value);
  if (size >= 1e-3 && size < 1e7) return Number.isInteger(value) ? `${value}.0` : String(value);
  const [digits, exponent] = value.toExponential().split('e') as [string, string];
  return `${digits.includes('.') ? digits : `${digits}.0`}E${Number(exponent)}`;
}

const SHORT_ESCAPES: Record<string, string> = { '\b': '\\b', '\t': '\\t', '\n': '\\n', '\f': '\\f', '\r': '\\r', '"': '\\"', '\\': '\\\\' };

export const quote = (text: string, escapeAll: boolean) =>
  `"${text.replace(escapeAll ? /[\0-\x1f"\\\ud800-\udfff]/g : /[\0-\x1f"\\]/g, (unit) => SHORT_ESCAPES[unit] ?? escapeUnit(unit))}"`;

const escapeUnit = (unit: string) => `\\u${unit.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;

/** Riscrive il valore su cui si trova il lettore, senza spazi. */
export function copy(reader: Reader, escapeAll: boolean): string {
  const token = reader.current;
  if (token === null) throw new JsonError();
  if (token.kind === 'string') return quote(reader.textValue(), escapeAll);
  if (token.kind === 'literal') return token.text;
  if (token.kind !== '[' && token.kind !== '{') throw new JsonError();
  const items: string[] = [];
  if (token.kind === '[') {
    while (reader.nextUntil(']')) items.push(copy(reader, escapeAll));
    return `[${items.join(',')}]`;
  }
  while (reader.nextUntil('}')) {
    const name = reader.currentName!;
    reader.next();
    items.push(`${quote(name, escapeAll)}:${copy(reader, escapeAll)}`);
  }
  return `{${items.join(',')}}`;
}
