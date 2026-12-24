"""Rigenera i risultati attesi eseguendo cases.json su uno Spark vero.

Serve Java 17 e, per ogni versione, un ambiente con quel pyspark:

    pip install pyspark==3.5.3 && python generate.py
    pip install pyspark==4.3.0 && python generate.py

Scrive expected-<versione>.json accanto a questo file. Un errore diventa {"error": CLASSE}.
"""

import json
import re
from pathlib import Path

from pyspark.sql import SparkSession

HERE = Path(__file__).parent
CASES = json.loads((HERE / "cases.json").read_text(encoding="utf-8"))

spark = (
    SparkSession.builder.master("local[1]")
    .config("spark.ui.enabled", "false")
    .config("spark.sql.shuffle.partitions", "1")
    .config("spark.sql.session.timeZone", "UTC")
    .getOrCreate()
)
spark.sparkContext.setLogLevel("OFF")


def run(sql):
    try:
        rows = spark.sql(sql)
        rows = rows.selectExpr(*[f"CAST(`{c}` AS STRING) AS `{c}`" for c in rows.columns]).collect()
        return [list(row) for row in rows]
    except Exception as error:
        code = re.search(r"\[([A-Z_0-9.]+)\]", str(error))
        return {"error": code.group(1) if code else type(error).__name__}


spark.sql(CASES["setup"]).createOrReplaceTempView("t")
spark.sql("SELECT array(10, 20, 30) AS arr, 1 AS x").createOrReplaceTempView("e")

expected = {
    "expressions": {e: run(f"SELECT {e} AS v FROM e") for e in CASES["expressions"]},
    "queries": {name: run(sql) for name, sql in CASES["queries"].items()},
}
target = HERE / f"expected-{spark.version}.json"
target.write_text(json.dumps(expected, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
