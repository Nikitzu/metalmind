import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { normalizeTitle, pickSurvivor, scanVault, supersedeGaps, titlePairs } from './scan.js';
import { writeNote } from './test-helpers.js';

let vault: string;

beforeEach(async () => {
  vault = await mkdtemp(join(tmpdir(), 'mm-consolidate-scan-'));
  await mkdir(join(vault, 'Learnings'), { recursive: true });
  await mkdir(join(vault, 'Work'), { recursive: true });
  await mkdir(join(vault, 'Daily'), { recursive: true });
  await mkdir(join(vault, 'Archive', 'Learnings'), { recursive: true });
  await mkdir(join(vault, 'Inbox'), { recursive: true });
  await mkdir(join(vault, '.obsidian'), { recursive: true });
});

afterEach(async () => {
  await rm(vault, { recursive: true, force: true });
});

describe('scanVault', () => {
  it('reads live notes and skips Archive, Daily, and dot dirs', async () => {
    await writeNote(vault, 'Learnings/keep.md', { title: 'Keep', status: 'active' }, 'body');
    await writeNote(vault, 'Daily/2026-12-21.md', { title: 'Day', status: 'active' }, 'daily');
    await writeNote(vault, 'Archive/Learnings/old.md', { title: 'Old', status: 'archived' }, 'old');
    await writeNote(vault, '.obsidian/hidden.md', { title: 'Hidden' }, 'no');
    const notes = await scanVault(vault);
    expect(notes.map((n) => n.relPath)).toEqual(['Learnings/keep.md']);
  });

  it('still loads Archive stems so a dangling check can resolve them', async () => {
    await writeNote(
      vault,
      'Learnings/live.md',
      { title: 'Live', status: 'superseded', superseded_by: 'old' },
      'x',
    );
    await writeNote(vault, 'Archive/Learnings/old.md', { title: 'Old', status: 'archived' }, 'old');
    const notes = await scanVault(vault);
    const gaps = supersedeGaps(notes, new Set(['live', 'old']));
    expect(gaps.filter((g) => g.kind === 'dangling')).toEqual([]);
  });
});

describe('titlePairs', () => {
  it('pairs two live notes that share a normalized title', async () => {
    await writeNote(vault, 'Learnings/a.md', { title: 'Retry Backoff!', status: 'active' }, 'one');
    await writeNote(vault, 'Learnings/b.md', { title: 'retry backoff', status: 'active' }, 'two');
    const pairs = titlePairs(await scanVault(vault));
    expect(pairs).toHaveLength(1);
    expect(pairs[0]?.title).toBe(normalizeTitle('Retry Backoff!'));
  });

  it('skips notes whose status is superseded or archived', async () => {
    await writeNote(vault, 'Learnings/a.md', { title: 'Same', status: 'superseded' }, 'one');
    await writeNote(vault, 'Learnings/b.md', { title: 'Same', status: 'active' }, 'two');
    await writeNote(vault, 'Inbox/c.md', { title: 'Same', status: 'archived' }, 'three');
    expect(titlePairs(await scanVault(vault))).toEqual([]);
  });

  it('does not pair notes of different kinds', async () => {
    await writeNote(vault, 'Learnings/a.md', { title: 'Same', status: 'active' }, 'one');
    await writeNote(vault, 'Work/b.md', { title: 'Same', status: 'active' }, 'two');
    expect(titlePairs(await scanVault(vault))).toEqual([]);
  });

  it('leaves MOCs, Personal, CLAUDE.md, and AGENTS.md out of pairing', async () => {
    await writeNote(vault, 'Learnings/keep.md', { title: 'Same', status: 'active' }, 'keep');
    await writeNote(
      vault,
      'Work/MOCs/map.md',
      { title: 'Same', status: 'active', kind: 'moc' },
      'moc',
    );
    await writeNote(
      vault,
      'Work/plain-moc.md',
      { title: 'Same', status: 'active', kind: 'moc' },
      'moc',
    );
    await writeNote(vault, 'Personal/me.md', { title: 'Same', status: 'active' }, 'me');
    await writeNote(vault, 'CLAUDE.md', { title: 'Same', status: 'active' }, 'claude');
    await writeNote(vault, 'AGENTS.md', { title: 'Same', status: 'active' }, 'agents');
    expect(titlePairs(await scanVault(vault))).toEqual([]);
  });
});

describe('pickSurvivor', () => {
  it('keeps the later updated date, then created, then more backlinks', async () => {
    await writeNote(
      vault,
      'Learnings/old.md',
      { title: 'A', status: 'active', created: '2026-01-01', updated: '2026-01-02' },
      'old',
    );
    await writeNote(
      vault,
      'Learnings/new.md',
      { title: 'B', status: 'active', created: '2026-01-01', updated: '2026-06-01' },
      'new',
    );
    const notes = await scanVault(vault);
    const old = notes.find((n) => n.stem === 'old');
    const neu = notes.find((n) => n.stem === 'new');
    if (!old || !neu) throw new Error('missing notes');
    expect(pickSurvivor(old, neu, new Map()).stem).toBe('new');
  });
});

describe('supersedeGaps', () => {
  it('lists dangling, one-way, missing successor, and cycle gaps', async () => {
    await writeNote(
      vault,
      'Learnings/dangle.md',
      { title: 'D', status: 'superseded', superseded_by: 'gone' },
      'd',
    );
    await writeNote(
      vault,
      'Learnings/one.md',
      { title: 'O', status: 'active', supersedes: 'two' },
      'o',
    );
    await writeNote(vault, 'Learnings/two.md', { title: 'T', status: 'active' }, 't');
    await writeNote(vault, 'Learnings/bare.md', { title: 'B', status: 'superseded' }, 'b');
    await writeNote(
      vault,
      'Learnings/cyc-a.md',
      { title: 'CA', status: 'superseded', superseded_by: 'cyc-b' },
      'a',
    );
    await writeNote(
      vault,
      'Learnings/cyc-b.md',
      { title: 'CB', status: 'superseded', superseded_by: 'cyc-a' },
      'b',
    );
    const notes = await scanVault(vault);
    const stems = new Set(notes.map((n) => n.stem));
    const kinds = supersedeGaps(notes, stems)
      .map((g) => g.kind)
      .sort();
    expect(kinds).toEqual(['cycle', 'dangling', 'missing-successor', 'one-way']);
  });
});
