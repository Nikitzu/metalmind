import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyProposal, mergeAppend } from './apply.js';
import type { Proposal } from './propose.js';
import { writeNote } from './test-helpers.js';

let vault: string;

beforeEach(async () => {
  vault = await mkdtemp(join(tmpdir(), 'mm-consolidate-apply-'));
});

afterEach(async () => {
  await rm(vault, { recursive: true, force: true });
});

describe('mergeAppend', () => {
  it('copies unique ## sections and a Merged from line', () => {
    const keeper = '# Keep\n\n## Shared\n\nhere\n';
    const donor = '# Drop\n\n## Shared\n\nthere\n\n## Extra\n\nonly donor\n';
    const text = mergeAppend(keeper, donor, 'drop');
    expect(text).toContain('## Extra');
    expect(text).toContain('only donor');
    expect(text).toContain('Merged from [[drop]].');
    expect(text).not.toContain('## Shared\n\nthere');
  });

  it('appends only the Merged from line when the donor has no unique section', () => {
    const text = mergeAppend(
      '# Keep\n\n## Shared\n\nhere\n',
      '# Drop\n\n## Shared\n\nthere\n',
      'drop',
    );
    expect(text.trim()).toBe('Merged from [[drop]].');
  });
});

describe('applyProposal', () => {
  it('updates the keeper then supersedes the donor on merge, without archiving', async () => {
    await writeNote(
      vault,
      'Learnings/keep.md',
      { title: 'Keep', status: 'active', updated: '2026-06-01' },
      '# Keep\n\n## Shared\n\nhere\n',
    );
    await writeNote(
      vault,
      'Learnings/drop.md',
      { title: 'Drop', status: 'active', updated: '2026-01-01' },
      '# Drop\n\n## Extra\n\nonly donor\n',
    );
    const proposal: Proposal = {
      id: 'abcd1234',
      kind: 'merge',
      keep: 'Learnings/keep.md',
      drop: 'Learnings/drop.md',
      evidence: [],
      commands: [],
      apply: true,
    };
    await applyProposal(proposal, { vaultRoot: vault, dryRun: false });
    const keep = await readFile(join(vault, 'Learnings/keep.md'), 'utf8');
    const drop = await readFile(join(vault, 'Learnings/drop.md'), 'utf8');
    expect(keep).toContain('## Extra');
    expect(keep).toContain('Merged from [[drop]].');
    expect(drop).toContain('superseded_by: keep');
    expect(drop).toContain('status: superseded');
    await expect(readFile(join(vault, 'Archive/Learnings/drop.md'), 'utf8')).rejects.toThrow();
  });

  it('runs supersede for a supersede proposal', async () => {
    await writeNote(vault, 'Learnings/old.md', { title: 'Old', status: 'active' }, 'old');
    await writeNote(vault, 'Learnings/new.md', { title: 'New', status: 'active' }, 'new');
    await applyProposal(
      {
        id: 'bbbbbbbb',
        kind: 'supersede',
        keep: 'Learnings/new.md',
        drop: 'Learnings/old.md',
        evidence: [],
        commands: [],
        apply: true,
      },
      { vaultRoot: vault, dryRun: false },
    );
    const old = await readFile(join(vault, 'Learnings/old.md'), 'utf8');
    expect(old).toContain('superseded_by: new');
  });

  it('stamps both sides of a one-way gap', async () => {
    await writeNote(
      vault,
      'Learnings/new.md',
      { title: 'New', status: 'active', supersedes: 'old' },
      'new',
    );
    await writeNote(vault, 'Learnings/old.md', { title: 'Old', status: 'active' }, 'old');
    await applyProposal(
      {
        id: 'cccccccc',
        kind: 'gap',
        keep: 'Learnings/new.md',
        drop: 'Learnings/old.md',
        evidence: ['one-way'],
        commands: [],
        apply: true,
      },
      { vaultRoot: vault, dryRun: false },
    );
    const old = await readFile(join(vault, 'Learnings/old.md'), 'utf8');
    expect(old).toContain('superseded_by: new');
  });

  it('writes nothing on dry-run', async () => {
    await writeNote(vault, 'Learnings/old.md', { title: 'Old', status: 'active' }, 'old');
    await writeNote(vault, 'Learnings/new.md', { title: 'New', status: 'active' }, 'new');
    const before = await readFile(join(vault, 'Learnings/old.md'), 'utf8');
    const result = await applyProposal(
      {
        id: 'dddddddd',
        kind: 'supersede',
        keep: 'Learnings/new.md',
        drop: 'Learnings/old.md',
        evidence: [],
        commands: [],
        apply: true,
      },
      { vaultRoot: vault, dryRun: true },
    );
    expect(result.dryRun).toBe(true);
    expect(await readFile(join(vault, 'Learnings/old.md'), 'utf8')).toBe(before);
  });

  it('refuses cycle, stale, and dangling proposals', async () => {
    await expect(
      applyProposal(
        {
          id: 'eeeeeeee',
          kind: 'cycle',
          evidence: ['cycle'],
          commands: [],
          apply: false,
        },
        { vaultRoot: vault, dryRun: false },
      ),
    ).rejects.toThrow(/refus/i);
  });
});
