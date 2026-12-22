import { describe, expect, it, vi } from 'vitest';
import {
  answeredWord,
  excerptForJudge,
  formatJudgedTail,
  judgeHits,
  KEEP_AT,
  RELEVANCE_LEVELS,
  relevanceQuestions,
} from './rerank.js';

const hits = [
  { file: 'A.md', text: 'alpha', score: 0.5 },
  { file: 'B.md', text: 'beta', score: 0.4 },
  { file: 'C.md', text: 'gamma', score: 0.3 },
];

describe('relevanceQuestions', () => {
  it('asks one score per hit with three levels', () => {
    const q = relevanceQuestions(hits);
    expect(Object.keys(q)).toEqual(['h0', 'h1', 'h2']);
    expect(RELEVANCE_LEVELS).toEqual(['off-topic', 'related', 'answers']);
  });
});

describe('judgeHits', () => {
  it('keeps KEEP_AT at 1.0, matching the offline simulator', () => {
    expect(KEEP_AT).toBe(1.0);
  });

  it('orders by judged score, drops below 1.0, marks answers, keeps k', async () => {
    const judge = vi.fn(async () => ({
      answers: {
        h0: { type: 'score' as const, score: 0.4, probabilities: {}, confidence: 0.9 },
        h1: { type: 'score' as const, score: 1.8, probabilities: {}, confidence: 0.9 },
        h2: { type: 'score' as const, score: 1.1, probabilities: {}, confidence: 0.9 },
        answered: { type: 'noul' as const, noul: 0.91 },
      },
    }));
    const res = await judgeHits({ query: 'q', hits, k: 5, judge });
    expect(res.hits.map((h) => h.file)).toEqual(['B.md', 'C.md']);
    expect(res.hits[0].judge).toEqual({ score: 1.8, level: 'answers' });
    expect(res.hits[1].judge).toEqual({ score: 1.1, level: 'related' });
    expect(res.kept).toBe(2);
    expect(res.total).toBe(3);
    expect(res.judged).toBe(true);
  });

  it('falls back to the original top-k when nothing survives', async () => {
    const judge = vi.fn(async () => ({
      answers: {
        h0: { type: 'score' as const, score: 0.2, probabilities: {}, confidence: 0.9 },
        h1: { type: 'score' as const, score: 0.1, probabilities: {}, confidence: 0.9 },
        h2: { type: 'score' as const, score: 0.0, probabilities: {}, confidence: 0.9 },
      },
    }));
    const res = await judgeHits({ query: 'q', hits, k: 2, judge });
    expect(res.hits.map((h) => h.file)).toEqual(['A.md', 'B.md']);
    expect(res.kept).toBe(0);
    expect(res.judged).toBe(true);
  });

  it('returns the original top-k unjudged on failure', async () => {
    const judge = vi.fn(async () => ({ answers: null, unjudged: 'timeout' as const }));
    const res = await judgeHits({ query: 'q', hits, k: 2, judge });
    expect(res.hits.map((h) => h.file)).toEqual(['A.md', 'B.md']);
    expect(res.judged).toBe(false);
    expect(res.unjudgedLine).toBe('unjudged: timeout');
  });

  it('exposes every hit score without changing the kept hits', async () => {
    const judge = vi.fn(async () => ({
      answers: {
        h0: { type: 'score' as const, score: 0.4, probabilities: {}, confidence: 0.9 },
        h1: { type: 'score' as const, score: 1.8, probabilities: {}, confidence: 0.9 },
        h2: { type: 'score' as const, score: 1.1, probabilities: {}, confidence: 0.9 },
        answered: { type: 'noul' as const, noul: 0.91 },
      },
    }));
    const res = await judgeHits({ query: 'q', hits, k: 5, judge });
    expect(res.hits.map((h) => h.file)).toEqual(['B.md', 'C.md']);
    expect(res.hits[0].judge).toEqual({ score: 1.8, level: 'answers' });
    expect(res.kept).toBe(2);
    expect(res.scored).toEqual([
      { file: 'A.md', score: 0.4, kept: false },
      { file: 'B.md', score: 1.8, kept: true },
      { file: 'C.md', score: 1.1, kept: true },
    ]);
  });

  it('still lists dropped scores when nothing survives KEEP_AT', async () => {
    const judge = vi.fn(async () => ({
      answers: {
        h0: { type: 'score' as const, score: 0.2, probabilities: {}, confidence: 0.9 },
        h1: { type: 'score' as const, score: 0.1, probabilities: {}, confidence: 0.9 },
        h2: { type: 'score' as const, score: 0.0, probabilities: {}, confidence: 0.9 },
      },
    }));
    const res = await judgeHits({ query: 'q', hits, k: 2, judge });
    expect(res.hits.map((h) => h.file)).toEqual(['A.md', 'B.md']);
    expect(res.hits[0].judge).toBeUndefined();
    expect(res.kept).toBe(0);
    expect(res.scored?.map((s) => s.score)).toEqual([0.2, 0.1, 0.0]);
    expect(res.scored?.every((s) => s.kept === false)).toBe(true);
  });
});

describe('excerptForJudge', () => {
  it('keeps the title from a frontmatter chunk and strips the rest', async () => {
    const h = {
      file: 'Work/x.md',
      text: '---\nkind: work\ntitle: "The title"\ntags: []\n---\nBody here',
    };
    await expect(excerptForJudge(h)).resolves.toMatchObject({
      file: 'Work/x.md',
      title: 'The title',
      text: 'Body here',
    });
  });
  it('reads the note opening when the chunk is frontmatter only', async () => {
    const h = { file: 'Work/x.md', text: '---\nkind: work\ntitle: T\n---' };
    const readNote = async () =>
      '---\nkind: work\ntitle: T\nproject: p\ntags: [q]\n---\nThe real body';
    await expect(excerptForJudge(h, readNote)).resolves.toMatchObject({
      text: 'The real body',
      kind: 'work',
      project: 'p',
      tags: ['q'],
    });
  });
});

describe('judgeHits in each mode', () => {
  it('sends one request per hit and reads each answer by its own id', async () => {
    const judge = vi.fn(async ({ questions }: { questions: Record<string, unknown> }) => {
      const id = Object.keys(questions)[0] as string;
      if (id === 'answered')
        return { answers: { answered: { type: 'noul' as const, noul: 0.91 } } };
      const score = id === 'h1' ? 1.9 : 0.3;
      return {
        answers: { [id]: { type: 'score' as const, score, probabilities: {}, confidence: 0.9 } },
      };
    });
    const res = await judgeHits({ query: 'q', hits, k: 5, judge, mode: 'each' });
    expect(judge).toHaveBeenCalledTimes(4);
    expect(res.hits.map((h) => h.file)).toEqual(['B.md']);
    expect(res.results).toHaveLength(4);
  });

  it('asks the answer noul once, over all hits', async () => {
    const judge = vi.fn(async ({ questions }: { questions: Record<string, unknown> }) => {
      const id = Object.keys(questions)[0] as string;
      if (id === 'answered') return { answers: { answered: { type: 'noul' as const, noul: 0.2 } } };
      return {
        answers: {
          [id]: { type: 'score' as const, score: 1.2, probabilities: {}, confidence: 0.9 },
        },
      };
    });
    const res = await judgeHits({ query: 'q', hits, k: 5, judge, mode: 'each' });
    const nouls = judge.mock.calls.filter(([o]) => 'answered' in o.questions);
    expect(nouls).toHaveLength(1);
    expect(res.answered).toBe(0.2);
  });
});

describe('answer noul', () => {
  it('rides in the batched request and comes back on the result', async () => {
    const judge = vi.fn(async ({ questions }: { questions: Record<string, { type: string }> }) => {
      expect(questions.answered?.type).toBe('noul');
      return {
        answers: {
          h0: { type: 'score' as const, score: 1.8, probabilities: {}, confidence: 0.9 },
          answered: { type: 'noul' as const, noul: 0.91 },
        },
      };
    });
    const res = await judgeHits({ query: 'q', hits: hits.slice(0, 1), k: 5, judge });
    expect(judge).toHaveBeenCalledTimes(1);
    expect(res.answered).toBe(0.91);
  });

  it('maps the noul to yes, no or unsure at 0.7 and 0.3', () => {
    expect(answeredWord(0.71)).toBe('yes');
    expect(answeredWord(0.7)).toBe('unsure');
    expect(answeredWord(0.3)).toBe('unsure');
    expect(answeredWord(0.29)).toBe('no');
  });

  it('prints the answered line under a judged tail, and nothing when unjudged', () => {
    expect(formatJudgedTail({ kept: 1, total: 3, judged: true, answered: 0.9 })).toBe(
      'judged: 1 of 3 kept\nanswered: yes',
    );
    expect(formatJudgedTail({ kept: 0, total: 3, judged: false, answered: 0.9 })).toBe('');
  });
});

describe('formatJudgedTail', () => {
  it('reports kept of total', () => {
    expect(formatJudgedTail({ kept: 2, total: 10, judged: true })).toBe('judged: 2 of 10 kept');
  });
  it('says none answered when nothing survived', () => {
    expect(formatJudgedTail({ kept: 0, total: 10, judged: true })).toBe(
      'judged: 0 of 10 answer this; showing the unjudged top hits',
    );
  });
  it('says when the rest of the printed list was filled from the engine', () => {
    expect(formatJudgedTail({ kept: 1, total: 10, judged: true, filled: 4, answered: 0.1 })).toBe(
      "judged: 1 of 10 kept; the other 4 shown are the engine's top hits, not judged related\nanswered: no",
    );
  });
  it('keeps the yes tail byte-for-byte when nothing was filled', () => {
    expect(formatJudgedTail({ kept: 1, total: 10, judged: true, filled: 0, answered: 0.91 })).toBe(
      'judged: 1 of 10 kept\nanswered: yes',
    );
  });
});

function scoreAnswer(score: number) {
  return { type: 'score' as const, score, probabilities: {}, confidence: 0.9 };
}

function judgeWith(scores: number[], noul?: number) {
  return vi.fn(async () => ({
    answers: {
      ...Object.fromEntries(scores.map((score, i) => [`h${i}`, scoreAnswer(score)])),
      ...(noul === undefined ? {} : { answered: { type: 'noul' as const, noul } }),
    },
  }));
}

describe('judgeHits fill when the answer is not found', () => {
  const five = [
    { file: 'A.md', text: 'alpha', score: 0.5 },
    { file: 'B.md', text: 'beta', score: 0.4 },
    { file: 'C.md', text: 'gamma', score: 0.3 },
    { file: 'D.md', text: 'delta', score: 0.2 },
    { file: 'E.md', text: 'epsilon', score: 0.1 },
  ];

  it('keeps only judged hits when answered is yes', async () => {
    const res = await judgeHits({
      query: 'q',
      hits: five,
      k: 5,
      judge: judgeWith([0.4, 1.8, 1.1, 0.2, 0.9], 0.91),
    });
    expect(res.hits.map((h) => h.file)).toEqual(['B.md', 'C.md']);
    expect(res.hits[0].judge).toEqual({ score: 1.8, level: 'answers' });
    expect(res.hits[1].judge).toEqual({ score: 1.1, level: 'related' });
    expect(res.kept).toBe(2);
  });

  it('fills remaining places from the engine order when answered is no', async () => {
    const res = await judgeHits({
      query: 'q',
      hits: five,
      k: 5,
      judge: judgeWith([0.4, 1.8, 1.1, 0.2, 0.9], 0.1),
    });
    expect(res.hits.map((h) => h.file)).toEqual(['B.md', 'C.md', 'A.md', 'D.md', 'E.md']);
    expect(res.hits[0].judge).toEqual({ score: 1.8, level: 'answers' });
    expect(res.hits[1].judge).toEqual({ score: 1.1, level: 'related' });
    expect(res.hits[2].judge).toBeUndefined();
    expect(res.hits[3].judge).toBeUndefined();
    expect(res.hits[4].judge).toBeUndefined();
    expect(res.kept).toBe(2);
    expect(res.filled).toBe(3);
    expect(formatJudgedTail(res)).toBe(
      "judged: 2 of 5 kept; the other 3 shown are the engine's top hits, not judged related\nanswered: no",
    );
  });

  it('fills when answered is unsure', async () => {
    const res = await judgeHits({
      query: 'q',
      hits: five,
      k: 4,
      judge: judgeWith([0.4, 1.8, 1.1, 0.2, 0.9], 0.5),
    });
    expect(res.hits.map((h) => h.file)).toEqual(['B.md', 'C.md', 'A.md', 'D.md']);
  });

  it('fills when the answered verdict is missing', async () => {
    const res = await judgeHits({
      query: 'q',
      hits: five,
      k: 4,
      judge: judgeWith([0.4, 1.8, 1.1, 0.2, 0.9]),
    });
    expect(res.hits.map((h) => h.file)).toEqual(['B.md', 'C.md', 'A.md', 'D.md']);
  });

  it('falls back to the engine top-k when nothing is kept, even if answered is no', async () => {
    const res = await judgeHits({
      query: 'q',
      hits: five,
      k: 2,
      judge: judgeWith([0.2, 0.1, 0.0, 0.3, 0.4], 0.1),
    });
    expect(res.hits.map((h) => h.file)).toEqual(['A.md', 'B.md']);
    expect(res.hits[0].judge).toBeUndefined();
    expect(res.kept).toBe(0);
  });

  it('returns fewer than k hits when the engine list is shorter than k', async () => {
    const res = await judgeHits({
      query: 'q',
      hits: five.slice(0, 3),
      k: 5,
      judge: judgeWith([0.4, 1.8, 0.2], 0.1),
    });
    expect(res.hits.map((h) => h.file)).toEqual(['B.md', 'A.md', 'C.md']);
  });

  it('does not repeat a kept hit while filling', async () => {
    const res = await judgeHits({
      query: 'q',
      hits: five,
      k: 5,
      judge: judgeWith([1.2, 0.4, 1.6, 0.3, 0.1], 0.2),
    });
    expect(res.hits.map((h) => h.file)).toEqual(['C.md', 'A.md', 'B.md', 'D.md', 'E.md']);
    expect(new Set(res.hits.map((h) => h.file)).size).toBe(5);
  });

  it('keeps judged hits in score order ahead of engine fill', async () => {
    const res = await judgeHits({
      query: 'q',
      hits: five,
      k: 3,
      judge: judgeWith([1.1, 0.2, 1.9, 0.4, 0.3], 0.05),
    });
    expect(res.hits.map((h) => h.file)).toEqual(['C.md', 'A.md', 'B.md']);
  });
});
