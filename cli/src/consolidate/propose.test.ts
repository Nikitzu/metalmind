import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { proposalId, propose } from './propose.js';
import type { LiveNote } from './scan.js';

function note(partial: Partial<LiveNote> & { stem: string }): LiveNote {
  return {
    title: partial.title ?? partial.stem,
    status: 'active',
    created: '2026-01-01',
    updated: partial.updated ?? '2026-01-01',
    kind: 'learning',
    body: partial.body ?? 'body',
    raw: '',
    links: partial.links ?? [],
    supersededBy: null,
    supersedes: null,
    code: [],
    mtimeMs: 0,
    ...partial,
    stem: partial.stem,
    relPath: partial.relPath ?? `Learnings/${partial.stem}.md`,
  };
}

describe('proposalId', () => {
  it('is the first 8 hex of sha256 of kind and sorted paths', () => {
    const id = proposalId('merge', ['Learnings/b.md', 'Learnings/a.md']);
    const expectId = createHash('sha256')
      .update('merge|Learnings/a.md|Learnings/b.md')
      .digest('hex')
      .slice(0, 8);
    expect(id).toBe(expectId);
  });
});

describe('propose', () => {
  const older = note({ stem: 'old', title: 'Same', updated: '2026-01-01' });
  const newer = note({ stem: 'new', title: 'Same', updated: '2026-06-01' });

  const mergeJudge = vi.fn(async () => ({
    answers: {
      c0: { type: 'score' as const, score: 1.8, confidence: 0.9, probabilities: {} },
      s0: { type: 'noul' as const, noul: 0.1 },
    },
  }));

  it('adds a wikilink to pair evidence when one note links the other', async () => {
    const a = note({ stem: 'old', title: 'Same', updated: '2026-01-01', links: ['new'] });
    const b = note({ stem: 'new', title: 'Same', updated: '2026-06-01' });
    const { proposals } = await propose({
      notes: [a, b],
      searchPairs: [],
      titlePairs: [{ a, b, title: 'same' }],
      gaps: [],
      stale: [],
      judged: true,
      judge: mergeJudge,
    });
    expect(proposals[0]?.evidence.join(' ')).toMatch(/wikilink/i);
  });

  it('does not propose merge or supersede when the judge is off', async () => {
    const { proposals } = await propose({
      notes: [older, newer],
      searchPairs: [{ a: older.relPath, b: newer.relPath, score: 0.95 }],
      titlePairs: [{ a: older, b: newer, title: 'same' }],
      gaps: [],
      stale: [],
      judged: false,
    });
    expect(proposals.filter((p) => p.kind === 'merge' || p.kind === 'supersede')).toEqual([]);
  });

  it('asks coverage and supersedes noul in one request when judging', async () => {
    const judge = vi.fn(
      async (_opts: { state: unknown; questions: Record<string, { type: string }> }) => ({
        answers: {
          c0: { type: 'score' as const, score: 1.8, confidence: 0.9, probabilities: {} },
          s0: { type: 'noul' as const, noul: 0.1 },
        },
      }),
    );
    await propose({
      notes: [older, newer],
      searchPairs: [{ a: older.relPath, b: newer.relPath, score: 0.7 }],
      titlePairs: [],
      gaps: [],
      stale: [],
      judged: true,
      judge,
    });
    expect(judge).toHaveBeenCalledTimes(1);
    const questions = judge.mock.calls[0]?.[0]?.questions;
    expect(questions?.c0?.type).toBe('score');
    expect(questions?.s0?.type).toBe('noul');
  });

  it('drops a judged pair whose coverage is below 0.5', async () => {
    const judge = vi.fn(async () => ({
      answers: {
        c0: { type: 'score' as const, score: 0.2, confidence: 0.9, probabilities: {} },
        s0: { type: 'noul' as const, noul: 0.1 },
      },
    }));
    const { proposals } = await propose({
      notes: [older, newer],
      searchPairs: [{ a: older.relPath, b: newer.relPath, score: 0.7 }],
      titlePairs: [],
      gaps: [],
      stale: [],
      judged: true,
      judge,
    });
    expect(proposals.filter((p) => p.kind === 'merge' || p.kind === 'supersede')).toEqual([]);
  });

  it('proposes merge when coverage is covered', async () => {
    const judge = vi.fn(async () => ({
      answers: {
        c0: { type: 'score' as const, score: 1.8, confidence: 0.9, probabilities: {} },
        s0: { type: 'noul' as const, noul: 0.1 },
      },
    }));
    const { proposals } = await propose({
      notes: [older, newer],
      searchPairs: [{ a: older.relPath, b: newer.relPath, score: 0.7 }],
      titlePairs: [],
      gaps: [],
      stale: [],
      judged: true,
      judge,
    });
    expect(proposals[0]?.kind).toBe('merge');
  });

  it('proposes supersede when the noul is at least 0.7 and the pair is not a merge', async () => {
    const judge = vi.fn(async () => ({
      answers: {
        c0: { type: 'score' as const, score: 0.8, confidence: 0.9, probabilities: {} },
        s0: { type: 'noul' as const, noul: 0.85 },
      },
    }));
    const { proposals } = await propose({
      notes: [older, newer],
      searchPairs: [{ a: older.relPath, b: newer.relPath, score: 0.7 }],
      titlePairs: [],
      gaps: [],
      stale: [],
      judged: true,
      judge,
    });
    expect(proposals[0]?.kind).toBe('supersede');
  });

  it('does not fall back to titles and dates when the judge call is unjudged', async () => {
    const judge = vi.fn(async () => ({ answers: null, unjudged: 'no-key' as const }));
    const { proposals, unjudged } = await propose({
      notes: [older, newer],
      searchPairs: [],
      titlePairs: [{ a: older, b: newer, title: 'same' }],
      gaps: [],
      stale: [{ note: 'Learnings/stale.md', evidence: ['gone'] }],
      judged: true,
      judge,
    });
    expect(unjudged).toBe('no-key');
    expect(proposals.map((p) => p.kind)).toEqual(['stale']);
  });

  it('judges at most 40 pairs, highest score first', async () => {
    const notes: LiveNote[] = [];
    const searchPairs: Array<{ a: string; b: string; score: number }> = [];
    for (let i = 0; i < 41; i++) {
      const a = note({ stem: `a${i}`, title: `A${i}` });
      const b = note({ stem: `b${i}`, title: `B${i}` });
      notes.push(a, b);
      searchPairs.push({ a: a.relPath, b: b.relPath, score: 0.6 + i * 0.001 });
    }
    const judge = vi.fn(async () => ({
      answers: {
        c0: { type: 'score' as const, score: 1.8, confidence: 0.9, probabilities: {} },
        s0: { type: 'noul' as const, noul: 0.1 },
      },
    }));
    const { proposals } = await propose({
      notes,
      searchPairs,
      titlePairs: [],
      gaps: [],
      stale: [],
      judged: true,
      judge,
    });
    expect(judge).toHaveBeenCalledTimes(40);
    expect(proposals.filter((p) => p.kind === 'merge')).toHaveLength(40);
  });

  it('orders merge and supersede proposals before stale ones', async () => {
    const judge = vi.fn(async () => ({
      answers: {
        c0: { type: 'score' as const, score: 0.8, confidence: 0.9, probabilities: {} },
        s0: { type: 'noul' as const, noul: 0.85 },
      },
    }));
    const { proposals } = await propose({
      notes: [older, newer],
      searchPairs: [],
      titlePairs: [{ a: older, b: newer, title: 'same' }],
      gaps: [],
      stale: [
        {
          note: 'Learnings/stale.md',
          evidence: ['a', 'b', 'c', 'd', 'e', 'and 3 more'],
        },
      ],
      judged: true,
      judge,
    });
    expect(proposals.map((p) => p.kind)).toEqual(['supersede', 'stale']);
  });

  it('lists stale findings as non-applyable and never proposes archive', async () => {
    const n = note({ stem: 'stale' });
    const { proposals } = await propose({
      notes: [n],
      searchPairs: [],
      titlePairs: [],
      gaps: [],
      stale: [{ note: n.relPath, evidence: ['code ref missing: repo#x'] }],
      judged: false,
    });
    expect(proposals[0]).toMatchObject({ kind: 'stale', apply: false });
    expect(proposals.some((p) => p.kind === ('archive' as string))).toBe(false);
  });

  it('does not propose an Inbox note only because it is older than 14 days', async () => {
    const inbox = note({
      stem: 'old-inbox',
      relPath: 'Inbox/old-inbox.md',
      updated: '2020-01-01',
      mtimeMs: Date.parse('2020-01-01'),
    });
    const { proposals } = await propose({
      notes: [inbox],
      searchPairs: [],
      titlePairs: [],
      gaps: [],
      stale: [],
      judged: false,
    });
    expect(proposals).toEqual([]);
  });
});
