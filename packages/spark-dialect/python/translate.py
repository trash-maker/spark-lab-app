"""Traduce una query Spark SQL nel dialetto di DuckDB. Eseguito con Pyodide."""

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
        raise sqlglot.ParseError("get_json_object() vuole due argomenti: il testo JSON e il percorso.")
    texts = [exp.cast(arg, exp.DType.TEXT) if isinstance(arg, exp.Null) else arg for arg in args]
    return exp.Anonymous(this="spark_get_json_object", expressions=texts)


Spark.Parser.FUNCTIONS["GET_JSON_OBJECT"] = _get_json_object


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


def translate(sql, ansi):
    tree = sqlglot.parse_one(sql, read="spark")
    # Dal basso verso l'alto: così anche le espressioni annidate vengono adattate.
    for node in reversed(list(tree.walk())):
        adapted = _adapt(node, ansi)
        if adapted is not node:
            if node is tree:
                tree = adapted
            else:
                node.replace(adapted)
    return tree.sql(dialect="duckdb", pretty=True)
