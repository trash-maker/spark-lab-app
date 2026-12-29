import { isSymbol, isWord, lineAt, tokenize, type Token } from './tokens';

interface StatementBase {
  /** Riga (da 1) in cui inizia l'istruzione. */
  line: number;
  /** Posizione nello script in cui inizia l'istruzione. */
  start: number;
  sql: string;
}

/** Intervallo nello script. */
export interface TextRange {
  start: number;
  end: number;
}

/** `CREATE TEMP VIEW nome USING formato OPTIONS (…)` */
export interface SourceStatement extends StatementBase {
  kind: 'source';
  name: string;
  format: string;
  /** Chiavi in minuscolo: in Spark le opzioni non distinguono le maiuscole. */
  options: Record<string, string>;
}

/** `CREATE TEMP VIEW nome AS query`, oppure una query da sola (`name` è null). */
export interface QueryStatement extends StatementBase {
  kind: 'query';
  name: string | null;
  query: string;
  /** Riga dello script in cui inizia la query: per una vista è dopo AS. */
  queryLine: number;
  /** Tabelle e viste lette da FROM e JOIN, in minuscolo. */
  reads: string[];
  /** Dove compare per la prima volta ogni nome di `reads`. */
  readsAt: Record<string, TextRange>;
}

export interface UnsupportedStatement extends StatementBase {
  kind: 'unsupported';
  reason: string;
}

export type Statement = SourceStatement | QueryStatement | UnsupportedStatement;

const QUERY_START = ['SELECT', 'WITH', 'FROM', 'VALUES'];
const isName = (token: Token | undefined): token is Token => token?.kind === 'word' || token?.kind === 'quoted';

/** Divide lo script nelle sue istruzioni, separate da `;`. */
export function parseScript(script: string): Statement[] {
  const statements: Statement[] = [];
  let current: Token[] = [];
  const flush = () => {
    const first = current[0];
    if (first) {
      const sql = script.slice(first.start, current[current.length - 1]!.end);
      statements.push(parseStatement(current, script, { line: lineAt(script, first.start), start: first.start, sql }));
    }
    current = [];
  };
  for (const token of tokenize(script)) {
    if (isSymbol(token, ';')) flush();
    else current.push(token);
  }
  flush();
  return statements;
}

function parseStatement(tokens: Token[], script: string, base: StatementBase): Statement {
  const unsupported = (reason: string): UnsupportedStatement => ({ ...base, kind: 'unsupported', reason });
  const end = tokens[tokens.length - 1]!.end;

  if (isWord(tokens[0], ...QUERY_START) || isSymbol(tokens[0], '(')) {
    return { ...base, kind: 'query', name: null, query: base.sql, queryLine: base.line, ...findReads(tokens) };
  }
  if (!isWord(tokens[0], 'CREATE')) {
    return unsupported(`L'istruzione ${tokens[0]!.text.toUpperCase()} non è ancora supportata.`);
  }

  let i = 1;
  if (isWord(tokens[i], 'OR') && isWord(tokens[i + 1], 'REPLACE')) i += 2;
  if (isWord(tokens[i], 'GLOBAL')) return unsupported('Le viste GLOBAL non sono ancora supportate.');
  if (isWord(tokens[i], 'TEMP', 'TEMPORARY')) i++;
  if (!isWord(tokens[i], 'VIEW')) return unsupported('Per ora si possono creare solo viste: CREATE TEMP VIEW.');
  i++;
  if (isWord(tokens[i], 'IF')) i += 3; // IF NOT EXISTS

  const nameToken = tokens[i];
  if (!isName(nameToken)) return unsupported('Manca il nome della vista.');
  const name = nameToken.value;
  i++;
  if (isSymbol(tokens[i], '.')) return unsupported('Una vista temporanea non può avere un database nel nome.');
  if (isSymbol(tokens[i], '(')) return unsupported("L'elenco delle colonne dopo il nome della vista non è ancora supportato.");

  if (isWord(tokens[i], 'AS')) {
    const body = tokens.slice(i + 1);
    if (!body[0]) return unsupported('Manca la query dopo AS.');
    return { ...base, kind: 'query', name, query: script.slice(body[0].start, end), queryLine: lineAt(script, body[0].start), ...findReads(body) };
  }
  if (isWord(tokens[i], 'USING')) {
    const format = tokens[i + 1];
    if (!isName(format)) return unsupported('Manca il formato dopo USING.');
    const options = parseOptions(tokens.slice(i + 2));
    if (!options) return unsupported("Opzioni non valide: usa OPTIONS (chiave 'valore', …).");
    return { ...base, kind: 'source', name, format: format.value.toLowerCase(), options };
  }
  return unsupported('Dopo il nome della vista serve AS oppure USING.');
}

/** `OPTIONS (path 'x', header true, 'sep' = ';')`; null se la sintassi non è valida. */
function parseOptions(tokens: Token[]): Record<string, string> | null {
  if (tokens.length === 0) return {};
  if (!isWord(tokens[0], 'OPTIONS') || !isSymbol(tokens[1], '(') || !isSymbol(tokens[tokens.length - 1], ')')) return null;
  const body = tokens.slice(2, -1);
  const options: Record<string, string> = {};
  let i = 0;
  while (i < body.length) {
    let key = '';
    while (body[i] && body[i]!.kind !== 'symbol') {
      key += body[i]!.value;
      i++;
      if (!isSymbol(body[i], '.')) break;
      key += '.';
      i++;
    }
    if (isSymbol(body[i], '=')) i++;
    const value = body[i];
    if (!key || !value || value.kind === 'symbol') return null;
    options[key.toLowerCase()] = value.value;
    i++;
    if (i < body.length) {
      if (!isSymbol(body[i], ',')) return null;
      i++;
    }
  }
  return options;
}

/** Nomi letti da una query: quelli dopo FROM e JOIN, anche separati da virgola, esclusi i CTE. */
function findReads(tokens: Token[]): Pick<QueryStatement, 'reads' | 'readsAt'> {
  const ctes = new Set<string>();
  if (isWord(tokens[0], 'WITH')) {
    tokens.forEach((token, i) => {
      if (!isName(token)) return;
      const isCte = isWord(tokens[i - 1], 'WITH', 'RECURSIVE') || isSymbol(tokens[i - 1], ',') || isSymbol(tokens[i - 1], ')');
      if (isCte && ((isWord(tokens[i + 1], 'AS') && isSymbol(tokens[i + 2], '(')) || (isSymbol(tokens[i + 1], '(') && isWord(tokens[i - 1], 'WITH', 'RECURSIVE')))) {
        ctes.add(token.value.toLowerCase());
      }
    });
  }

  const reads = new Map<string, TextRange>();
  // Per ogni livello di parentesi: siamo dentro un elenco FROM?
  const inFrom: boolean[] = [false];
  const functions: boolean[] = [false];
  tokens.forEach((token, i) => {
    const level = inFrom.length - 1;
    const previous = tokens[i - 1];
    if (isSymbol(token, '(')) {
      inFrom.push(false);
      functions.push(isName(previous) && !isWord(previous, 'FROM', 'JOIN', 'IN', 'AS', 'EXISTS', 'ON', 'WHERE', 'AND', 'OR', 'NOT', 'SELECT', 'UNION', 'ALL'));
    } else if (isSymbol(token, ')')) {
      if (level > 0) {
        inFrom.pop();
        functions.pop();
      }
    } else if (isWord(token, 'FROM', 'JOIN')) {
      // extract(year FROM data), trim(x FROM y): non è una tabella.
      if (!(token.text.toUpperCase() === 'FROM' && functions[level])) inFrom[level] = true;
    } else if (isWord(token, 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'QUALIFY', 'UNION', 'EXCEPT', 'INTERSECT', 'LATERAL', 'SELECT', 'ON', 'LIMIT', 'WINDOW') || isSymbol(token, '|>')) {
      inFrom[level] = false;
    }
    if (inFrom[level] && isName(token) && (isWord(previous, 'FROM', 'JOIN') || isSymbol(previous, ',')) && !isSymbol(tokens[i + 1], '(')) {
      const name = token.value.toLowerCase();
      if (!reads.has(name) && !ctes.has(name)) reads.set(name, { start: token.start, end: token.end });
    }
  });
  return { reads: [...reads.keys()], readsAt: Object.fromEntries(reads) };
}

const optionText = (key: string, value: string) => {
  const quoted = (text: string) => `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('\t', '\\t').replaceAll('\n', '\\n')}'`;
  return `${/^[A-Za-z_]\w*$/.test(key) ? key : quoted(key)} ${quoted(value)}`;
};

/** Le opzioni come si scrivono dentro `OPTIONS (…)`. */
export const writeOptions = (options: Readonly<Record<string, string>>): string[] => Object.entries(options).map(([key, value]) => optionText(key, value));

/** Lo script con altre opzioni in fondo a quelle di una lettura, impaginate come le precedenti. */
export function addOptions(script: string, { start, sql }: SourceStatement, options: Readonly<Record<string, string>>): string {
  const written = writeOptions(options);
  if (written.length === 0) return script;
  const tokens = tokenize(sql);
  const last = tokens[tokens.length - 1]!;
  const insert = (at: number, text: string) => script.slice(0, start + at) + text + script.slice(start + at);
  if (!isSymbol(last, ')')) return insert(last.end, ` OPTIONS (\n  ${written.join(',\n  ')})`);
  const previous = tokens[tokens.length - 2]!;
  if (isSymbol(previous, '(')) return insert(previous.end, written.join(', '));
  // Il primo token della riga dell'ultima opzione dà il rientro.
  const line = sql.lastIndexOf('\n', previous.start) + 1;
  const separator = line > 0 && !isWord(tokens.find((token) => token.start >= line), 'USING', 'OPTIONS') ? `,\n${/^\s*/.exec(sql.slice(line))![0]}` : ', ';
  return insert(previous.end, written.map((option) => separator + option).join(''));
}
