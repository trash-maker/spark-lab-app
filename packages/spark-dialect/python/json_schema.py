"""Ricava il tipo di un JSON come schema_of_json() di Spark. Eseguito con Pyodide."""

import re

SPACES = " \t\n\r"
NUMBER = re.compile(r"-?(\d+)(\.\d+)?([eE][+-]?\d+)?")
WORDS = {
    "true": "BOOLEAN",
    "false": "BOOLEAN",
    "null": None,
    **dict.fromkeys(["NaN", "+INF", "-INF", "Infinity", "+Infinity", "-Infinity"], "DOUBLE"),
}
# Jackson vuole un separatore solo dopo un numero o una parola: "5x" non va bene, "5 x" sì.
WORD = re.compile(r"[+-]?[A-Za-z_$][\w$]*")
ESCAPES = {"b": "\b", "t": "\t", "n": "\n", "f": "\f", "r": "\r"}
LONG = (20, 0)


class InvalidJson(ValueError):
    pass


class _Reader:
    """I tipi sono: None (solo null), un nome, ("DECIMAL", cifre, scala), ("ARRAY", tipo) e ("STRUCT", [(nome, tipo)])."""

    def __init__(self, text, options):
        self.text = text
        self.at = 0
        self.depth = 0
        self.all_text = options["primitivesAsString"]

    def peek(self):
        while self.at < len(self.text) and self.text[self.at] in SPACES:
            self.at += 1
        return self.text[self.at : self.at + 1]

    def expect(self, chars):
        char = self.peek()
        if not char or char not in chars:
            raise InvalidJson
        self.at += 1
        return char

    def string(self):
        closing = self.expect("\"'")
        result = []
        while True:
            char = self.text[self.at : self.at + 1]
            if not char or char < " ":
                raise InvalidJson
            self.at += 1
            if char == closing:
                # Le coppie di \uXXXX fuori dal piano di base diventano un carattere solo.
                return "".join(result).encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")
            if char != "\\":
                result.append(char)
                continue
            escape = self.text[self.at : self.at + 1]
            self.at += 1
            if escape == "u":
                digits = self.text[self.at : self.at + 4]
                if not re.fullmatch(r"[0-9A-Fa-f]{4}", digits):
                    raise InvalidJson
                self.at += 4
                result.append(chr(int(digits, 16)))
            elif escape and escape in "\"\\/'":
                result.append(escape)
            elif escape in ESCAPES:
                result.append(ESCAPES[escape])
            else:
                raise InvalidJson

    def value(self):
        char = self.peek()
        if char and char in "{[":
            self.depth += 1
            kind = self.struct() if char == "{" else self.array()
            self.depth -= 1
            return kind
        if char and char in "\"'":
            # Un testo vuoto non dice nulla sul tipo.
            return "STRING" if self.string() else None
        kind = self.plain()
        return "STRING" if self.all_text and kind is not None else kind

    def plain(self):
        match = WORD.match(self.text, self.at)
        if match:
            if match[0] not in WORDS:
                raise InvalidJson
            self.at = match.end()
            return WORDS[match[0]]
        match = NUMBER.match(self.text, self.at)
        if not match or (len(match[1]) > 1 and match[1][0] == "0"):
            raise InvalidJson
        self.at = match.end()
        if self.at < len(self.text) and self.text[self.at] not in (f"{SPACES},]}}" if self.depth else SPACES):
            raise InvalidJson
        if match[2] or match[3]:
            return "DOUBLE"
        if -(2**63) <= int(match[0]) < 2**63:
            return "BIGINT"
        return ("DECIMAL", len(match[1]), 0) if len(match[1]) <= 38 else "DOUBLE"

    def array(self):
        self.expect("[")
        kind = None
        if self.peek() == "]":
            self.at += 1
            return ("ARRAY", kind)
        while True:
            kind = _merge(kind, self.value())
            if self.expect(",]") == "]":
                return ("ARRAY", kind)

    def struct(self):
        self.expect("{")
        fields = []
        if self.peek() == "}":
            self.at += 1
            return ("STRUCT", fields)
        while True:
            name = self.string()
            self.expect(":")
            fields.append((name, self.value()))
            if self.expect(",}") == "}":
                return ("STRUCT", sorted(fields, key=lambda field: _order(field[0])))


# Java ordina i testi per unità UTF-16.
def _order(name):
    return name.encode("utf-16-be", "surrogatepass")


def _merge(a, b):
    """Il tipo che va bene per due valori dello stesso array."""
    if a is None or b is None or a == b:
        return b if a is None else a
    numbers = [LONG if kind == "BIGINT" else kind[1:] if kind[0] == "DECIMAL" else None for kind in (a, b)]
    if all(numbers):
        scale = max(numbers[0][1], numbers[1][1])
        return ("DECIMAL", max(digits - zeros for digits, zeros in numbers) + scale, scale)
    if (a == "DOUBLE" and numbers[1]) or (b == "DOUBLE" and numbers[0]):
        return "DOUBLE"
    if a[0] == b[0] == "ARRAY":
        return ("ARRAY", _merge(a[1], b[1]))
    if a[0] == b[0] == "STRUCT":
        return ("STRUCT", _merge_fields(a[1], b[1]))
    return "STRING"


def _merge_fields(a, b):
    fields = []
    i = j = 0
    while i < len(a) and j < len(b):
        if a[i][0] == b[j][0]:
            fields.append((a[i][0], _merge(a[i][1], b[j][1])))
            i, j = i + 1, j + 1
        elif _order(a[i][0]) < _order(b[j][0]):
            fields.append(a[i])
            i += 1
        else:
            fields.append(b[j])
            j += 1
    return fields + a[i:] + b[j:]


def _clean(kind, drop_null):
    """Senza i campi che non hanno un tipo; None se non resta niente."""
    if kind is None:
        return None if drop_null else "STRING"
    if kind[0] == "ARRAY":
        element = _clean(kind[1], drop_null)
        return element and ("ARRAY", element)
    if kind[0] == "STRUCT":
        fields = [(name, _clean(field, drop_null)) for name, field in kind[1] if name]
        fields = [field for field in fields if field[1]]
        return ("STRUCT", fields) if fields else None
    return kind


def _text(kind, plain_name):
    if isinstance(kind, str):
        return kind
    if kind[0] == "DECIMAL":
        return f"DECIMAL({kind[1]},{kind[2]})"
    if kind[0] == "ARRAY":
        return f"ARRAY<{_text(kind[1], plain_name)}>"
    names = [name if plain_name.fullmatch(name) else f"`{name.replace('`', '``')}`" for name, _ in kind[1]]
    return f"STRUCT<{', '.join(f'{name}: {_text(field, plain_name)}' for name, (_, field) in zip(names, kind[1]))}>"


def infer_schema(text, version, options):
    """Lo schema di un JSON di esempio, per esempio STRUCT<id: BIGINT>. Come in Spark conta solo il primo valore del testo."""
    reader = _Reader(text, options)
    if not reader.peek():
        return "STRING"
    kind = reader.value()
    drop_null = options["dropFieldIfAllNull"]
    cleaned = _clean(kind, drop_null)
    if cleaned is None:
        if kind is not None and kind[0] == "STRUCT":
            cleaned = ("STRUCT", [])
        elif kind is not None and kind[0] == "ARRAY" and kind[1] is not None and kind[1][0] == "STRUCT":
            cleaned = ("ARRAY", ("STRUCT", []))
        else:
            cleaned = "STRING"
    # Spark 3 lascia senza apici inversi anche i nomi che iniziano con una cifra, se non sono solo cifre.
    plain_name = re.compile(r"(?!\d+$)[A-Za-z0-9_]+" if version.startswith("3.") else r"[A-Za-z_][A-Za-z0-9_]*")
    return _text(cleaned, plain_name)
