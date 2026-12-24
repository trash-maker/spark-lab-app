import { findUnclosedComment, isSymbol, isWord, lineAt, tokenize, type Token } from './tokens';

export const SPARK_VERSIONS = ['3.5.3', '4.3.0'] as const;
export type SparkVersion = (typeof SPARK_VERSIONS)[number];

/** Valore predefinito di `spark.sql.ansi.enabled`. */
export const ANSI_BY_DEFAULT: Record<SparkVersion, boolean> = { '3.5.3': false, '4.3.0': true };

export interface SyntaxIssue {
  line: number;
  /** Intervallo da evidenziare nello script. */
  start: number;
  end: number;
  message: string;
}

interface Feature {
  name: string;
  matches: (tokens: Token[], i: number) => boolean;
  /** Assente in Spark 3.5.3, presente in 4.3.0: verificato eseguendo le due versioni. */
  since4: boolean;
  /** Tradotta ed eseguita da Spark Lab. */
  supported: boolean;
}

const words = (...sequence: string[]) => (tokens: Token[], i: number) => sequence.every((word, k) => isWord(tokens[i + k], word));
const call = (name: string) => (tokens: Token[], i: number) => isWord(tokens[i], name) && isSymbol(tokens[i + 1], '(');

const FEATURES: Feature[] = [
  // Preceduta da un punto o seguita da una virgola sarebbe una colonna di nome "qualify".
  { name: 'QUALIFY', matches: (t, i) => isWord(t[i], 'QUALIFY') && i > 0 && !isSymbol(t[i - 1], '.') && !isSymbol(t[i - 1], ',') && t[i + 1] !== undefined && !/^[,;.)=<>]$/.test(t[i + 1]!.text), since4: true, supported: true },
  { name: 'La pipe |>', matches: (t, i) => isSymbol(t[i], '|>'), since4: true, supported: true },
  { name: 'WITH RECURSIVE', matches: words('WITH', 'RECURSIVE'), since4: true, supported: true },
  { name: 'SELECT * EXCEPT', matches: (t, i) => isSymbol(t[i], '*') && isWord(t[i + 1], 'EXCEPT') && isSymbol(t[i + 2], '(') && !isWord(t[i + 3], 'SELECT', 'WITH', 'FROM'), since4: true, supported: true },
  { name: 'listagg()', matches: call('LISTAGG'), since4: true, supported: true },
  { name: 'EXECUTE IMMEDIATE', matches: words('EXECUTE', 'IMMEDIATE'), since4: true, supported: false },
  { name: 'COLLATE', matches: (t, i) => isWord(t[i], 'COLLATE') && isWord(t[i + 1], 'UTF8_BINARY', 'UTF8_LCASE', 'UNICODE', 'UNICODE_CI'), since4: true, supported: false },
  { name: 'parse_json()', matches: call('PARSE_JSON'), since4: true, supported: false },
];

/** Segnala la sintassi che la versione scelta non ha, o che Spark Lab non sa ancora eseguire. */
export function checkSyntax(sql: string, version: SparkVersion): SyntaxIssue[] {
  const tokens = tokenize(sql);
  const issues: SyntaxIssue[] = [];
  const comment = findUnclosedComment(sql);
  if (comment !== null) {
    issues.push({ line: lineAt(sql, comment), start: comment, end: comment + 2, message: 'Il commento aperto con /* non viene chiuso.' });
  }
  tokens.forEach((token, i) => {
    for (const feature of FEATURES) {
      if (!feature.matches(tokens, i)) continue;
      const at = { line: lineAt(sql, token.start), start: token.start, end: token.end };
      if (feature.since4 && version === '3.5.3') {
        issues.push({ ...at, message: `${feature.name} non è disponibile in Spark 3.5.3. Funziona con Spark 4.3.0.` });
      } else if (!feature.supported) {
        issues.push({ ...at, message: `${feature.name} non è ancora supportato da Spark Lab.` });
      }
    }
  });
  return issues;
}
