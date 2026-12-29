# Spark Lab

**Scrivi e prova pipeline Spark SQL, direttamente nel browser.**

Carichi le sorgenti, scrivi gli step in Spark SQL, avvii la pipeline e vedi stato e output di ogni step.
Non serve un cluster: i dati restano nel browser.

> Progetto in avvio. Funziona con sorgenti **CSV**, **EBCDIC**, **Parquet** e **testo**.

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
4. [DuckDB-WASM](https://github.com/duckdb/duckdb-wasm) esegue gli step, con in più le funzioni di Spark che non ha (`get_json_object`, `from_json`, `to_json`), scritte in TypeScript.

I file EBCDIC sono letti da un decoder dedicato, i Parquet con [hyparquet](https://github.com/hyparam/hyparquet).

La fedeltà si misura confrontando i risultati con quelli di Spark 3.5.3 e 4.3.0 reali.

Limiti noti rispetto a Spark, oltre a quelli sotto:

- `get_json_object` segue Spark anche nei casi particolari; l'unica differenza nota è `$['a?']`, che Spark 3.5.3 non accetta e qui funziona. `json_tuple` non c'è ancora.
- `from_json` legge struct, array e map come Spark, anche quando il JSON è rovinato o un valore è del tipo sbagliato. Lo schema va scritto come testo (`'id INT, righe ARRAY<STRUCT<p: DOUBLE>>'`) o ricavato da un esempio con `schema_of_json('…')`, e le opzioni sono `mode`, `columnNameOfCorruptRecord`, `dateFormat`, `timestampFormat` e `timestampNTZFormat`: con le altre lo step si ferma con un errore.
- `schema_of_json` vuole l'esempio scritto come testo: con un'espressione, come `concat(…)`, lo step si ferma con un errore. Le opzioni sono `primitivesAsString` e `dropFieldIfAllNull`.
- `to_json` scrive struct, array e map, anche con `struct(*)`; le opzioni sono `pretty`, `ignoreNullFields`, `dateFormat` e `timestampFormat`. DuckDB qui non distingue `TIMESTAMP_NTZ` da `TIMESTAMP`: `to_json` li scrive entrambi con la `Z` in fondo, che Spark mette solo al secondo. Se `struct(*)` trova due colonne con lo stesso nome, per esempio dopo un JOIN, lo step si ferma con un errore.
- `size()` funziona sugli array; per una map serve `cardinality()`.
- sugli array di struct, `movimenti.importo` (un campo preso da tutti gli elementi) e l'ordinamento per una colonna di `m.*` danno errore: usa `transform(movimenti, m -> m.importo)` e `ORDER BY m.importo`.
- alcuni tipi calcolati sono più larghi di quelli di Spark (la somma di un `decimal(9,2)` risulta `decimal(38,2)`, non `decimal(19,2)`).

I `TIMESTAMP` sono sempre in UTC.

## File EBCDIC

Si leggono con la sintassi di [Cobrix](https://github.com/AbsaOSS/cobrix) 2.11.3, insieme al loro copybook:

```sql
CREATE TEMP VIEW conti USING cobol OPTIONS (
  path 'conti.ebc', copybook 'conti.cpy', ebcdic_code_page 'cp1140', record_format 'V', is_rdw_big_endian 'true');
```

- **Record**: fissi (`F`, `FB`), variabili (`V`, `VB`) o con la lunghezza in un campo (`record_length_field`). Caricando un file, l'app propone il formato che torna con le intestazioni: va controllato, come la code page (`cp1140`).
- **Campi**: testo, numeri zonati, `COMP`, `COMP-3`, `COMP-1`, `COMP-2`; `REDEFINES` anche per segmento, `OCCURS` anche con `DEPENDING ON`.
- **Modifica**: ogni valore si riscrive nei byte del suo campo; i record si aggiungono (vuoti), si duplicano e si eliminano.
- **Liste**: gli `OCCURS` sono tabelle. Con `DEPENDING ON` gli elementi si aggiungono, si tolgono, si duplicano e si spostano; il contatore, la lunghezza del record e quella del blocco si aggiornano da soli e restano in sola lettura. Con un numero fisso di elementi si possono solo svuotare o spostare. Se la modifica toccherebbe altri campi, per esempio con un contatore usato da due liste, l'app rinuncia e dice quale.
- **Alternative**: le versioni di un `REDEFINES` stanno in un riquadro. Con `segment_field` si vede solo quella che vale; cambiandola, l'app avvisa se i byte contengono ancora i dati dell'altra e può azzerarli. Senza, si vedono tutte e **Scegli il campo che decide** aggiunge le opzioni alla lettura nello script. Come in Cobrix, un campo può decidere in un solo blocco, e ogni versione dev'essere un gruppo.
- Un'opzione di Cobrix non gestita è segnalata, non ignorata.

## Nuovi file

**Nuova** crea una sorgente senza partire da un file, con la sua istruzione di lettura già nello script:

- **CSV**: nomi delle colonne (si possono incollare tutti insieme), separatore, riga dei nomi.
- **Parquet**: colonne con il tipo, dalla tabella o incollando uno schema Spark (`id BIGINT, prezzo DECIMAL(9,2)`).
- **EBCDIC**: i campi si scelgono in una tabella e l'app scrive il copybook, liste, contatori e alternative (`REDEFINES`) compresi; oppure si incolla un copybook, necessario per liste e alternative una dentro l'altra. Record fissi o variabili (`F`, `V`).
- **Testo**: un file vuoto.

## Struttura di CSV e Parquet

In un CSV o Parquet aperto, **Struttura** aggiunge, toglie, rinomina e riordina le colonne; nei Parquet cambia anche il tipo.
Prima di applicare si vede cosa succede ai valori: quelli che non entrano nel nuovo tipo diventano `null` e sono contati, e se lo script usa il nome di una colonna tolta o rinominata l'app avvisa. Lo script non cambia da solo.
Di un file EBCDIC la struttura è il copybook, che si modifica come testo.

## File Parquet e di testo

```sql
CREATE TEMP VIEW vendite USING parquet OPTIONS (path 'vendite.parquet');
CREATE TEMP VIEW righe USING text OPTIONS (path 'app.log');
```

- **Parquet**: le colonne prendono il tipo che darebbe Spark; decimali, microsecondi, array, struct e map restano esatti.
  Compressioni: snappy, gzip, zstd, lz4 o nessuna. I tipi che Spark non legge (per esempio i timestamp in nanosecondi) danno errore all'apertura.
- Le celle si modificano rispettando il tipo della colonna; array, map e struct si scrivono in JSON. Un file modificato si riscrive
  (snappy) quando lo si scarica; uno non modificato resta identico.
- Si carica un file alla volta: le cartelle partizionate non sono supportate.
- La codifica `BYTE_STREAM_SPLIT` si legge sempre, mentre Spark 3.5.3 dà errore.
- **Testo**: una riga per ogni riga del file, nella colonna `value`; opzioni `wholetext` e `lineSep`. Il file si legge in UTF-8.
- Un CSV si può leggere anche come testo, e viceversa.

## Salvataggio e download

- Script, sorgenti, versione e modalità si salvano da soli nel browser (IndexedDB) e si ritrovano riaprendo l'app. Niente va a un server.
- **Cancella tutto** elimina i dati salvati. Anche svuotare i dati del sito, o una scheda in incognito, li fa perdere.
- Con più schede aperte resta il lavoro dell'ultima che ha modificato qualcosa.
- **Scarica progetto** mette script, sorgenti, versione e modalità in uno ZIP, da riaprire con **Apri progetto** su un altro computer. Dentro ci sono `pipeline.sql`, la cartella `sorgenti/` con i file nel loro formato e `progetto.json`: si può anche modificare a mano e comprimere di nuovo. I risultati degli step non ci sono, basta rieseguire.
- Il progetto contiene i dati delle sorgenti in chiaro: controllali prima di condividerlo.
- Si scaricano anche lo script, ogni sorgente nel suo formato (un EBCDIC mantiene gli stessi byte, tranne quelli modificati) e l'output completo di ogni step in CSV.
- I file di testo e i CSV si leggono e si scaricano in UTF-8. Un CSV modificato si riscrive con le virgolette solo dove servono.

## Sviluppo

Serve Node.js 20.19 o successivo.

```sh
npm install
npm run dev        # http://localhost:5173
npm test
npm run typecheck
npm run build
```

### Struttura

```
apps/web/                  webapp React (Vite)
  src/pages/home/          la pagina iniziale (/)
  src/pages/pipeline/      l'editor (/editor): components/, hooks/, lib/ e runtime/ (DuckDB e worker di sqlglot)
packages/spark-dialect/    lettura dello script, controllo per versione, traduzione (python/)
  grammar/                 parser generati dalla grammatica ufficiale di Spark (Apache License 2.0)
  conformance/             casi confrontati con Spark vero
  vendor/                  sqlglot 30.41.0 (licenza MIT, inclusa nel pacchetto)
packages/pipeline/         grafo degli step ed esecuzione con stati ed errori
packages/sources/          lettura e scrittura delle sorgenti (CSV, EBCDIC, Parquet, testo)
  conformance/             casi confrontati con Cobrix e con Spark veri
packages/tsconfig/         configurazioni TypeScript condivise
```

Le page tengono lo stato, i componenti ricevono tutto via props; la logica che non ha bisogno di React sta nei pacchetti.

### Conformità con Spark

`packages/spark-dialect/conformance/cases.json` elenca espressioni e query. I risultati attesi sono prodotti da Spark 3.5.3
e 4.3.0 veri con `generate.py`; `npm test` li confronta con quelli del motore dell'app.
Per aggiungere un caso, scrivilo in `cases.json` (o in `syntax.json` per la sola sintassi) e rigenera entrambe le versioni.

Per i file EBCDIC vale lo stesso: `packages/sources/conformance/generate.py` contiene tracciati e dati inventati e li fa leggere a
Cobrix; i test pretendono lo stesso schema e gli stessi valori, sia dal decoder sia dalla tabella caricata nel motore.

I file Parquet in `packages/sources/conformance/files/` sono scritti da Spark, da pyarrow e dalla nostra libreria; `generate-files.py` li fa
leggere a Spark 3.5.3 e 4.3.0, insieme ai casi di testo.

### Controllo della sintassi

Mentre si scrive, un worker controlla lo script con la grammatica ANTLR ufficiale della versione di Spark scelta. I parser
JavaScript in `packages/spark-dialect/grammar/<versione>/` sono generati da `grammar/generate.py`: non vanno modificati a mano.
`conformance/syntax.json` elenca query giuste e sbagliate: per ognuna i test pretendono lo stesso esito e la stessa posizione di Spark.
Colonne inesistenti e tipi incompatibili emergono invece solo all'esecuzione.

I commit seguono i [Conventional Commits](https://www.conventionalcommits.org/it/v1.0.0/), con uno scope tra quelli di `commitlint.config.mjs`.

## Limiti

- Pensato per prototipi e campioni di dati, non per grandi volumi.
- Non simula partizioni, shuffle o prestazioni di un cluster.
- Non esegue PySpark né Scala.

### Rilasci

1. Su un branch: `npm run release:minor -- --skip.tag` (o `release:patch`, `release:major`) aggiorna versione e `CHANGELOG.md` e crea il commit `chore(release): vX.Y.Z`.
2. Si apre una pull request verso `main` e si unisce con **Rebase and merge**.
3. All'unione il workflow **Release GitHub** crea da solo tag e release, poi pubblica il sito su GitHub Pages.

Il commit di release deve essere l'ultimo della pull request. Se qualcosa si ferma, il workflow si può avviare anche a mano da Actions, indicando il tag.
