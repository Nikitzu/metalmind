import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyPolicy, KEEP_AT, simulatePayload } from '../lib/judge-policy.mjs';

const qDropEvidence = {
  id: 'q-drop',
  type: 'single-session-user',
  judged: true,
  answered: 'no',
  engine: ['gold.md', 'other.md', 'noise.md'],
  scores: [0.4, 1.8, 1.1],
  expected: ['gold.md'],
};

const qKeepEvidence = {
  id: 'q-keep',
  type: 'knowledge-update',
  judged: true,
  answered: 'yes',
  engine: ['gold.md', 'other.md'],
  scores: [1.6, 0.2],
  expected: ['gold.md'],
};

const qUnjudged = {
  id: 'q-plain',
  type: 'single-session-user',
  judged: false,
  answered: null,
  engine: ['gold.md', 'other.md'],
  scores: null,
  expected: ['gold.md'],
};

describe('judge policies', () => {
  it('plain keeps the engine order', () => {
    assert.deepEqual(applyPolicy(qDropEvidence, 'plain'), ['gold.md', 'other.md', 'noise.md']);
  });

  it('drop-only drops under KEEP_AT and orders by score', () => {
    assert.equal(KEEP_AT, 1.0);
    assert.deepEqual(applyPolicy(qDropEvidence, 'drop-only'), ['other.md', 'noise.md']);
  });

  it('drop-only falls back to the engine order when nothing is kept', () => {
    const none = { ...qDropEvidence, scores: [0.2, 0.1, 0.0] };
    assert.deepEqual(applyPolicy(none, 'drop-only'), ['gold.md', 'other.md', 'noise.md']);
  });

  it('current fills from the engine order when answered is not yes', () => {
    assert.deepEqual(applyPolicy(qDropEvidence, 'current'), ['other.md', 'noise.md', 'gold.md']);
    assert.deepEqual(applyPolicy(qKeepEvidence, 'current'), ['gold.md']);
  });

  it('current fills when answered is unsure or missing', () => {
    assert.deepEqual(applyPolicy({ ...qDropEvidence, answered: 'unsure' }, 'current'), [
      'other.md',
      'noise.md',
      'gold.md',
    ]);
    assert.deepEqual(applyPolicy({ ...qDropEvidence, answered: null }, 'current'), [
      'other.md',
      'noise.md',
      'gold.md',
    ]);
  });

  it('current falls back to the engine order when nothing is kept', () => {
    const none = { ...qDropEvidence, scores: [0.2, 0.1, 0.0] };
    assert.deepEqual(applyPolicy(none, 'current'), ['gold.md', 'other.md', 'noise.md']);
  });

  it('fill-always puts kept hits first, then the engine order', () => {
    assert.deepEqual(applyPolicy(qKeepEvidence, 'fill-always'), ['gold.md', 'other.md']);
    assert.deepEqual(applyPolicy(qDropEvidence, 'fill-always'), [
      'other.md',
      'noise.md',
      'gold.md',
    ]);
  });

  it('rerank-only orders by judge score and drops nothing', () => {
    assert.deepEqual(applyPolicy(qDropEvidence, 'rerank-only'), [
      'other.md',
      'noise.md',
      'gold.md',
    ]);
  });

  it('uses the engine order when the question went unjudged', () => {
    assert.deepEqual(applyPolicy(qUnjudged, 'current'), ['gold.md', 'other.md']);
  });

  it('sweeps KEEP_AT for the current policy', () => {
    assert.deepEqual(applyPolicy(qDropEvidence, 'current', { keepAt: 0.4 }), [
      'other.md',
      'noise.md',
      'gold.md',
    ]);
    assert.deepEqual(applyPolicy(qDropEvidence, 'current', { keepAt: 1.2 }), [
      'other.md',
      'gold.md',
      'noise.md',
    ]);
    assert.deepEqual(applyPolicy(qDropEvidence, 'drop-only', { keepAt: 1.2 }), ['other.md']);
  });
});

function tableOf(records) {
  const n = records.length;
  const ranks = records.map((r) => r.rank);
  const at = (k) => records.filter((r) => r.rank !== null && r.rank <= k).length / n;
  return {
    n,
    hitAt1: at(1),
    hitAt3: at(3),
    hitAt5: at(5),
    mrr: ranks.reduce((acc, r) => acc + (r ? 1 / r : 0), 0) / n,
    misses: records.filter((r) => r.rank === null).length,
  };
}

describe('simulatePayload', () => {
  const judgedDrop = {
    ...qDropEvidence,
    rank: null,
    abstention: false,
    hasEvidence: true,
  };
  const judgedKeep = {
    ...qKeepEvidence,
    rank: 1,
    abstention: false,
    hasEvidence: true,
  };
  const payload = {
    overall: tableOf([{ rank: 1 }, { rank: 1 }]),
    summaryByType: {
      'knowledge-update': tableOf([{ rank: 1 }]),
      'single-session-user': tableOf([{ rank: 1 }]),
    },
    answerable: [
      { id: 'q-drop', type: 'single-session-user', rank: 1 },
      { id: 'q-keep', type: 'knowledge-update', rank: 1 },
    ],
    judge: { rule: 'current' },
    judgedRuns: [[{ ...judgedDrop, rank: 3 }, judgedKeep]],
    judgedSummaries: [
      {
        byType: {
          'knowledge-update': tableOf([{ rank: 1 }]),
          'single-session-user': tableOf([{ rank: 3 }]),
        },
        overall: tableOf([{ rank: 3 }, { rank: 1 }]),
      },
    ],
  };

  const oldPayload = {
    ...payload,
    judge: { keepAt: 1.0 },
    judgedRuns: [[judgedDrop, judgedKeep]],
    judgedSummaries: [
      {
        byType: {
          'knowledge-update': tableOf([{ rank: 1 }]),
          'single-session-user': tableOf([{ rank: null }]),
        },
        overall: tableOf([{ rank: null }, { rank: 1 }]),
      },
    ],
  };

  it('replays current as the judged table recorded in the same file', () => {
    const sim = simulatePayload(payload);
    assert.deepEqual(sim.policies.current.overall, payload.judgedSummaries[0].overall);
    assert.deepEqual(sim.policies.current.byType, payload.judgedSummaries[0].byType);
  });

  it('replays drop-only as the judged table of a file recorded before fill', () => {
    const sim = simulatePayload(oldPayload);
    assert.equal(sim.recordedRule, 'drop-only');
    assert.deepEqual(sim.policies['drop-only'].overall, oldPayload.judgedSummaries[0].overall);
    assert.deepEqual(sim.policies['drop-only'].byType, oldPayload.judgedSummaries[0].byType);
    assert.notDeepEqual(sim.policies.current.overall, oldPayload.judgedSummaries[0].overall);
  });

  it('replays plain as the plain table recorded in the same file', () => {
    const sim = simulatePayload(payload);
    assert.equal(sim.policies.plain.overall.hitAt1, payload.overall.hitAt1);
    assert.equal(sim.policies.plain.overall.hitAt5, payload.overall.hitAt5);
    assert.equal(sim.policies.plain.overall.mrr, payload.overall.mrr);
    assert.equal(sim.policies.plain.overall.misses, payload.overall.misses);
    assert.equal(sim.policies.plain.byType['single-session-user'].hitAt1, 1);
  });

  it('lets current recover the dropped evidence hit that drop-only misses', () => {
    const sim = simulatePayload(payload);
    assert.equal(sim.policies.current.overall.hitAt5, 1);
    assert.equal(sim.policies['drop-only'].overall.hitAt5, 0.5);
  });

  it('groups adversarial records by class', () => {
    const sim = simulatePayload({
      judgedRuns: [
        [
          {
            id: 'a1',
            class: 'temporal',
            judged: true,
            answered: 'yes',
            engine: ['gold', 'other'],
            scores: [1.4, 0.2],
            expected: ['gold'],
          },
        ],
      ],
    });
    assert.equal(sim.policies.current.byType.temporal.hitAt1, 1);
  });
});
