import { describe, expect, it } from 'vitest';
import { buildPlan, runPipeline, summarize, type NodeExecutor, type RunState } from './index';

const SCRIPT = `CREATE TEMP VIEW Clienti USING csv OPTIONS (path 'c.csv');
CREATE TEMP VIEW a AS SELECT * FROM clienti;
CREATE TEMP VIEW b AS SELECT * FROM a;
CREATE TEMP VIEW c AS SELECT * FROM clienti;
SELECT * FROM b`;

const output = { columns: [], rows: [], rowCount: 0, executedSql: '' };
const failingOn =
  (...ids: string[]): NodeExecutor =>
  async (node) => {
    if (ids.includes(node.id)) throw new Error('rotto');
    return output;
  };
const statuses = (state: RunState) => Object.fromEntries(Object.entries(state).map(([id, s]) => [id, s.status]));

describe('buildPlan', () => {
  it('collega gli step a ciò che leggono, senza distinguere le maiuscole', () => {
    const { nodes, issues } = buildPlan(SCRIPT, '3.5.3');
    expect(issues).toEqual([]);
    expect(nodes.map((n) => [n.id, n.kind, n.dependsOn])).toEqual([
      ['clienti', 'source', []],
      ['a', 'step', ['clienti']],
      ['b', 'step', ['a']],
      ['c', 'step', ['clienti']],
      ['query_1', 'step', ['b']],
    ]);
  });

  it('segnala riferimenti mancanti, doppioni e istruzioni non supportate con la riga', () => {
    const { issues } = buildPlan('SELECT * FROM x;\nCREATE VIEW a AS SELECT 1;\nCREATE VIEW A AS SELECT 2;\nCACHE TABLE a', '3.5.3');
    expect(issues.map((i) => i.line)).toEqual([1, 3, 4]);
  });
});

describe('runPipeline', () => {
  const plan = buildPlan(SCRIPT, '3.5.3');

  it('esegue tutto in ordine', async () => {
    const state = await runPipeline(plan, failingOn());
    expect(summarize(plan, state)).toBe('done');
  });

  it('dopo un errore salta i dipendenti ma non i rami indipendenti', async () => {
    const state = await runPipeline(plan, failingOn('a'));
    expect(statuses(state)).toEqual({ clienti: 'done', a: 'error', b: 'skipped', c: 'done', query_1: 'skipped' });
    expect(summarize(plan, state)).toBe('failed');
  });

  it('avanza un nodo alla volta riprendendo dallo stato', async () => {
    const first = await runPipeline(plan, failingOn(), {}, { limit: 1 });
    expect(statuses(first)).toEqual({ clienti: 'done' });
    const second = await runPipeline(plan, failingOn(), first, { limit: 1 });
    expect(statuses(second)).toEqual({ clienti: 'done', a: 'done' });
    expect(summarize(plan, second)).toBe('partial');
  });

  it('annullata, non pubblica più risultati', async () => {
    const controller = new AbortController();
    const seen: string[] = [];
    await runPipeline(
      plan,
      async () => {
        controller.abort();
        return output;
      },
      {},
      { signal: controller.signal, onChange: (s) => seen.push(JSON.stringify(statuses(s))) },
    );
    expect(seen).toEqual(['{"clienti":"running"}']);
  });
});
