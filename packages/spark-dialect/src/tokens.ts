export type TokenKind = 'word' | 'quoted' | 'string' | 'symbol';

export interface Token {
  kind: TokenKind;
  /** Testo così com'è nel sorgente. */
  text: string;
  /** Valore senza apici, per stringhe e identificatori. */
  value: string;
  start: number;
  end: number;
}

const PATTERN =
  /(--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:\\[\s\S]|[^'\\])*(?:'|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$))|(`(?:``|[^`])*(?:`|$))|([\p{L}\p{N}_]+)|(\|>|\S)/gu;

const unescape = (text: string) => text.replace(/\\([\s\S])/g, (_, c: string) => ({ n: '\n', t: '\t', r: '\r' })[c] ?? c);

/** Divide lo Spark SQL in token, scartando spazi e commenti. */
export function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  for (const match of sql.matchAll(PATTERN)) {
    const [text, comment, string, quoted, word] = match;
    if (comment !== undefined) continue;
    const position = { text, start: match.index, end: match.index + text.length };
    if (string !== undefined) tokens.push({ ...position, kind: 'string', value: unescape(text.slice(1, -1)) });
    else if (quoted !== undefined) tokens.push({ ...position, kind: 'quoted', value: text.slice(1, -1).replaceAll('``', '`') });
    else tokens.push({ ...position, kind: word !== undefined ? 'word' : 'symbol', value: text });
  }
  return tokens;
}

/** Vero se il token è la parola chiave indicata (in maiuscolo). */
export const isWord = (token: Token | undefined, ...words: string[]): boolean =>
  token?.kind === 'word' && words.includes(token.text.toUpperCase());

export const isSymbol = (token: Token | undefined, symbol: string): boolean =>
  token?.kind === 'symbol' && token.text === symbol;

export function lineAt(sql: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) if (sql[i] === '\n') line++;
  return line;
}

/** Posizione di un commento `/*` mai chiuso: nasconderebbe tutto il resto dello script. */
export function findUnclosedComment(sql: string): number | null {
  for (const match of sql.matchAll(PATTERN)) {
    const comment = match[1];
    if (comment?.startsWith('/*') && (comment.length < 4 || !comment.endsWith('*/'))) return match.index;
  }
  return null;
}
