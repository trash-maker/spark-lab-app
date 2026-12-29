# Changelog

Tutte le modifiche rilevanti di questo progetto sono documentate in questo file.

Il formato segue [Conventional Commits](https://www.conventionalcommits.org/it/v1.0.0/) e il progetto adotta il [Semantic Versioning](https://semver.org/lang/it/).

## [0.3.0](https://github.com/trash-maker/spark-lab-app/compare/v0.2.0...v0.3.0) (2026-12-29)

### Funzionalità

* **web:** gestisce le alternative (REDEFINES) nei file EBCDIC ([5c6d63b](https://github.com/trash-maker/spark-lab-app/commit/5c6d63b02657529f2e8e0b5cb5f6c44ec0a32c44))

### Correzioni

* **sources:** rifiuta i segmenti in più blocchi di ridefinizioni ([db8166b](https://github.com/trash-maker/spark-lab-app/commit/db8166b3ecfe526bf1bd37c7e7e5270d5b86046e))

## [0.2.0](https://github.com/trash-maker/spark-lab-app/compare/v0.1.1...v0.2.0) (2026-12-29)

### Funzionalità

* **web:** crea nuove sorgenti CSV, Parquet, EBCDIC e testo ([705c1d3](https://github.com/trash-maker/spark-lab-app/commit/705c1d3321516b735239c50d691066f5027c217e))
* **web:** modifica la struttura di CSV e Parquet ([2015402](https://github.com/trash-maker/spark-lab-app/commit/2015402995316467175300a9720abdfcc3311911))
* **web:** modifica le liste nei record EBCDIC ([9d7cd9c](https://github.com/trash-maker/spark-lab-app/commit/9d7cd9c5dce579d887f57bb2b54da655d985f166))

### Documentazione

* **web:** aggiorna le immagini dell'editor nella home ([0633da2](https://github.com/trash-maker/spark-lab-app/commit/0633da2ab727ff6a6e319ae7966621d1cfce565e))

## [0.1.1](https://github.com/trash-maker/spark-lab-app/compare/v0.1.0...v0.1.1) (2026-12-25)

### Funzionalità

* **web:** usa il footer di ark-lab-app ([5685683](https://github.com/trash-maker/spark-lab-app/commit/568568334b696337f6a013a057692e3c26a059eb))

## 0.1.0 (2026-12-25)

### Funzionalità

* **pipeline:** plan and run pipeline steps ([9bc598c](https://github.com/trash-maker/spark-lab-app/commit/9bc598cf30b492f0f79f161845d440be787d7321))
* **sources:** leggi e modifica file EBCDIC con copybook ([11c03f4](https://github.com/trash-maker/spark-lab-app/commit/11c03f452f900f6bd36c2a6f4dd6c3b77908f244))
* **sources:** read and write csv files ([b3e7b9b](https://github.com/trash-maker/spark-lab-app/commit/b3e7b9b3f608610f9c496de8f0d078bed6406ed4))
* **spark-dialect:** aggiunge get_json_object ([a57979a](https://github.com/trash-maker/spark-lab-app/commit/a57979a032a17653bb258b6dcb4f91298d618e5a))
* **spark-dialect:** aggiungi from_json ([8b4ac4e](https://github.com/trash-maker/spark-lab-app/commit/8b4ac4ecafadc4e399ea695b342e226a6e7b1d04))
* **spark-dialect:** aggiungi i formati delle date a from_json ([fa8a0f2](https://github.com/trash-maker/spark-lab-app/commit/fa8a0f2b6e0f0e4b6563598587e86df145cb2851))
* **spark-dialect:** aggiungi to_json e schema_of_json ([a0f82be](https://github.com/trash-maker/spark-lab-app/commit/a0f82be288bcdddc9a4aaeb289b5c2261d251a5b))
* **spark-dialect:** check syntax with the official spark grammar ([37739f1](https://github.com/trash-maker/spark-lab-app/commit/37739f1403bab729c9760097e051a29381665e06))
* **spark-dialect:** translate spark sql 3.5.3 and 4.3.0 to duckdb ([1630931](https://github.com/trash-maker/spark-lab-app/commit/16309311e4f3422bc1d7620fa9003fd6ce231a5e))
* **web:** aggiungi la landing page ([6f838e1](https://github.com/trash-maker/spark-lab-app/commit/6f838e119175a661e2288d32fdafcf5b34d73136))
* **web:** edit and run a csv pipeline in the browser ([22a0cb2](https://github.com/trash-maker/spark-lab-app/commit/22a0cb2577ac1a6b6304f89482740e43fb5a6de6))
* **web:** salva il lavoro nel browser e scarica script, sorgenti e output ([3d23d06](https://github.com/trash-maker/spark-lab-app/commit/3d23d0669fc9871985a5a80ccf4f4f0b5e0552ae))
* **web:** scarica e riapri il progetto in un solo file ([d77b6e7](https://github.com/trash-maker/spark-lab-app/commit/d77b6e7fa529f8f2bd0078182a1850686edf8559))
* **web:** sorgenti Parquet e testo ([ce3ea4f](https://github.com/trash-maker/spark-lab-app/commit/ce3ea4f2840855b81a17fba09913ed25062667e0))
* **web:** underline syntax errors in the editor ([e7bf676](https://github.com/trash-maker/spark-lab-app/commit/e7bf6763b9b26d6adcec951abce9a3b5e6a5bf2a))

### Documentazione

* **repo:** describe project goals and supported spark versions ([f5e46ad](https://github.com/trash-maker/spark-lab-app/commit/f5e46adc3a471d7edd6ee54411989418a600c706))
* **repo:** describe structure, development and spark conformance ([99c5dc2](https://github.com/trash-maker/spark-lab-app/commit/99c5dc20eadbd8f8ca06e59d72fc121b0eda69e0))
* **repo:** describe the syntax check ([ed07d3c](https://github.com/trash-maker/spark-lab-app/commit/ed07d3c763bb5a9c74e5c2485b8db34ee8a2a11b))
