import type { CommonTokenStream, InputStream, Lexer, Parser, ParserRuleContext } from 'antlr4';

/** La parte dei parser generati usata da src/grammar.ts. */
export declare class SqlBaseLexer extends Lexer {
  constructor(input: InputStream);
}

export declare class SqlBaseParser extends Parser {
  static readonly IDENTIFIER: number;
  constructor(input: CommonTokenStream);
  ruleNames: string[];
  singleStatement(): ParserRuleContext;
}
