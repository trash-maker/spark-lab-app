"""Rigenera i parser JavaScript dalla grammatica ufficiale di Spark.

Servono Java 11 o successivo e curl. Scarica da GitHub e Maven Central i .g4 di ogni versione e ANTLR,
riscrive in JavaScript le poche azioni Java della grammatica e genera <versione>/*.js:

    python generate.py [antlr-complete.jar]

Maven Central limita i download ripetuti: con il percorso di un ANTLR già scaricato non lo riscarica.
"""

import re
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).parent
VERSIONS = ["3.5.3", "4.3.0"]
# Deve coincidere con la versione del pacchetto npm antlr4.
ANTLR = "4.13.2"
ANTLR_URL = f"https://repo1.maven.org/maven2/org/antlr/antlr4/{ANTLR}/antlr4-{ANTLR}-complete.jar"
GRAMMAR_URL = "https://raw.githubusercontent.com/apache/spark/v{}/sql/api/src/main/antlr4/org/apache/spark/sql/catalyst/parser/{}.g4"

# Traduzione dei blocchi @members, che in JavaScript finiscono nel costruttore: valori predefiniti e metodi sono quelli di Spark.
LEXER_MEMBERS = """
  this.has_unclosed_bracketed_comment = false;
  this.tags = [];
  this.complex_type_level_counter = 0;
  this.isValidDecimal = () => {
    const next = this._input.LA(1);
    return !((next >= 65 && next <= 90) || (next >= 48 && next <= 57) || next === 95);
  };
  this.isHint = () => this._input.LA(1) === 43;
  this.markUnclosedComment = () => { this.has_unclosed_bracketed_comment = true; };
  this.incComplexTypeLevelCounter = () => { this.complex_type_level_counter++; };
  this.decComplexTypeLevelCounter = () => { if (this.complex_type_level_counter > 0) this.complex_type_level_counter--; };
  this.isShiftRightOperator = () => this.complex_type_level_counter === 0;
"""
FLAGS = {
    "legacy_setops_precedence_enabled": "false",
    "legacy_exponent_literal_as_decimal_enabled": "false",
    "SQL_standard_keyword_behavior": "false",
    "double_quoted_identifiers": "false",
    "parameter_substitution_enabled": "true",
    "legacy_identifier_clause_only": "false",
    "single_character_pipe_operator_enabled": "true",
}
METHODS = ["isValidDecimal", "isHint", "markUnclosedComment", "incComplexTypeLevelCounter", "isShiftRightOperator", "isOperatorPipeStart"]


def download(url):
    return subprocess.run(["curl", "-sSfL", url], check=True, capture_output=True).stdout


def members(java, name):
    if name == "SqlBaseLexer":
        return LEXER_MEMBERS
    known = set(re.findall(r"public boolean (\w+) = ", java))
    if known - FLAGS.keys():
        raise SystemExit(f"Opzioni della grammatica da aggiungere a FLAGS: {known - FLAGS.keys()}")
    body = "".join(f"  this.{flag} = {value};\n" for flag, value in FLAGS.items())
    if "isOperatorPipeStart" in java:
        tokens = re.findall(r"la == (\w+)", java)
        body += "  this.isOperatorPipeStart = () => this.single_character_pipe_operator_enabled && ["
        body += ", ".join(f"SqlBaseParser.{token}" for token in tokens)
        body += "].includes(this._input.LA(2));\n"
    return "\n" + body


def to_javascript(grammar, name):
    java = re.search(r"^@members \{\n(.*?)^\}", grammar, re.S | re.M)
    grammar = grammar[: java.start()] + "\0" + grammar[java.end() :]
    grammar = grammar.replace("((SqlBaseLexer) getTokenStream().getTokenSource()).", "this._input.tokenSource.")
    grammar = grammar.replace("getText().equals(tags.peek())", "this.text === this.tags.at(-1)").replace("tags.pop()", "this.tags.pop()")
    grammar = grammar.replace("this.this.", "this.").replace("tags.push(getText())", "this.tags.push(this.text)")
    for method in METHODS + ["(?<!\\.)decComplexTypeLevelCounter"]:
        grammar = re.sub(rf"([{{!])({method}\(\))", r"\1this.\2", grammar)
    for flag in FLAGS:
        grammar = re.sub(rf"\{{(!?){flag}\}}\?", rf"{{\1this.{flag}}}?", grammar)
    # L'intestazione contiene solo import Java.
    grammar = re.sub(r"^@header \{\n.*?^\}", "", grammar, flags=re.S | re.M)
    return grammar.replace("\0", "@members {" + members(java[1], name) + "}")


with tempfile.TemporaryDirectory() as folder:
    jar = Path(folder) / "antlr.jar"
    jar.write_bytes(Path(sys.argv[1]).read_bytes() if len(sys.argv) > 1 else download(ANTLR_URL))
    for version in VERSIONS:
        source = Path(folder) / version
        source.mkdir()
        for name in ("SqlBaseLexer", "SqlBaseParser"):
            grammar = download(GRAMMAR_URL.format(version, name)).decode()
            (source / f"{name}.g4").write_text(to_javascript(grammar, name), encoding="utf-8")
        target = HERE / version
        target.mkdir(exist_ok=True)
        for name in ("SqlBaseLexer", "SqlBaseParser"):
            subprocess.run(
                ["java", "-jar", jar, "-Dlanguage=JavaScript", "-no-listener", "-no-visitor", "-o", target, f"{name}.g4"],
                cwd=source,
                check=True,
            )
        for extra in [*target.glob("*.interp"), *target.glob("*.tokens")]:
            extra.unlink()
        for file in target.glob("*.js"):
            text = file.read_text(encoding="utf-8")
            header = f"// Generato con ANTLR {ANTLR} dalla grammatica di Apache Spark {version} (Apache License 2.0). Non modificare: vedi generate.py.\n"
            file.with_suffix(".d.ts").write_text(f"export {{ {file.stem} as default }} from '../types';\n", encoding="utf-8")
            file.write_text(header + text.split("\n", 1)[1], encoding="utf-8")
