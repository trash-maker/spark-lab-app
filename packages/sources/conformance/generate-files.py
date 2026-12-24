"""Rigenera i file Parquet e di testo di prova, e ciò che Spark ci legge.

Serve Java 17, pyarrow e un ambiente per ogni versione di Spark. I dati sono inventati.

    python generate-files.py make   # con Spark 3.5.3: riscrive files/ (tranne spark-lab.parquet)
    UPDATE_FILES=1 npx vitest run   # riscrive files/spark-lab.parquet con la nostra libreria
    python generate-files.py        # con 3.5.3 e con 4.3.0: scrive expected-files-<versione>.json
"""

import datetime
import decimal
import json
import math
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path

os.environ["TZ"] = "UTC"
time.tzset()

import pyarrow as pa
import pyarrow.parquet as pq
from pyspark.sql import SparkSession

HERE = Path(__file__).parent
FILES = HERE / "files"

spark = (
    SparkSession.builder.master("local[1]")
    .config("spark.ui.enabled", "false")
    .config("spark.sql.session.timeZone", "UTC")
    .config("spark.sql.ansi.enabled", "false")
    .getOrCreate()
)
spark.sparkContext.setLogLevel("OFF")

TYPES = """SELECT id,
  CAST(id AS TINYINT) AS t, CAST(id * 100 AS SMALLINT) AS s, CAST(id * 100000 AS INT) AS i, id * 10000000000 AS b,
  CAST(id * 0.1 AS FLOAT) AS f, id * 0.1D AS d, id % 2 = 0 AS bool,
  CAST(id * 1.11 AS DECIMAL(5,2)) AS d5, CAST(id * 12345678.12345 AS DECIMAL(18,5)) AS d18,
  CAST('-12345678901234567890.123456789012345678' AS DECIMAL(38,18)) AS d38,
  IF(id = 2, NULL, concat('riga à€😀 ', id)) AS str, IF(id = 3, '', 'x') AS vuota, encode(concat('b', id), 'UTF-8') AS bin,
  date_add(DATE'1969-12-30', CAST(id * 400 AS INT)) AS data,
  TIMESTAMP'1969-12-31 23:59:58.123456' + make_interval(0, 0, 0, 0, 0, 0, id) AS ts,
  TIMESTAMP_NTZ'2026-12-24 10:11:12.5' AS ntz,
  IF(id = 1, NULL, array(id, NULL, 7)) AS arr, IF(id = 1, array(), array(array('a'), NULL, array())) AS arr2,
  map('b', id, 'a', NULL) AS m, IF(id = 1, map(), map(10, array('z'), 2, NULL)) AS m2,
  IF(id = 3, NULL, named_struct('x', id, 'y', named_struct('z', IF(id = 2, NULL, 'q')))) AS st,
  array(named_struct('k', 'BON', 'v', 10.50), NULL, named_struct('k', NULL, 'v', -2.00)) AS structs
FROM range(0, 5) ORDER BY id"""


def make():
    FILES.mkdir(exist_ok=True)
    for name, options in {
        "spark": {},
        "spark-micros": {"spark.sql.parquet.outputTimestampType": "TIMESTAMP_MICROS", "spark.sql.parquet.compression.codec": "gzip"},
        "spark-millis": {"spark.sql.parquet.outputTimestampType": "TIMESTAMP_MILLIS", "spark.sql.parquet.compression.codec": "zstd"},
        "spark-legacy": {"spark.sql.parquet.writeLegacyFormat": "true", "spark.sql.parquet.compression.codec": "none"},
        "spark-lz4": {"spark.sql.parquet.compression.codec": "lz4raw"},
    }.items():
        for key, value in options.items():
            spark.conf.set(key, value)
        folder = tempfile.mkdtemp()
        spark.sql(TYPES).coalesce(1).write.mode("overwrite").parquet(folder)
        shutil.copy(next(Path(folder).glob("part-*.parquet")), FILES / f"{name}.parquet")
        for key in options:
            spark.conf.unset(key)

    def write(name, table, **options):
        pq.write_table(pa.table(table), FILES / f"{name}.parquet", **options)

    many = 1000
    write(
        "pyarrow",
        {
            "u8": pa.array([0, 255, None], pa.uint8()),
            "u16": pa.array([0, 65535, None], pa.uint16()),
            "u32": pa.array([0, 4294967295, None], pa.uint32()),
            "u64": pa.array([0, 18446744073709551615, None], pa.uint64()),
            "i8": pa.array([-128, 127, None], pa.int8()),
            "ms": pa.array([0, -1, None], pa.timestamp("ms", tz="UTC")),
            "ntz": pa.array([0, 1766571072123456, None], pa.timestamp("us")),
            "d": pa.array([decimal.Decimal("1.5"), decimal.Decimal("-0.01"), None], pa.decimal128(9, 2)),
            "nan": pa.array([math.nan, math.inf, -0.0], pa.float64()),
            "f": pa.array([0.1, 16777216.0, 1e-40], pa.float32()),
            "big": pa.array(["a", "\ufeffb", None], pa.large_string()),
            "cat": pa.array(["x", "y", "x"]).dictionary_encode(),
            "list": pa.array([[1, None], [], None], pa.list_(pa.int32())),
        },
        compression="gzip",
    )
    write("pyarrow-v2", {"n": list(range(many)), "s": [f"v{i % 7}" if i % 3 else None for i in range(many)]}, data_page_version="2.0", data_page_size=500, row_group_size=300)
    write(
        "pyarrow-encodings",
        {"delta": [i * i for i in range(many)], "prefix": [f"chiave-{i:06d}" for i in range(many)]},
        use_dictionary=False,
        column_encoding={"delta": "DELTA_BINARY_PACKED", "prefix": "DELTA_BYTE_ARRAY"},
        compression="lz4",
    )
    write("byte-stream-split", {"split": [i / 7 for i in range(10)]}, use_dictionary=False, column_encoding={"split": "BYTE_STREAM_SPLIT"})
    write("brotli", {"a": [1, 2]}, compression="brotli")
    write("uuid", {"t": pa.array([bytes(range(16))], pa.uuid())})
    write("empty", {"a": pa.array([], pa.int64()), "b": pa.array([], pa.string())})
    write("nanos", {"t": pa.array([1], pa.timestamp("ns"))}, version="2.6")
    write("time", {"t": pa.array([datetime.time(1, 2)], pa.time64("us"))})
    write("fixed", {"t": pa.array([b"abcd"], pa.binary(4))})
    write("half", {"t": pa.array([1.5], pa.float16())})
    write("duplicate", pa.table([pa.array([1]), pa.array([2])], names=["a", "A"]))


TEXTS = {
    "misto": ("a\nb\r\nc\rd\n\n  e  \n", {}),
    "senza ritorno finale": ("a\nb", {}),
    "righe vuote in fondo": ("a\n\n\n", {}),
    "vuoto": ("", {}),
    "bom": ("\ufeffà€😀\n", {}),
    "separatore": ("a;b\n;c;", {"lineSep": ";"}),
    "separatore lungo": ("a||b|c||", {"lineSep": "||"}),
    "intero": ("a\nb\n", {"wholetext": "true"}),
    "intero vuoto": ("", {"wholetext": "true"}),
    "wholetext false": ("a\nb\n", {"wholetext": "false"}),
}


def plain(value):
    if value is None or isinstance(value, str):
        return value
    if isinstance(value, bool):
        return str(value).lower()
    if isinstance(value, (bytes, bytearray)):
        return bytes(value).hex().upper()
    if isinstance(value, datetime.datetime):
        text = value.strftime("%Y-%m-%d %H:%M:%S")
        return text + (f".{value.microsecond:06d}".rstrip("0") if value.microsecond else "")
    if isinstance(value, decimal.Decimal):
        return format(value, "f")
    if isinstance(value, dict):
        return [[plain(k), plain(v)] for k, v in value.items()]
    if isinstance(value, (list, tuple)):
        return [plain(item) for item in value]
    return str(value)


def read(format_, path, options):
    try:
        frame = spark.read.format(format_).options(**options).load(str(path))
        return {"schema": frame.schema.simpleString(), "rows": [plain(row) for row in frame.collect()]}
    except Exception as error:
        return {"error": str(error).split("\n")[0][:160]}


def expect():
    expected = {"parquet": {p.name: read("parquet", p, {}) for p in sorted(FILES.glob("*.parquet"))}, "text": []}
    for name, (text, options) in TEXTS.items():
        path = Path(tempfile.mkdtemp()) / "a.txt"
        path.write_bytes(text.encode("utf-8"))
        expected["text"].append({"name": name, "text": text, "options": options, **read("text", path, options)})
    target = HERE / f"expected-files-{spark.version}.json"
    target.write_text(json.dumps(expected, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


make() if sys.argv[1:] == ["make"] else expect()
