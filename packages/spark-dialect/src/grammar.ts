import { BailErrorStrategy, CharStream, CommonTokenStream, DefaultErrorStrategy, ErrorListener, InputStream, type Parser, PredictionMode, Token, type ParserRuleContext, type Recognizer } from 'antlr4';
import { parseScript } from './statements';
import type { SparkVersion } from './versions';

export interface GrammarError {
  /** Intervallo nel testo analizzato. */
  start: number;
  end: number;
  message: string;
  /** Dove lo segnala Spark: dopo una parola chiave scritta male, una o due parole più avanti. */
  reportedAt: number;
}

/** Restituisce il primo errore di un'istruzione, o null se Spark la accetta. */
export type GrammarCheck = (statement: string) => GrammarError | null;

/** Parser generati dalla grammatica ufficiale di ogni versione: si scarica solo quello che serve. */
const PARSERS = {
  '3.5.3': () => Promise.all([import('../grammar/3.5.3/SqlBaseLexer.js'), import('../grammar/3.5.3/SqlBaseParser.js')]),
  '4.3.0': () => Promise.all([import('../grammar/4.3.0/SqlBaseLexer.js'), import('../grammar/4.3.0/SqlBaseParser.js')]),
} satisfies Record<SparkVersion, () => Promise<unknown>>;

/** Le parole chiave della grammatica sono in maiuscolo; il testo dei token resta quello scritto. */
class UpperCaseStream extends CharStream {
  override LA(offset: number): number {
    const code = super.LA(offset);
    if (code <= 0) return code;
    const upper = String.fromCodePoint(code).toUpperCase();
    return upper.length === 1 ? upper.charCodeAt(0) : code;
  }
}

class SyntaxFailure extends Error {
  constructor(
    readonly token: Token,
    readonly reason: string,
  ) {
    super(reason);
  }
}

const name = (token: Token) => (token.type === Token.EOF ? "la fine dell'istruzione" : `«${token.text}»`);

/** Interrompe al primo errore, come Spark, distinguendo parole mancanti e di troppo. */
class FirstErrorStrategy extends DefaultErrorStrategy {
  reportUnwantedToken(parser: Parser) {
    const token = parser.getCurrentToken();
    throw new SyntaxFailure(token, token.type === Token.EOF ? '' : `«${token.text}» non è atteso qui.`);
  }

  reportMissingToken(parser: Parser) {
    const token = parser.getCurrentToken();
    const expected = parser.getExpectedTokens().toString(parser.getLiteralNames(), parser.getSymbolicNames());
    // Con più alternative l'elenco confonde: basta il punto dell'errore.
    const missing = /^'([^']+)'$/.exec(expected)?.[1];
    throw new SyntaxFailure(token, missing ? `manca «${missing}» prima di ${name(token)}.` : '');
  }
}

class ThrowingListener extends ErrorListener<Token> {
  override syntaxError(_: Recognizer<unknown>, token: Token | number | null, _line: number, _column: number, message: string) {
    if (token instanceof Token) throw new SyntaxFailure(token, '');
    throw new Error(message);
  }
}

/** `ruleIndex` c'è a runtime ma manca dai tipi di antlr4. */
type RuleNode = ParserRuleContext & { ruleIndex: number };

const NON_ASCII = /[^\x00-\x7f]/;
const accentedName = (text: string) => `I nomi con lettere accentate o simboli vanno scritti tra apici inversi (vicino a «${text}»).`;

/** Errori che la grammatica accetta e Spark rifiuta subito dopo, costruendo la query. */
function findInvalidNode(ctx: RuleNode, rules: string[]): string | null {
  const rule = rules[ctx.ruleIndex];
  if (rule === 'errorCapturingIdentifierExtra' && ctx.getChildCount() > 0) {
    return 'Un nome con il trattino va scritto tra apici inversi: `nome-con-trattino`.';
  }
  if (rule?.endsWith('dentifier') && ctx.start === ctx.stop && !/^[`"]/.test(ctx.start.text) && NON_ASCII.test(ctx.start.text)) {
    return accentedName(ctx.start.text);
  }
  if (rule === 'predicate' && /^(NOT)?IN\(\)$/i.test(ctx.getText())) return 'IN richiede almeno un valore tra le parentesi.';
  if (rule === 'type' || rule === 'primitiveType') {
    const child = ctx.children?.[0] as RuleNode | undefined;
    if (child && rules[child.ruleIndex] === 'identifier') return `Il tipo ${ctx.start.text} non esiste in Spark.`;
  }
  if (rule === 'dataType') {
    const type = ctx.start.text.toUpperCase();
    const isBare = ctx.start === ctx.stop;
    if (isBare && /^(VARCHAR|CHAR|CHARACTER)$/.test(type)) return `${type} richiede una lunghezza, per esempio ${type}(10). In alternativa usa STRING.`;
    if (isBare && /^(ARRAY|MAP|STRUCT)$/.test(type)) return `${type} richiede il tipo degli elementi, per esempio ARRAY<INT>.`;
    if (!isBare && /^(BOOLEAN|TINYINT|BYTE|SMALLINT|SHORT|INT|INTEGER|BIGINT|LONG|FLOAT|REAL|DOUBLE|DATE|STRING|BINARY)$/.test(type) && ctx.getText().includes('(')) {
      return `Il tipo ${type} non accetta parametri.`;
    }
  }
  return null;
}

const CLAUSES = 'SELECT FROM WHERE GROUP ORDER HAVING JOIN LEFT RIGHT INNER CROSS UNION EXCEPT INTERSECT LIMIT VALUES CREATE REPLACE VIEW USING OPTIONS BETWEEN PARTITION OVER WHEN THEN ELSE DISTINCT WITH'.split(' ');

/** Vero se le parole differiscono per una lettera aggiunta, tolta, cambiata o scambiata con la vicina. */
function isTypo(word: string, keyword: string): boolean {
  if (word === keyword || Math.abs(word.length - keyword.length) > 1) return false;
  let i = 0;
  while (i < word.length && word[i] === keyword[i]) i++;
  const [a, b] = [word.slice(i), keyword.slice(i)];
  return a.slice(1) === b || a === b.slice(1) || a.slice(1) === b.slice(1) || (a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2));
}

/** Prepara il controllo per una versione di Spark. */
export async function loadGrammar(version: SparkVersion): Promise<GrammarCheck> {
  const [{ default: SqlBaseLexer }, { default: SqlBaseParser }] = await PARSERS[version]();

  return (statement) => {
    const lexer = new SqlBaseLexer(new UpperCaseStream(statement, true) as InputStream);
    const stream = new CommonTokenStream(lexer);
    const parser = new SqlBaseParser(stream);
    lexer.removeErrorListeners();
    parser.removeErrorListeners();
    parser.addErrorListener(new ThrowingListener());

    // ANTLR conta i caratteri Unicode, le stringhe JavaScript le unità UTF-16: differiscono per le emoji.
    const characters = Array.from(statement);
    const offset = (index: number) => (characters.length === statement.length ? index : characters.slice(0, index).join('').length);
    const range = (first: Token, last = first, reported = first) => ({
      start: offset(first.start),
      end: offset(last.stop + 1),
      reportedAt: offset(reported.type === Token.EOF ? characters.length : reported.start),
    });

    const describe = ({ token, reason }: SyntaxFailure): GrammarError => {
      const tokens = stream.tokens.filter((t) => t.channel === 0 && t.type !== Token.EOF);
      const at = token.type === Token.EOF ? tokens.length : tokens.findIndex((t) => t.tokenIndex === token.tokenIndex);
      // Dopo una parola chiave scritta male Spark si ferma una o due parole più avanti.
      for (const word of tokens.slice(Math.max(0, at - 2), at + 1).reverse()) {
        const keyword = word.type === SqlBaseParser.IDENTIFIER && CLAUSES.find((clause) => isTypo(word.text.toUpperCase(), clause));
        if (keyword) return { ...range(word, word, token), message: `Errore di sintassi: forse «${word.text}» doveva essere ${keyword}?` };
      }
      if (token.type === Token.EOF) {
        const last = tokens[tokens.length - 1] ?? token;
        return { ...range(last, last, token), message: reason ? `Istruzione incompleta: ${reason}` : `L'istruzione è incompleta: manca qualcosa dopo «${last.text}».` };
      }
      if (/^['"`]$/.test(token.text)) return { ...range(token), message: `Il testo aperto con ${token.text} non viene chiuso.` };
      if (NON_ASCII.test(token.text) && token.text.length === 1) return { ...range(token), message: accentedName(token.text) };
      return { ...range(token), message: reason ? `Errore di sintassi: ${reason}` : `Errore di sintassi vicino a «${token.text}».` };
    };

    let invalid: GrammarError | null = null;
    parser.addParseListener({
      enterEveryRule() {},
      visitTerminal() {},
      visitErrorNode() {},
      exitEveryRule(ctx: RuleNode) {
        const message = invalid ? null : findInvalidNode(ctx, parser.ruleNames);
        if (message) invalid = { ...range(ctx.start, ctx.stop ?? ctx.start), message };
      },
    });

    // Come Spark: prima la modalità veloce, poi quella completa se la prima non riesce.
    try {
      parser._errHandler = new BailErrorStrategy();
      parser._interp.predictionMode = PredictionMode.SLL;
      parser.singleStatement();
      return invalid;
    } catch {
      invalid = null;
    }
    try {
      parser.reset();
      parser._errHandler = new FirstErrorStrategy();
      parser._interp.predictionMode = PredictionMode.LL;
      parser.singleStatement();
      return invalid;
    } catch (error) {
      if (error instanceof SyntaxFailure) return describe(error);
      throw error;
    }
  };
}

export interface StatementError extends GrammarError {
  /** Intervallo dell'istruzione che contiene l'errore. */
  statement: { start: number; end: number };
}

/** Controlla ogni istruzione dello script; le posizioni sono relative allo script. */
export function checkScript(script: string, check: GrammarCheck): StatementError[] {
  return parseScript(script).flatMap(({ start, sql }) => {
    const error = check(sql);
    if (!error) return [];
    return [{ ...error, start: start + error.start, end: start + error.end, reportedAt: start + error.reportedAt, statement: { start, end: start + sql.length } }];
  });
}
