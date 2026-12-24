"""Traduce una query Spark SQL nel dialetto di DuckDB. Eseguito con Pyodide."""

import json
import logging

import sqlglot
from sqlglot import exp
from sqlglot.dialects.spark import Spark

# Gli avvisi di sqlglot finirebbero nella console: gli errori veri arrivano come eccezioni.
logging.getLogger("sqlglot").setLevel(logging.CRITICAL)

INTEGER_TYPES = {exp.DType.TINYINT, exp.DType.SMALLINT, exp.DType.INT, exp.DType.BIGINT}

ZONED_TYPES = {exp.DType.TIMESTAMPTZ, exp.DType.TIMESTAMPLTZ}

TRUNC_UNITS = {"YY": "YEAR", "YYYY": "YEAR", "MM": "MONTH", "MON": "MONTH"}


def _call(name, *args):
    return exp.Anonymous(this=name, expressions=[arg.copy() for arg in args])


def _get_json_object(args):
    # sqlglot riscriverebbe il percorso nella forma di DuckDB: qui lo legge una nostra funzione, con le regole di Spark.
    if len(args) != 2:
        raise sqlglot.ParseError("[WRONG_NUM_ARGS] get_json_object() vuole due argomenti: il testo JSON e il percorso.")
    texts = [exp.cast(arg, exp.DType.TEXT) if isinstance(arg, exp.Null) else arg for arg in args]
    return exp.Anonymous(this="spark_get_json_object", expressions=texts)


Spark.Parser.FUNCTIONS["GET_JSON_OBJECT"] = _get_json_object


def _size(args):
    if len(args) != 1:
        raise sqlglot.ParseError("[WRONG_NUM_ARGS] size() vuole un argomento.")
    return exp.Anonymous(this="spark_size", expressions=args)


# A parte da array_size(), che su un array nullo dà sempre NULL.
Spark.Parser.FUNCTIONS["SIZE"] = _size


JSON_KINDS = {
    exp.DType.TEXT: "string",
    exp.DType.BOOLEAN: "boolean",
    exp.DType.TINYINT: "tinyint",
    exp.DType.SMALLINT: "smallint",
    exp.DType.INT: "int",
    exp.DType.BIGINT: "bigint",
    exp.DType.FLOAT: "float",
    exp.DType.DOUBLE: "double",
    exp.DType.BINARY: "binary",
    exp.DType.DATE: "date",
    exp.DType.TIMESTAMP: "timestamp",
    exp.DType.TIMESTAMPTZ: "timestamp",
    exp.DType.TIMESTAMPLTZ: "timestamp",
    exp.DType.TIMESTAMPNTZ: "timestamp_ntz",
}


def _from_json(args):
    if len(args) not in (2, 3):
        raise sqlglot.ParseError("[WRONG_NUM_ARGS] from_json() vuole il testo JSON, lo schema e, se servono, le opzioni.")
    return exp.FromJson(this=args[0], expression=args[1], options=args[2] if len(args) == 3 else None)


Spark.Parser.FUNCTIONS["FROM_JSON"] = _from_json


def _json_schema(text):
    """Il tipo descritto da uno schema: 'a INT, b STRING' oppure 'ARRAY<INT>'."""
    invalid = sqlglot.ParseError(f"[PARSE_SYNTAX_ERROR] Lo schema di from_json() non è valido: '{text}'. Un esempio valido è 'id INT, nome STRING'.")
    try:
        return sqlglot.parse_one(text, read="spark", into=exp.DataType)
    except sqlglot.errors.SqlglotError:
        pass
    # sqlglot accetta i due punti e una virgola in fondo anche qui, dove Spark li vuole solo dentro STRUCT<...>.
    try:
        depth = 0
        tokens = Spark().tokenize(text)
        for token in tokens:
            depth += {"<": 1, "(": 1, ">": -1, ">>": -2, ")": -1}.get(token.text, 0)
            if token.text == ":" and depth == 0:
                raise invalid
        if not tokens or tokens[-1].text == ",":
            raise invalid
        schema = sqlglot.parse_one(f"STRUCT<{text}>", read="spark", into=exp.DataType)
    except sqlglot.errors.SqlglotError:
        raise invalid from None
    if not all(isinstance(field, exp.ColumnDef) for field in schema.expressions):
        raise invalid
    return schema


def _json_type(kind):
    """Un tipo di sqlglot nella forma che legge from-json.ts."""
    dtype = kind.this
    if dtype == exp.DType.STRUCT:
        names = [field.name for field in kind.expressions]
        repeated = next((name for i, name in enumerate(names) if name.lower() in [other.lower() for other in names[:i]]), None)
        if repeated:
            raise sqlglot.ParseError(f"Lo schema di from_json() ha due campi con lo stesso nome a parte le maiuscole: {repeated}.")
        return {"kind": "struct", "fields": [{"name": field.name, "type": _json_type(field.args["kind"])} for field in kind.expressions]}
    if dtype == exp.DType.ARRAY and len(kind.expressions) == 1:
        return {"kind": "array", "element": _json_type(kind.expressions[0])}
    if dtype == exp.DType.MAP and len(kind.expressions) == 2:
        key, value = map(_json_type, kind.expressions)
        if key["kind"] != "string":
            raise sqlglot.ParseError("[INVALID_JSON_MAP_KEY_TYPE] In from_json() le chiavi di una MAP possono essere solo STRING.")
        return {"kind": "map", "key": key, "value": value}
    if dtype == exp.DType.DECIMAL:
        precision, scale = ([int(param.name) for param in kind.expressions] + [10, 0][len(kind.expressions):])[:2]
        return {"kind": "decimal", "precision": precision, "scale": scale}
    if dtype in (exp.DType.VARCHAR, exp.DType.CHAR):
        raise sqlglot.ParseError("[UNSUPPORTED_CHAR_OR_VARCHAR_AS_STRING] Nello schema di from_json() usa STRING invece di CHAR e VARCHAR.")
    if dtype not in JSON_KINDS:
        raise sqlglot.ParseError(f"Il tipo {kind.sql(dialect='spark')} non è ancora supportato nello schema di from_json().")
    return {"kind": JSON_KINDS[dtype]}


JSON_FORMATS = {"dateformat": "dateFormat", "timestampformat": "timestampFormat", "timestampntzformat": "timestampNtzFormat"}

JSON_OPTIONS = {"mode", "columnnameofcorruptrecord", *JSON_FORMATS}


def _json_options(options):
    if options is None:
        return {}
    if not isinstance(options, (exp.Map, exp.VarMap)):
        raise sqlglot.ParseError("[INVALID_OPTIONS.NON_MAP_FUNCTION] Le opzioni di from_json() si scrivono con map('nome', 'valore').")
    texts = [options.args[side].expressions if options.args.get(side) else [] for side in ("keys", "values")]
    if not texts[0] or not all(isinstance(text, exp.Literal) and text.is_string for side in texts for text in side):
        raise sqlglot.ParseError("[INVALID_OPTIONS.NON_STRING_TYPE] Nomi e valori delle opzioni di from_json() devono essere testi.")
    for option in texts[0]:
        if option.name.lower() not in JSON_OPTIONS:
            raise sqlglot.ParseError(f"L'opzione {option.name} di from_json() non è ancora supportata: ci sono mode, columnNameOfCorruptRecord, dateFormat, timestampFormat e timestampNTZFormat.")
    return {name.name.lower(): value.name for name, value in zip(*texts)}


def _read_json(node, version):
    """from_json() diventa una nostra funzione che dà un testo, convertito nel tipo dello schema."""
    if not (isinstance(node.expression, exp.Literal) and node.expression.is_string):
        raise sqlglot.ParseError("Lo schema di from_json() per ora può essere solo un testo, per esempio 'id INT, nome STRING': schema_of_json() non c'è ancora.")
    schema = _json_schema(node.expression.name)
    kind = _json_type(schema)
    if kind["kind"] not in ("struct", "array", "map"):
        raise sqlglot.ParseError("[INVALID_JSON_SCHEMA] Lo schema di from_json() deve essere una struct, un ARRAY o una MAP.")
    options = _json_options(node.args.get("options"))
    mode = options.get("mode", "").upper()
    if mode == "DROPMALFORMED":
        raise sqlglot.ParseError("[PARSE_MODE_UNSUPPORTED] from_json() accetta solo i mode PERMISSIVE e FAILFAST.")
    corrupt = options.get("columnnameofcorruptrecord", "_corrupt_record")
    if any(field["name"] == corrupt and field["type"]["kind"] != "string" for field in kind.get("fields", [])):
        raise sqlglot.ParseError(f"[INVALID_CORRUPT_RECORD_TYPE] Il campo {corrupt} dello schema deve essere STRING.")
    for constraint in list(schema.find_all(exp.ColumnConstraint)):
        constraint.pop()
    for name in schema.find_all(exp.Identifier):
        name.set("quoted", True)
    settings = {
        "type": kind,
        "failFast": mode == "FAILFAST",
        "corruptColumn": corrupt,
        "legacyDateErrors": version.startswith("3."),
        **{JSON_FORMATS[name]: value for name, value in options.items() if name in JSON_FORMATS},
    }
    text = exp.cast(node.this, exp.DType.TEXT) if isinstance(node.this, exp.Null) else node.this
    read = exp.Anonymous(this="spark_from_json", expressions=[text, exp.Literal.string(json.dumps(settings, ensure_ascii=False))])
    result = exp.Cast(this=read, to=schema)
    if isinstance(node.parent, exp.Select) and node.arg_key == "expressions":
        # Senza un alias la colonna prende il nome che le dà Spark.
        name = "entries" if kind["kind"] == "map" else f"from_json({node.this.sql(dialect='spark')})"
        return exp.alias_(result, name, quoted=True)
    return result


# aggregate() può accumulare un tipo diverso da quello degli elementi, list_reduce() no: per questo
# accumulatore ed elemento viaggiano insieme in una struct.
AGGREGATE = """list_reduce(
    list_transform(_arr, lambda _x : {'acc': NULL, 'item': _x}),
    lambda _p, _q : {'acc': _body, 'item': _q.item},
    {'acc': _init, 'item': NULL}
)"""


def _bind(function, **values):
    """Il corpo di una lambda con i parametri sostituiti."""
    names = [parameter.name.lower() for parameter in function.expressions]
    bound = dict(zip(names, values.values()))
    body = exp.Paren(this=function.this.copy())
    for identifier in list(body.find_all(exp.Identifier)):
        is_field = isinstance(identifier.parent, exp.Dot) and identifier.arg_key == "expression"
        if identifier.name.lower() in bound and not is_field:
            identifier.replace(bound[identifier.name.lower()].copy())
    return body


def _aggregate(node):
    parse = lambda sql: sqlglot.parse_one(sql, read="duckdb")
    result = parse(AGGREGATE)
    parts = {
        "_arr": node.this,
        "_init": node.args["initial"],
        "_body": _bind(node.args["merge"], acc=parse("(_p).acc"), item=parse("(_q).item")),
    }
    for leaf in list(result.find_all(exp.Column, exp.Identifier)):
        if leaf.name in parts and leaf.parent is not None and not isinstance(leaf.parent, exp.Column):
            leaf.replace(parts[leaf.name].copy())
    result = exp.Dot(this=exp.Paren(this=result), expression=exp.to_identifier("acc"))
    finish = node.args.get("finish")
    return _bind(finish, acc=result) if finish else result


def _adapt(node, ansi):
    """Sostituisce le espressioni su cui Spark e DuckDB danno risultati diversi."""
    # try_cast non fallisce mai, nemmeno in modalità ANSI: sqlglot lo marca con safe=True.
    if isinstance(node, exp.TryCast):
        strict = ansi and not node.args.get("safe")
        value = node.this
        if node.to.this in INTEGER_TYPES:
            value = _call("spark_whole_ansi" if strict else "spark_whole", value)
        kind = exp.Cast if strict else exp.TryCast
        return kind(this=value.copy(), to=node.to.copy())

    if ansi and isinstance(node, (exp.Div, exp.Mod, exp.IntDiv)):
        node.set("safe", False)
        node.set("expression", _call("spark_nonzero", node.expression))
        return node

    if ansi and isinstance(node, exp.TsOrDsToDate):
        node.set("safe", False)
        return node

    if not ansi and isinstance(node, exp.StrToTime):
        node.set("safe", True)
        return node

    # source_offset è presente solo su element_at(), che parte già da 1.
    if isinstance(node, exp.Bracket) and node.args.get("source_offset") is None:
        index = node.expressions[0] if len(node.expressions) == 1 else None
        if index is not None and not isinstance(index, exp.Slice) and not index.is_string:
            return _call("spark_index_ansi" if ansi else "spark_index", node.this, index)

    if isinstance(node, (exp.DateTrunc, exp.TimestampTrunc)) and node.args.get("unit"):
        unit = TRUNC_UNITS.get(node.args["unit"].name.upper())
        if unit:
            node.set("unit", exp.Literal.string(unit))
        return node

    if isinstance(node, exp.Column) and isinstance(node.this, exp.Star) and node.args.get("db"):
        # tabella.struct.*: DuckDB apre una struct così solo se la tabella non è indicata.
        return _call("unnest", exp.column(node.args["table"].copy(), table=node.args["db"].copy()))

    if ansi and isinstance(node, exp.Anonymous) and node.name == "spark_size":
        return _call("spark_size_ansi", *node.expressions)

    if isinstance(node, exp.Reduce):
        return _aggregate(node)

    # Dentro LATERAL VIEW ci pensa sqlglot; nella SELECT restano queste funzioni.
    if not isinstance(node.parent, exp.Lateral):
        if isinstance(node, exp.ExplodeOuter):
            return _call("unnest", _call("spark_outer", node.this))
        # Con due livelli unnest() trasforma anche i campi della struct in colonne.
        if isinstance(node, exp.Inline):
            return exp.Anonymous(this="unnest", expressions=[node.this.copy(), exp.Kwarg(this=exp.var("max_depth"), expression=exp.Literal.number(2))])

    # GROUP BY a WITH ROLLUP / WITH CUBE → GROUP BY ROLLUP (a) / CUBE (a)
    if isinstance(node, exp.Group):
        for key in ("rollup", "cube"):
            for grouping in node.args.get(key) or []:
                if not grouping.expressions:
                    grouping.set("expressions", node.expressions)
                    node.set("expressions", [])
        return node

    # Il TIMESTAMP di Spark segue il fuso della sessione. Qui la sessione è sempre in UTC, quindi
    # basta un TIMESTAMP senza fuso: TIMESTAMPTZ richiederebbe l'estensione ICU, da scaricare.
    if isinstance(node, exp.DataType) and node.this in ZONED_TYPES:
        node.set("this", exp.DType.TIMESTAMP)

    return node


def _name_fields(select):
    """ORDER BY può usare il nome di un campo scelto con struct.campo: per DuckDB serve scriverlo come alias."""
    if not select.args.get("order"):
        return
    for item in select.expressions:
        is_field = isinstance(item, exp.Column) and item.args.get("table") or isinstance(item, exp.Dot)
        if is_field and not item.is_star:
            item.replace(exp.alias_(item.copy(), item.name, quoted=True))


def translate(sql, ansi, version):
    tree = sqlglot.parse_one(sql, read="spark")
    for select in tree.find_all(exp.Select):
        _name_fields(select)
    for node in list(tree.find_all(exp.FromJson)):
        node.replace(_read_json(node, version))
    # Dal basso verso l'alto: così anche le espressioni annidate vengono adattate.
    for node in reversed(list(tree.walk())):
        adapted = _adapt(node, ansi)
        if adapted is not node:
            if node is tree:
                tree = adapted
            else:
                node.replace(adapted)
    return tree.sql(dialect="duckdb", pretty=True)
