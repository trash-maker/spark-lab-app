# Spark Lab

**Scrivi e prova pipeline Spark SQL, direttamente nel browser.**

Carichi le sorgenti, scrivi gli step in Spark SQL, avvii la pipeline e vedi stato e output di ogni step.
Non serve un cluster: i dati restano nel browser.

> Progetto in avvio: per ora il repository contiene solo le decisioni iniziali.

## Obiettivo della prima versione

- **Sorgenti** da caricare, visualizzare e modificare: CSV, EBCDIC posizionale (copybook COBOL), Parquet, testo.
- **Editor Spark SQL**: letture (`CREATE TEMP VIEW … USING … OPTIONS`) e step della pipeline.
- **Esecuzione**: grafo degli step con stato, output, schema, SQL tradotto e log. Se uno step fallisce, quelli a valle vengono saltati.

## Versioni di Spark SQL

La versione si sceglie nell'app. La modalità ANSI segue la versione, ma si può cambiare.

| | Spark 3.5.3 | Spark 4.3.0 |
|---|---|---|
| Modalità ANSI predefinita | disattivata | attiva |
| `cast('abc' as int)`, `1/0` | `null` | errore |
| `GROUP BY ALL`, `UNPIVOT` | sì | sì |
| `QUALIFY`, `WITH RECURSIVE`, pipe `\|>`, `SELECT * EXCEPT`, `listagg` | no | sì |

## Come funziona

Spark non gira nel browser. L'app traduce Spark SQL nel dialetto di DuckDB e lo esegue in locale:

1. un controllo segnala la sintassi non disponibile nella versione scelta;
2. [sqlglot](https://github.com/tobymao/sqlglot), eseguito con [Pyodide](https://pyodide.org/), traduce l'SQL;
3. funzioni di compatibilità coprono le differenze di comportamento;
4. [DuckDB-WASM](https://github.com/duckdb/duckdb-wasm) esegue gli step.

I file EBCDIC sono letti da un decoder dedicato, i Parquet da [hyparquet](https://github.com/hyparam/hyparquet).

La fedeltà si misura confrontando i risultati con quelli di Spark 3.5.3 e 4.3.0 reali.

## Limiti

- Pensato per prototipi e campioni di dati, non per grandi volumi.
- Non simula partizioni, shuffle o prestazioni di un cluster.
- Non esegue PySpark né Scala.
