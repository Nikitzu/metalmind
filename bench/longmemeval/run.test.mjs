import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseArgs, searchBody } from './run.mjs';

describe('longmemeval runner --as-of', () => {
  it('parses --as-of', () => {
    const args = parseArgs(['node', 'run.mjs', '--scale', '3000', '--as-of']);
    assert.equal(args.asOf, true);
    assert.equal(args.scale, 3000);
  });

  it('leaves --as-of off by default', () => {
    const args = parseArgs(['node', 'run.mjs', '--scale', '3000']);
    assert.equal(args.asOf, false);
  });

  it('sends question_date as as_of only when --as-of is set', () => {
    const question = { query: 'what color?', question_date: '2023-05-30' };
    assert.deepEqual(searchBody(question, { k: 5, rerank: false, asOf: true }), {
      query: 'what color?',
      k: 5,
      rerank: false,
      as_of: '2023-05-30',
    });
    assert.deepEqual(searchBody(question, { k: 5, rerank: false, asOf: false }), {
      query: 'what color?',
      k: 5,
      rerank: false,
    });
  });
});
