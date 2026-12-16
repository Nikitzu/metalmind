import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  classifyEntry,
  parseRecallLog,
  type RecallLogEntry,
  repeatedMisses,
  runRecallAudit,
  topFoundNotes,
  weeklyRows,
  weeklyUnanswered,
} from './recall-audit.js';

const printed = vi.hoisted(() => [] as string[]);
vi.mock('@clack/prompts', () => {
  const push = (m: string) => {
    printed.push(m);
  };
  return { log: { step: push, info: push, warn: push, success: push } };
});

const entry = (over: Partial<RecallLogEntry> = {}): RecallLogEntry => ({
  ts: '2026-12-12T10:00:00Z',
  query: 'q',
  hit_count: 3,
  top_files: ['a.md'],
  top_score: 0.03,
  ...over,
});

describe('classifyEntry', () => {
  it('counts a low band as weak', () => {
    expect(classifyEntry(entry({ confidence: 'low' }))).toBe('weak');
  });

  it('counts high and medium bands as ok, whatever the RRF score', () => {
    expect(classifyEntry(entry({ confidence: 'high', top_score: 0.016 }))).toBe('ok');
    expect(classifyEntry(entry({ confidence: 'medium' }))).toBe('ok');
  });

  it('counts a line without a band as unjudged', () => {
    expect(classifyEntry(entry())).toBe('unjudged');
  });

  it('counts a null band (uncalibrated vault) as unjudged', () => {
    expect(classifyEntry(entry({ confidence: null }))).toBe('unjudged');
  });

  it('counts no hits as zero-hit whatever the band', () => {
    expect(classifyEntry(entry({ hit_count: 0, confidence: 'high' }))).toBe('zero-hit');
  });
});

describe('parseRecallLog', () => {
  const since = Date.parse('2026-12-01T00:00:00Z');

  it('keeps lines inside the window and drops older ones', () => {
    const text = [
      JSON.stringify(entry({ ts: '2026-11-20T00:00:00Z' })),
      JSON.stringify(entry({ ts: '2026-12-05T00:00:00Z' })),
    ].join('\n');
    const { entries, skipped } = parseRecallLog(text, since);
    expect(entries.map((e) => e.ts)).toEqual(['2026-12-05T00:00:00Z']);
    expect(skipped).toBe(0);
  });

  it('skips and counts malformed lines and lines with a bad timestamp', () => {
    const text = [
      '{not json',
      JSON.stringify(entry({ ts: 'yesterday' })),
      '',
      JSON.stringify(entry()),
    ].join('\n');
    const { entries, skipped } = parseRecallLog(text, since);
    expect(entries).toHaveLength(1);
    expect(skipped).toBe(2);
  });
});

describe('repeatedMisses', () => {
  it('groups zero-hit and weak queries by trimmed lowercase text, most frequent first', () => {
    const misses = repeatedMisses([
      entry({ query: 'Foo ', confidence: 'low' }),
      entry({ query: 'foo', hit_count: 0 }),
      entry({ query: 'bar', confidence: 'low' }),
    ]);
    expect(misses[0]).toMatchObject({ query: 'Foo ', count: 2, zeroHit: true });
    expect(misses[1]).toMatchObject({ query: 'bar', count: 1, zeroHit: false });
  });

  it('leaves out unjudged and ok queries', () => {
    expect(repeatedMisses([entry(), entry({ confidence: 'high' })])).toEqual([]);
  });

  it('returns at most 25 groups', () => {
    const many = Array.from({ length: 30 }, (_, i) => entry({ query: `q${i}`, hit_count: 0 }));
    expect(repeatedMisses(many)).toHaveLength(25);
  });
});

const DAY = 86400 * 1000;
const NOW = Date.parse('2026-12-12T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW - d * DAY).toISOString();

describe('weeklyRows', () => {
  it('returns one row per 7-day bucket, oldest first, empty weeks as zero', () => {
    const rows = weeklyRows(
      [
        entry({ ts: daysAgo(1), hit_count: 0 }),
        entry({ ts: daysAgo(2), confidence: 'low' }),
        entry({ ts: daysAgo(20) }),
      ],
      NOW,
      28,
    );
    expect(rows.map((r) => r.queries)).toEqual([0, 1, 0, 2]);
    expect(rows[3]).toMatchObject({ zero: 1, weak: 1, unjudged: 0 });
    expect(rows[1]).toMatchObject({ unjudged: 1 });
  });

  it('labels each row with its start date and clips the oldest at the window', () => {
    const rows = weeklyRows([], NOW, 10);
    expect(rows.map((r) => r.start)).toEqual(['2026-12-02', '2026-12-05']);
  });

  it('puts a line dated after now in the newest week', () => {
    const rows = weeklyRows([entry({ ts: new Date(NOW + DAY).toISOString() })], NOW, 14);
    expect(rows[1]?.queries).toBe(1);
  });
});

describe('topFoundNotes', () => {
  it('counts a note once per query, most found first, up to the limit', () => {
    const top = topFoundNotes(
      [
        entry({ top_files: ['a.md', 'a.md', 'b.md'] }),
        entry({ top_files: ['b.md'] }),
        entry({ top_files: ['c.md'] }),
      ],
      2,
    );
    expect(top).toEqual([
      { file: 'b.md', count: 2 },
      { file: 'a.md', count: 1 },
    ]);
  });
});

describe('weeklyUnanswered', () => {
  const tapEntry = (ts: string, noul?: number) => ({
    ts,
    command: 'tap' as const,
    model: 'jev',
    latency_ms: 1,
    decision: 'kept 1 of 3',
    answers: noul === undefined ? [] : [{ id: 'answered', noul }],
  });

  it('counts judged recalls with an answer noul below 0.3, per week', () => {
    const counts = weeklyUnanswered(
      [
        tapEntry(daysAgo(1), 0.1),
        tapEntry(daysAgo(2), 0.9),
        tapEntry(daysAgo(9), 0.2),
        tapEntry(daysAgo(30), 0.0),
      ],
      NOW,
      14,
    );
    expect(counts).toEqual([1, 1]);
  });

  it('is null when no tap entry in the window carries the noul', () => {
    expect(weeklyUnanswered([tapEntry(daysAgo(1))], NOW, 14)).toBeNull();
    expect(weeklyUnanswered([], NOW, 14)).toBeNull();
  });
});

describe('runRecallAudit', () => {
  let dir: string;
  afterEach(async () => {
    delete process.env.METALMIND_RECALL_LOG_PATH;
    delete process.env.METALMIND_JUDGE_LOG;
    printed.length = 0;
    await rm(dir, { recursive: true, force: true });
  });

  it('prints weekly rows and the top found notes from the log', async () => {
    dir = await mkdtemp(join(tmpdir(), 'recall-audit-'));
    const path = join(dir, 'recall-log.ndjson');
    const now = Date.now();
    const lines = [
      entry({
        ts: new Date(now - DAY).toISOString(),
        confidence: 'high',
        top_files: ['Work/x.md'],
      }),
      entry({ ts: new Date(now - 9 * DAY).toISOString(), hit_count: 0, top_files: [] }),
    ];
    await writeFile(path, lines.map((l) => JSON.stringify(l)).join('\n'));
    process.env.METALMIND_RECALL_LOG_PATH = path;
    process.env.METALMIND_JUDGE_LOG = join(dir, 'judge-log.jsonl');

    await runRecallAudit({ days: 14 });

    const weekLines = printed.filter((m) => /^\d{4}-\d{2}-\d{2}/.test(m));
    expect(weekLines).toHaveLength(2);
    expect(weekLines[0]).toMatch(/queries 1 .*zero 1/);
    expect(weekLines[1]).toMatch(/queries 1 .*zero 0/);
    expect(weekLines[0]).not.toMatch(/unanswered/);
    expect(printed).toContain('1× Work/x.md');
  });

  it('adds the unanswered count when the judge log has answer nouls', async () => {
    dir = await mkdtemp(join(tmpdir(), 'recall-audit-'));
    const path = join(dir, 'recall-log.ndjson');
    const judgeLog = join(dir, 'judge-log.jsonl');
    const ts = new Date(Date.now() - DAY).toISOString();
    await writeFile(path, JSON.stringify(entry({ ts, confidence: 'high' })));
    await writeFile(
      judgeLog,
      JSON.stringify({
        ts,
        command: 'tap',
        model: 'jev',
        latency_ms: 1,
        decision: 'kept 0 of 3',
        answers: [{ id: 'answered', noul: 0.05 }],
      }),
    );
    process.env.METALMIND_RECALL_LOG_PATH = path;
    process.env.METALMIND_JUDGE_LOG = judgeLog;

    await runRecallAudit({ days: 14 });

    const weekLines = printed.filter((m) => /^\d{4}-\d{2}-\d{2}/.test(m));
    expect(weekLines[1]).toMatch(/unanswered 1$/);
    expect(weekLines[0]).toMatch(/unanswered 0$/);
  });
});
