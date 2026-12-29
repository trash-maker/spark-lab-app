/**
 * Lettura dei copybook COBOL. Regole, nomi e dimensioni seguono Cobrix, la libreria che legge
 * questi file in Spark: `conformance/` confronta i risultati con quelli della libreria vera.
 */

export type Usage = 'DISPLAY' | 'COMP' | 'COMP-3' | 'COMP-3U' | 'COMP-5' | 'COMP-9';

export interface TextType {
  kind: 'text';
  encoding: 'ebcdic' | 'utf16' | 'raw';
}

export interface FloatType {
  kind: 'float';
  double: boolean;
}

export interface NumberType {
  kind: 'number';
  usage: Usage;
  /** Cifre scritte nel file. */
  digits: number;
  /** Cifre dopo la virgola. */
  scale: number;
  /** Posizioni `P`: positive aggiungono zeri a destra, negative dopo la virgola. */
  scaleFactor: number;
  signed: boolean;
  signSide: 'leading' | 'trailing';
  signSeparate: boolean;
  /** La virgola occupa un byte del campo (`99.99`), invece di essere sottintesa (`99V99`). */
  explicitPoint: boolean;
  /** Cifre iniziali `Z`: gli zeri non significativi sono spazi. */
  zeroSuppressed: number;
}

export type FieldType = TextType | FloatType | NumberType;

interface FieldBase {
  name: string;
  line: number;
  level: number;
  redefines: string | null;
  /** Il campo seguente lo ridefinisce: non fa avanzare la posizione. */
  isRedefined: boolean;
  occurs: { min: number; max: number; dependingOn: string | null } | null;
  filler: boolean;
  /** Posizione nel record quando ogni OCCURS ha la dimensione massima. */
  offset: number;
  /** Byte di un elemento. */
  size: number;
  /** Byte di tutti gli elementi, o della più lunga tra le ridefinizioni. */
  totalSize: number;
}

export interface GroupField extends FieldBase {
  kind: 'group';
  children: Field[];
  /** Letto solo nei record del suo segmento. */
  segment: boolean;
}

export interface ElementaryField extends FieldBase {
  kind: 'elementary';
  picture: string;
  type: FieldType;
  /** Contatore di un OCCURS … DEPENDING ON. */
  isCounter: boolean;
}

export type Field = GroupField | ElementaryField;

export interface CopybookOptions {
  /** Colonne da saltare all'inizio e colonna in cui finisce il testo; null se il copybook è a formato libero. */
  columns: readonly [number, number] | null;
  dropGroupFillers: boolean;
  dropValueFillers: boolean;
  /** Gruppo da leggere per ogni valore del campo segmento. */
  segments: ReadonlyMap<string, string>;
}

export interface Copybook {
  /** I record di livello 01, uno dopo l'altro; oppure i campi, se il copybook non ha un livello 01. */
  roots: Field[];
  flat: boolean;
  size: number;
  hasCounters: boolean;
}

export const DEFAULT_COPYBOOK_OPTIONS: CopybookOptions = {
  columns: [6, 72],
  dropGroupFillers: false,
  dropValueFillers: true,
  segments: new Map(),
};

export class CopybookError extends Error {
  constructor(
    message: string,
    /** Riga del copybook, da 1. */
    readonly line: number | null = null,
  ) {
    super(line === null ? message : `riga ${line} del copybook: ${message}`);
  }
}

interface Token {
  text: string;
  line: number;
}

interface Sentence {
  line: number;
  tokens: Token[];
}

/** Il testo di un nome COBOL come nome di colonna. */
export const columnName = (name: string): string => name.replaceAll('-', '_').replace(/[:'"]/g, '');

const sameName = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();

/** Divide il copybook in frasi: il punto chiude una frase solo se dopo c'è uno spazio o la fine. */
function readSentences(text: string, columns: CopybookOptions['columns']): Sentence[] {
  const sentences: Sentence[] = [];
  let tokens: Token[] = [];
  const pattern = /\*.*|"(?:[^"]|"")*"|'(?:[^']|'')*'|\.(?=\s|$)|(?:[^\s.'"*]|\.(?!\s|$))+/g;
  text
    .replace(/[\t\u00a0]/g, ' ')
    .split(/\r?\n/)
    .forEach((raw, i) => {
      const line = i + 1;
      const content = columns ? raw.slice(columns[0], columns[1]) : raw;
      for (const [match] of content.matchAll(pattern)) {
        if (match.startsWith('*') || match === '\u001a') continue;
        if (match === '.') {
          if (tokens.length > 0) sentences.push({ line: tokens[0]!.line, tokens });
          tokens = [];
        } else if (!/^SKIP[123]$/i.test(match)) tokens.push({ text: match, line });
      }
    });
  if (tokens.length > 0) throw new CopybookError('manca il punto alla fine della dichiarazione', tokens[0]!.line);
  return sentences;
}

const USAGES: Record<string, Usage | 'COMP-1' | 'COMP-2'> = {
  DISPLAY: 'DISPLAY',
  BINARY: 'COMP',
  'PACKED-DECIMAL': 'COMP-3',
  COMP: 'COMP',
  'COMP-0': 'COMP',
  'COMP-1': 'COMP-1',
  'COMP-2': 'COMP-2',
  'COMP-3': 'COMP-3',
  'COMP-3U': 'COMP-3U',
  'COMP-4': 'COMP',
  'COMP-5': 'COMP-5',
  'COMP-9': 'COMP-9',
};

const usageOf = (word: string) => USAGES[word.replace(/^COMPUTATIONAL/, 'COMP')];

interface Clauses {
  redefines: string | null;
  occurs: FieldBase['occurs'];
  picture: string | null;
  usage: Usage | 'COMP-1' | 'COMP-2' | null;
  sign: { side: 'leading' | 'trailing'; separate: boolean } | null;
}

class ClauseReader {
  private position = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly line: number,
  ) {}

  private peek(): string {
    return (this.tokens[this.position]?.text ?? '').toUpperCase();
  }

  private take(...words: string[]): boolean {
    if (!words.includes(this.peek())) return false;
    this.position += 1;
    return true;
  }

  private fail(message: string): never {
    throw new CopybookError(message, this.tokens[this.position]?.line ?? this.line);
  }

  private word(what: string): string {
    const token = this.tokens[this.position];
    if (!token) this.fail(`manca ${what}`);
    this.position += 1;
    return token.text;
  }

  private integer(what: string): number {
    const text = this.word(what);
    if (!/^\d+$/.test(text)) this.fail(`${what} non è un numero: ${text}`);
    return Number(text);
  }

  private literals() {
    // I valori iniziali e le condizioni non servono per leggere i dati.
    const clause = /^(PIC|PICTURE|REDEFINES|OCCURS|USAGE|SIGN|JUST|JUSTIFIED|BLANK)$/;
    const start = this.position;
    while (this.position < this.tokens.length && !clause.test(this.peek()) && !(this.position > start && usageOf(this.peek()))) this.position += 1;
  }

  read(): Clauses {
    const clauses: Clauses = { redefines: null, occurs: null, picture: null, usage: null, sign: null };
    const seen = new Set<string>();
    const once = (name: string) => {
      if (seen.has(name)) this.fail(`${name} compare due volte`);
      seen.add(name);
    };
    while (this.position < this.tokens.length) {
      if (this.take('REDEFINES')) {
        once('REDEFINES');
        clauses.redefines = columnName(this.word('il campo da ridefinire'));
      } else if (this.take('OCCURS')) {
        once('OCCURS');
        clauses.occurs = this.occurs();
      } else if (this.take('PIC', 'PICTURE')) {
        once('PIC');
        clauses.picture = this.word('il formato dopo PIC');
      } else if (this.take('VALUE', 'VALUES')) {
        once('VALUE');
        this.literals();
      } else if (this.take('SIGN')) {
        once('SIGN');
        this.take('IS');
        const leading = this.take('LEADING');
        if (!leading && !this.take('TRAILING')) this.fail('dopo SIGN serve LEADING o TRAILING');
        clauses.sign = { side: leading ? 'leading' : 'trailing', separate: this.take('SEPARATE') };
        this.take('CHARACTER');
      } else if (this.take('JUST', 'JUSTIFIED')) this.take('RIGHT');
      else if (this.take('BLANK')) {
        this.take('WHEN');
        if (!this.take('ZERO')) this.fail('dopo BLANK WHEN serve ZERO');
      } else {
        const explicit = this.take('USAGE');
        if (explicit) this.take('IS');
        const usage = usageOf(this.peek());
        if (!usage) this.fail(explicit ? `USAGE ${this.peek()} non è gestito` : `«${this.tokens[this.position]?.text}» non è riconosciuto`);
        once('USAGE');
        const written = this.tokens[this.position]!.text;
        if (written !== written.toUpperCase()) this.fail(`${written}: Cobrix vuole le lettere maiuscole`);
        clauses.usage = usage;
        this.position += 1;
      }
    }
    return clauses;
  }

  private occurs(): NonNullable<FieldBase['occurs']> {
    const first = this.integer('il numero di ripetizioni');
    const last = this.take('TO') ? this.integer('il numero massimo di ripetizioni') : null;
    this.take('TIMES');
    let dependingOn: string | null = null;
    if (this.take('DEPENDING')) {
      this.take('ON');
      dependingOn = columnName(this.word('il campo dopo DEPENDING ON'));
    }
    if (this.take('ASCENDING', 'DESCENDING')) {
      this.take('KEY');
      this.take('IS');
      this.word('la chiave');
    }
    if (this.take('INDEXED')) {
      this.take('BY');
      let name = this.word("l'indice");
      while (name.endsWith(',') || this.peek().startsWith(',')) name = this.word("l'indice");
    }
    return { min: last === null ? 0 : first, max: last ?? first, dependingOn };
  }
}

/** Lunghezza di una parte di PIC: `9(5)99` → 7. */
function runLength(text: string | undefined): number {
  let length = 0;
  for (const [, count] of (text ?? '').matchAll(/[A-Z9](?:\((\d+)\))?/g)) length += count === undefined ? 1 : Number(count);
  return length;
}

const run = (letter: string) => `(?:${letter}(?:\\(\\d+\\))?)`;
const NUMERIC = new RegExp(
  // segno, zeri soppressi, cifre, P prima della virgola, virgola, P dopo la virgola, cifre, zeri soppressi
  `^([+-])?(S)?(${run('Z')}*)(${run('9')}*)(${run('P')}*)(?:([V.,])(${run('P')}*)(${run('9')}*)(${run('Z')}*))?([+-])?$`,
);
const LEADING_P = new RegExp(`^(S)?(${run('P')}+)(${run('9')}+)$`);

function pictureType(picture: string, fail: (message: string) => never): TextType | NumberType {
  const pic = picture;
  // Cobrix riconosce le lettere di PIC e di USAGE solo in maiuscolo.
  if (/[a-z]/.test(pic)) return fail(`PIC ${picture}: Cobrix vuole le lettere maiuscole`);
  if (/^(?:X(?:\(\d+\))?)+$/.test(pic) || /^(?:A(?:\(\d+\))?)+$/.test(pic)) return { kind: 'text', encoding: 'ebcdic' };
  if (/^(?:N(?:\(\d+\))?)+$/.test(pic)) return { kind: 'text', encoding: 'utf16' };

  const base: NumberType = {
    kind: 'number', usage: 'DISPLAY', digits: 0, scale: 0, scaleFactor: 0, signed: false,
    signSide: 'trailing', signSeparate: false, explicitPoint: false, zeroSuppressed: 0,
  };
  const leading = LEADING_P.exec(pic);
  if (leading) return { ...base, digits: runLength(leading[3]), scaleFactor: -runLength(leading[2]), signed: leading[1] === 'S' };

  const match = NUMERIC.exec(pic);
  if (!match) return fail(`PIC ${picture} non è gestito`);
  const [, before, s, z, nines, p, point, pAfter, ninesAfter, zAfter, after] = match;
  const integers = runLength(z) + runLength(nines);
  const decimals = runLength(ninesAfter) + runLength(zAfter);
  const wrong =
    integers + decimals === 0 || (before && after) || (s && z) || (s && zAfter) || (zAfter && !z) ||
    (point !== 'V' && pAfter) || ((point === '.' || point === ',') && (decimals === 0 || p)) || (p && point && decimals > 0) || (pAfter && decimals === 0);
  if (wrong) return fail(`PIC ${picture} non è gestito`);
  const sign = before ?? after;
  return {
    ...base,
    digits: integers + decimals,
    scale: decimals,
    scaleFactor: pAfter ? -runLength(pAfter) : runLength(p),
    signed: s !== undefined || sign !== undefined,
    signSide: before ? 'leading' : 'trailing',
    signSeparate: sign !== undefined,
    explicitPoint: point === '.' || point === ',',
    zeroSuppressed: runLength(z),
  };
}

function elementaryType(clauses: Clauses, parentUsage: Usage | null, fail: (message: string) => never): FieldType {
  if (clauses.usage === 'COMP-1' || clauses.usage === 'COMP-2') {
    if (clauses.picture !== null) return fail(`${clauses.usage} non vuole PIC`);
    return { kind: 'float', double: clauses.usage === 'COMP-2' };
  }
  let type = pictureType(clauses.picture!, fail);
  const usage = clauses.usage ?? parentUsage ?? 'DISPLAY';
  if (type.kind === 'text') {
    if (usage === 'COMP-3U') {
      type = {
        kind: 'number', usage, digits: textLength(clauses.picture!, type) * 2, scale: 0, scaleFactor: 0, signed: false,
        signSide: 'trailing', signSeparate: false, explicitPoint: false, zeroSuppressed: 0,
      };
    } else if (usage === 'COMP' || usage === 'COMP-9') type = { kind: 'text', encoding: 'raw' };
    else if (usage !== 'DISPLAY') return fail(`${usage} non si può usare con PIC ${clauses.picture}`);
    if (clauses.sign) return fail('SIGN vale solo per i campi numerici');
    return type;
  }
  type = { ...type, usage };
  if (clauses.sign) {
    if (type.signSeparate) return fail('SIGN non si può usare con un segno già scritto in PIC');
    type = { ...type, signed: true, signSide: clauses.sign.side, signSeparate: clauses.sign.separate };
  }
  if (usage !== 'DISPLAY' && type.signSeparate) return fail(`il segno separato non si può usare con ${usage}`);
  if (usage !== 'DISPLAY' && type.explicitPoint) return fail(`il punto in PIC ${clauses.picture} non si può usare con ${usage}`);
  if (type.scale > 18) return fail('al massimo 18 cifre decimali');
  if (type.digits > 38) return fail('al massimo 38 cifre');
  return type;
}

function textLength(picture: string, type: TextType): number {
  const length = runLength(picture);
  return type.encoding === 'utf16' || /^N/.test(picture) ? length * 2 : length;
}

function byteSize(type: FieldType, picture: string): number {
  if (type.kind === 'float') return type.double ? 8 : 4;
  if (type.kind === 'text') return textLength(picture, type);
  const { digits, usage } = type;
  switch (usage) {
    case 'DISPLAY':
      return digits + (type.signSeparate ? 1 : 0) + (type.explicitPoint ? 1 : 0);
    case 'COMP-3':
      return Math.floor(digits / 2) + 1;
    case 'COMP-3U':
      return Math.floor((digits + 1) / 2);
    default:
      if (usage === 'COMP-9' && digits <= 2) return 1;
      if (digits <= 4) return 2;
      if (digits <= 9) return 4;
      if (digits <= 18) return 8;
      return Math.ceil((Math.log2(10) * digits + 1) / 8);
  }
}

/** I campi, annidati per livello. */
function buildTree(sentences: Sentence[]): Field[] {
  const roots: Field[] = [];
  const stack: { level: number; children: Field[]; childLevel: number | null; usage: Usage | null }[] = [
    { level: 0, children: roots, childLevel: null, usage: null },
  ];
  for (const { line, tokens } of sentences) {
    const fail = (message: string): never => {
      throw new CopybookError(message, line);
    };
    const levelText = tokens[0]!.text;
    // Le condizioni di livello 88 danno un nome ai valori: non occupano posto nel record.
    if (levelText === '88') continue;
    if (levelText === '66') fail('RENAMES (livello 66) non è gestito da Cobrix');
    if (!/^(0[1-9]|[1-4]\d)$/.test(levelText)) fail(`serve un livello da 01 a 49, trovato «${levelText}»`);
    const level = Number(levelText);
    const nameText = tokens[1]?.text ?? '';
    if (!/^'?[\w:]+'?[-\w@:]*$/.test(nameText)) fail(nameText ? `«${nameText}» non è un nome valido` : 'manca il nome del campo');
    const name = columnName(nameText);
    const clauses = new ClauseReader(tokens.slice(2), line).read();

    while (level <= stack[stack.length - 1]!.level) stack.pop();
    const parent = stack[stack.length - 1]!;
    if (parent.childLevel !== null && parent.childLevel < level) {
      const previous = parent.children[parent.children.length - 1];
      fail(`${name} è dentro ${previous?.name ?? 'un campo'}, che ha un PIC e non può contenere altri campi`);
    }
    parent.childLevel = level;

    const base = {
      name, line, level, redefines: clauses.redefines, isRedefined: false, occurs: clauses.occurs,
      filler: name.toUpperCase() === 'FILLER', offset: 0, size: 0, totalSize: 0,
    };
    if (clauses.picture === null && clauses.usage !== 'COMP-1' && clauses.usage !== 'COMP-2') {
      if (clauses.sign) fail(`${name}: manca PIC`);
      const group: GroupField = { ...base, kind: 'group', children: [], segment: false };
      parent.children.push(group);
      stack.push({ level, children: group.children, childLevel: null, usage: clauses.usage === 'DISPLAY' ? null : clauses.usage });
    } else {
      const type = elementaryType(clauses, parent.usage, fail);
      const picture = clauses.picture ?? '';
      const size = byteSize(type, picture);
      if (size < 1 || size >= 100_000) fail(`PIC ${picture}: lunghezza non valida`);
      parent.children.push({ ...base, kind: 'elementary', picture, type, size, isCounter: false });
    }
  }
  return roots;
}

/** Calcola le dimensioni: le ridefinizioni di uno stesso campo occupano quanto la più lunga. */
function measure(fields: Field[]): number {
  let block: Field[] = [];
  fields.forEach((field, i) => {
    if (field.redefines === null) block = [];
    else {
      if (i === 0) throw new CopybookError('il primo campo di un gruppo non può usare REDEFINES', field.line);
      if (!block.some((other) => sameName(other.name, field.redefines!)))
        throw new CopybookError(`${field.name} ridefinisce ${field.redefines}, che non è il campo appena prima`, field.line);
      fields[i - 1]!.isRedefined = true;
    }
    if (field.kind === 'group') field.size = measure(field.children);
    field.totalSize = field.size * (field.occurs?.max ?? 1);
    block.push(field);
    if (field.redefines !== null) {
      const longest = Math.max(...block.map((other) => other.totalSize));
      for (const other of block) other.totalSize = longest;
    }
  });
  return fields.reduce((sum, field) => sum + (field.redefines === null ? field.totalSize : 0), 0);
}

function place(fields: Field[], start: number) {
  let next = start;
  let current = start;
  for (const field of fields) {
    if (field.redefines === null) {
      current = next;
      next += field.totalSize;
    }
    field.offset = current;
    if (field.kind === 'group') place(field.children, current);
  }
}

/** Collega ogni DEPENDING ON al suo contatore, che deve venire prima. */
function linkCounters(roots: Field[]): boolean {
  const before: ElementaryField[] = [];
  let found = false;
  const visit = (field: Field) => {
    if (field.occurs?.dependingOn) {
      const name = field.occurs.dependingOn;
      const counter = before.find((other) => sameName(other.name, name));
      if (!counter) throw new CopybookError(`${field.name} dipende da ${name}, che non c'è prima di lui`, field.line);
      if (counter.type.kind !== 'number' || counter.type.scale !== 0)
        throw new CopybookError(`${field.name} dipende da ${name}, che non è un intero`, field.line);
      counter.isCounter = true;
      found = true;
    }
    if (field.kind === 'group') field.children.forEach(visit);
    else before.push(field);
  };
  roots.forEach(visit);
  return found;
}

/** I gruppi FILLER con campi utili prendono un nome; quelli senza spariscono dalle colonne. */
function nameFillers(roots: Field[], { dropGroupFillers, dropValueFillers }: CopybookOptions) {
  let groups = 0;
  let values = 0;
  const visit = (fields: Field[]): { fields: Field[]; useful: boolean } => {
    const kept: Field[] = [];
    let useful = false;
    for (const field of fields) {
      if (field.kind === 'group') {
        const inner = visit(field.children);
        field.children = inner.fields;
        if (!inner.useful) field.filler = true;
        else if (field.filler && !dropGroupFillers) {
          groups += 1;
          field.name = `FILLER_${groups}`;
          field.filler = false;
        }
        // Un gruppo vuoto non occupa posto e non dà colonne.
        if (field.children.length === 0) continue;
      } else if (field.filler && !dropValueFillers) {
        values += 1;
        field.name = `FILLER_P${values}`;
        field.filler = false;
      }
      kept.push(field);
      if (!field.filler) useful = true;
    }
    return { fields: kept, useful };
  };
  const { fields, useful } = visit(roots);
  if (!useful) throw new CopybookError('il copybook non ha campi da leggere');
  return fields;
}

/** Segna i gruppi da leggere solo nel loro segmento. Come in Cobrix devono stare tutti nello stesso blocco di ridefinizioni. */
function markSegments(roots: Field[], flat: boolean, segments: ReadonlyMap<string, string>) {
  const names = [...new Set([...segments.values()].map(columnName))];
  const found = new Set<string>();
  let block: 'before' | 'inside' | 'after' = 'before';
  const visit = (fields: Field[]) => {
    for (const field of fields) {
      const candidate = names.length === 1 || field.isRedefined || field.redefines !== null;
      if (field.kind === 'group' && candidate && names.includes(field.name)) {
        if (found.has(field.name)) throw new CopybookError(`il segmento ${field.name} compare due volte`, field.line);
        if (block === 'after' || (block === 'inside' && field.redefines === null))
          throw new CopybookError(`il segmento ${field.name} non è nello stesso blocco di ridefinizioni degli altri: Cobrix ne accetta uno solo`, field.line);
        field.segment = true;
        found.add(field.name);
        block = 'inside';
        continue;
      }
      if (block === 'inside' && !(field.kind === 'group' && field.redefines !== null)) block = 'after';
      if (field.kind === 'group' && block === 'before') visit(field.children);
    }
  };
  if (flat) visit(roots);
  else for (const root of roots) if (root.kind === 'group') visit(root.children);
  const missing = names.filter((name) => !found.has(name));
  if (missing.length > 0) throw new CopybookError(`segmento non trovato tra le ridefinizioni: ${missing.join(', ')}`);
}

export function parseCopybook(text: string, options: CopybookOptions = DEFAULT_COPYBOOK_OPTIONS): Copybook {
  try {
    return parse(text, options);
  } catch (error) {
    // Una parola spezzata dal margine destro è la causa più probabile, e la meno visibile.
    const margin = options.columns?.[1] ?? 0;
    const cut = options.columns ? text.split(/\r?\n/).findIndex((line) => /^\S\S$/.test(line.slice(margin - 1, margin + 1))) : -1;
    if (cut < 0 || !(error instanceof CopybookError)) throw error;
    throw new CopybookError(`il testo supera la colonna ${margin}, e quello che c'è oltre viene ignorato`, cut + 1);
  }
}

function parse(text: string, options: CopybookOptions): Copybook {
  const tree = buildTree(readSentences(text, options.columns));
  if (tree.length === 0) throw new CopybookError('il copybook è vuoto');
  const size = measure(tree);
  place(tree, 0);
  const hasCounters = linkCounters(tree);
  const roots = nameFillers(tree, options);
  const flat = roots.some((field) => field.kind === 'elementary');
  if (options.segments.size > 0) markSegments(roots, flat, options.segments);
  return { roots, flat, size, hasCounters };
}

/** Il primo campo con quel nome, scritto anche come percorso (`TESTATA.LUNGHEZZA`). */
export function findField(copybook: Copybook, name: string): ElementaryField | null {
  const path = name.split('.').map(columnName);
  const last = path[path.length - 1]!;
  const parents = path.slice(0, -1);
  const visit = (fields: Field[], ancestors: string[]): ElementaryField | null => {
    for (const field of fields) {
      if (field.kind === 'group') {
        const inner = visit(field.children, [...ancestors, field.name]);
        if (inner) return inner;
      } else if (sameName(field.name, last)) {
        const tail = ancestors.slice(ancestors.length - parents.length);
        if (parents.every((parent, i) => sameName(parent, tail[i] ?? ''))) return field;
      }
    }
    return null;
  };
  return visit(copybook.roots, []);
}

/** Vero se il testo sembra un copybook, con o senza numeri di riga nelle prime colonne. */
export const looksLikeCopybook = (text: string): boolean =>
  /^(?:.{6})?\s*\d\d\s+[\w-]+[^\n]*\./m.test(text) && /\bPIC(TURE)?\s+[+\-SX9ANZVP]/i.test(text);
