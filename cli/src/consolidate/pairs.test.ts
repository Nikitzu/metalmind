import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUT_JUDGED, httpSearch, searchPairs } from './pairs.js';
import type { LiveNote } from './scan.js';

function note(stem: string, title = stem): LiveNote {
  return {
    relPath: `Learnings/${stem}.md`,
    stem,
    title,
    status: 'active',
    created: '2026-01-01',
    updated: '2026-01-01',
    kind: 'learning',
    body: `${title} body`,
    raw: '',
    links: [],
    supersededBy: null,
    supersedes: null,
    code: [],
    mtimeMs: 0,
  };
}

describe('httpSearch', () => {
  let originalFetch: typeof globalThis.fetch;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('posts semantic-only with k 8', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ hits: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    ) as typeof fetch;
    globalThis.fetch = fetchMock;
    await httpSearch('q', 'http://127.0.0.1:9');
    const call = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    const body = JSON.parse((call[1] as { body: string }).body);
    expect(body).toMatchObject({ query: 'q', k: 8, mode: 'semantic-only' });
  });
});

describe('searchPairs', () => {
  it('posts semantic-only search once per note with k 8 and an 800-char query', async () => {
    const search = vi.fn(async (_query: string) => []);
    const notes = [note('a'), note('b')];
    await searchPairs({ notes, judged: true, search });
    expect(search).toHaveBeenCalledTimes(2);
    const first = search.mock.calls[0]?.[0] ?? '';
    expect(first.startsWith('a\n')).toBe(true);
    expect(first.length).toBeLessThanOrEqual(800);
  });

  it('drops the self hit and keeps a different live note', async () => {
    const notes = [note('a'), note('b')];
    const search = vi.fn(async (query: string) => {
      if (query.startsWith('a\n')) {
        return [
          { file: 'Learnings/a.md', score: 0.99 },
          { file: 'Learnings/b.md', score: 0.91 },
        ];
      }
      return [{ file: 'Learnings/b.md', score: 0.99 }];
    });
    const { pairs } = await searchPairs({ notes, judged: true, search });
    expect(pairs).toHaveLength(1);
    expect(pairs[0]?.score).toBe(0.91);
  });

  it('keeps cosine at least 0.85 for judged pairs', async () => {
    expect(CUT_JUDGED).toBe(0.85);
    const notes = [note('a'), note('b')];
    const search = vi.fn(async () => [{ file: 'Learnings/b.md', score: 0.84 }]);
    const low = await searchPairs({ notes, judged: true, search });
    expect(low.pairs).toEqual([]);
    const searchHi = vi.fn(async (query: string) =>
      query.startsWith('a\n') ? [{ file: 'Learnings/b.md', score: 0.85 }] : [],
    );
    const hi = await searchPairs({ notes, judged: true, search: searchHi });
    expect(hi.pairs).toHaveLength(1);
  });

  it('does not pair notes of different kinds', async () => {
    const notes = [note('a'), { ...note('b'), relPath: 'Work/b.md', kind: 'work' }];
    const search = vi.fn(async (query: string) =>
      query.startsWith('a\n') ? [{ file: 'Work/b.md', score: 0.99 }] : [],
    );
    const { pairs } = await searchPairs({ notes, judged: true, search });
    expect(pairs).toEqual([]);
  });

  it('stores one pair when A hits B and B hits A', async () => {
    const notes = [note('a'), note('b')];
    const search = vi.fn(async (query: string) => {
      if (query.startsWith('a\n')) return [{ file: 'Learnings/b.md', score: 0.9 }];
      return [{ file: 'Learnings/a.md', score: 0.88 }];
    });
    const { pairs } = await searchPairs({ notes, judged: true, search });
    expect(pairs).toHaveLength(1);
  });

  it('skips pairing when search fails', async () => {
    const search = vi.fn(async () => null);
    const { pairs, skipped } = await searchPairs({
      notes: [note('a')],
      judged: true,
      search,
    });
    expect(skipped).toBe(true);
    expect(pairs).toEqual([]);
  });
});
