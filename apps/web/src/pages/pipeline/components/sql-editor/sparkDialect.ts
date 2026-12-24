import { SQLDialect } from '@codemirror/lang-sql';

/** Dialetto per evidenziare e completare lo Spark SQL. */
export const sparkDialect = SQLDialect.define({
  keywords:
    'all and anti any array as asc between by cache case cluster create cross cube current desc distinct distribute else end except exists false filter first following from full global group having if in inner insert intersect interval into is join last lateral left like limit natural not null nulls of offset on options or order outer over overwrite partition pivot preceding qualify range recursive replace rlike right rollup row rows select semi set sort table temp temporary then true unbounded union unpivot using values view when where window with',
  builtin:
    'array array_contains avg cast coalesce collect_list collect_set concat concat_ws count current_date date_add date_format date_sub date_trunc datediff dense_rank element_at explode initcap instr lag last_day lead length listagg lower lpad max md5 min months_between nvl pmod rank regexp_extract regexp_replace round row_number rpad size split substring substring_index sum to_date to_timestamp transform trim trunc try_cast upper year',
  types: 'bigint binary boolean byte date decimal double float int integer long map short smallint string struct timestamp tinyint',
  backslashEscapes: true,
  doubleQuotedStrings: true,
  identifierQuotes: '`',
});
