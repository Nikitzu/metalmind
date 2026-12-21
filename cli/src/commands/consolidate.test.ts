import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeNote } from '../consolidate/test-helpers.js';
import { runConsolidate } from './consolidate.js';

let vault: string;
let repo: string;

beforeEach(async () => {
  vault = await mkdtemp(join(tmpdir(), 'mm-consolidate-cmd-'));
  repo = await mkdtemp(join(tmpdir(), 'mm-consolidate-cmd-repo-'));
  await mkdir(join(vault, 'Learnings'), { recursive: true });
  await writeFile(join(repo, 'live.ts'), 'export const live = 1;\n');
});

afterEach(async () => {
  await rm(vault, { recursive: true, force: true });
  await rm(repo, { recursive: true, force: true });
});

const supersedeJudge = async () => ({
  answers: {
    c0: { type: 'score' as const, score: 0.8, confidence: 0.9, probabilities: {} },
    s0: { type: 'noul' as const, noul: 0.85 },
  },
});

const judgedDeps = {
  search: async () => [] as Array<{ file: string; score: number }>,
  judgeEnabled: true,
  judge: supersedeJudge,
};

async function snapshot(dir: string): Promise<string> {
  const names = (await readdir(dir, { recursive: true })).sort();
  const parts: string[] = [];
  for (const name of names) {
    const p = join(dir, String(name));
    try {
      parts.push(`${name}:${await readFile(p, 'utf8')}`);
    } catch {
      parts.push(`${name}:dir`);
    }
  }
  return parts.join('\n');
}

describe('runConsolidate list', () => {
  it('prints proposals and writes nothing', async () => {
    await writeNote(
      vault,
      'Learnings/a.md',
      { title: 'Same Title', status: 'active', updated: '2026-01-01' },
      'one',
    );
    await writeNote(
      vault,
      'Learnings/b.md',
      { title: 'Same Title', status: 'active', updated: '2026-06-01' },
      'two',
    );
    const before = await snapshot(vault);
    const res = await runConsolidate('list', {}, { vaultRoot: vault, ...judgedDeps });
    expect(res.code).toBe(0);
    expect(res.out).toMatch(/supersede|merge/);
    expect(await snapshot(vault)).toBe(before);
  });

  it('says search was skipped when the engine is down, and still lists title pairs', async () => {
    await writeNote(
      vault,
      'Learnings/a.md',
      { title: 'Same Title', status: 'active', updated: '2026-01-01' },
      'one',
    );
    await writeNote(
      vault,
      'Learnings/b.md',
      { title: 'Same Title', status: 'active', updated: '2026-06-01' },
      'two',
    );
    const res = await runConsolidate(
      'list',
      {},
      { vaultRoot: vault, ...judgedDeps, search: async () => null },
    );
    expect(res.out).toMatch(/search was skipped/i);
    expect(res.out).toMatch(/Same Title|supersede|merge/);
  });

  it('lists only gap, cycle, and stale findings when the judge is off', async () => {
    await writeNote(
      vault,
      'Learnings/a.md',
      { title: 'Same Title', status: 'active', updated: '2026-01-01' },
      'one',
    );
    await writeNote(
      vault,
      'Learnings/b.md',
      { title: 'Same Title', status: 'active', updated: '2026-06-01' },
      'two',
    );
    const res = await runConsolidate(
      'list',
      { noJudge: true },
      { vaultRoot: vault, search: async () => [], judgeEnabled: false },
    );
    expect(res.code).toBe(0);
    expect(res.out).toMatch(/duplicate detection needs the judge/i);
    expect(res.out).not.toMatch(/\b(merge|supersede)\b/);
  });

  it('lists only gap, cycle, and stale findings when the judge is unavailable', async () => {
    await writeNote(
      vault,
      'Learnings/a.md',
      { title: 'Same Title', status: 'active', updated: '2026-01-01' },
      'one',
    );
    await writeNote(
      vault,
      'Learnings/b.md',
      { title: 'Same Title', status: 'active', updated: '2026-06-01' },
      'two',
    );
    const res = await runConsolidate(
      'list',
      {},
      {
        vaultRoot: vault,
        search: async () => [],
        judgeEnabled: true,
        judge: async () => ({ answers: null, unjudged: 'no-key' }),
      },
    );
    expect(res.code).toBe(0);
    expect(res.out).toMatch(/duplicate detection needs the judge/i);
    expect(res.out).not.toMatch(/\b(merge|supersede)\b/);
  });

  it('prints at most 25 proposals and the remaining count', async () => {
    for (let i = 0; i < 26; i++) {
      await writeNote(
        vault,
        `Learnings/a${i}.md`,
        { title: `Pair ${i}`, status: 'active', updated: '2026-01-01' },
        'a',
      );
      await writeNote(
        vault,
        `Learnings/b${i}.md`,
        { title: `Pair ${i}`, status: 'active', updated: '2026-06-01' },
        'b',
      );
    }
    const res = await runConsolidate('list', {}, { vaultRoot: vault, ...judgedDeps });
    const ids = res.out.match(/\b[0-9a-f]{8}\b/g) ?? [];
    expect(ids.length).toBeLessThanOrEqual(25);
    expect(res.out).toMatch(/1 more|remaining/i);
  });

  it('does not call sync', async () => {
    const sync = vi.fn();
    await runConsolidate('list', {}, { vaultRoot: vault, ...judgedDeps, sync });
    expect(sync).not.toHaveBeenCalled();
  });

  it('lists merge and supersede before stale and prints a count per kind', async () => {
    const repoName = repo.split('/').pop() ?? 'repo';
    await writeNote(
      vault,
      'Learnings/a.md',
      { title: 'Same Title', status: 'active', updated: '2026-01-01' },
      'one',
    );
    await writeNote(
      vault,
      'Learnings/b.md',
      { title: 'Same Title', status: 'active', updated: '2026-06-01' },
      'two',
    );
    await writeNote(
      vault,
      'Learnings/stale.md',
      { title: 'Stale note', status: 'active' },
      `See \`${repoName}/missing.ts\`.`,
    );
    const res = await runConsolidate(
      'list',
      {},
      { vaultRoot: vault, ...judgedDeps, groups: { g: { repos: [repo] } } },
    );
    const kinds = [...res.out.matchAll(/^[0-9a-f]{8} {2}(\w+)/gm)].map((m) => m[1]);
    expect(kinds[0]).toBe('supersede');
    expect(kinds.at(-1)).toBe('stale');
    expect(res.out).toMatch(/supersede: 1/);
    expect(res.out).toMatch(/stale: 1/);
  });
});

describe('runConsolidate show and approve', () => {
  async function pairVault() {
    await writeNote(
      vault,
      'Learnings/a.md',
      { title: 'Same Title', status: 'active', updated: '2026-01-01' },
      'one',
    );
    await writeNote(
      vault,
      'Learnings/b.md',
      { title: 'Same Title', status: 'active', updated: '2026-06-01' },
      'two',
    );
    const listed = await runConsolidate(
      'list',
      { json: true },
      { vaultRoot: vault, ...judgedDeps },
    );
    const proposals = JSON.parse(listed.out) as Array<{ id: string }>;
    return proposals[0]?.id ?? '';
  }

  it('show prints one proposal and writes nothing', async () => {
    const id = await pairVault();
    const before = await snapshot(vault);
    const res = await runConsolidate('show', { id }, { vaultRoot: vault, ...judgedDeps });
    expect(res.code).toBe(0);
    expect(res.out).toContain(id);
    expect(await snapshot(vault)).toBe(before);
  });

  it('approve --dry-run prints commands and writes nothing', async () => {
    const id = await pairVault();
    const before = await snapshot(vault);
    const res = await runConsolidate(
      'approve',
      { id, dryRun: true },
      { vaultRoot: vault, ...judgedDeps },
    );
    expect(res.out).toMatch(/supersede/);
    expect(await snapshot(vault)).toBe(before);
  });

  it('approve refuses on a non-TTY without --yes', async () => {
    const id = await pairVault();
    const before = await snapshot(vault);
    const res = await runConsolidate(
      'approve',
      { id },
      { vaultRoot: vault, ...judgedDeps, isTTY: false },
    );
    expect(res.code).not.toBe(0);
    expect(await snapshot(vault)).toBe(before);
  });

  it('approve --yes writes through scribe verbs only', async () => {
    const id = await pairVault();
    const res = await runConsolidate(
      'approve',
      { id, yes: true },
      { vaultRoot: vault, ...judgedDeps, isTTY: false },
    );
    expect(res.code).toBe(0);
    const a = await readFile(join(vault, 'Learnings/a.md'), 'utf8');
    expect(a).toContain('status: superseded');
  });

  it('approve on a TTY writes only after confirm', async () => {
    const id = await pairVault();
    const before = await snapshot(vault);
    const declined = await runConsolidate(
      'approve',
      { id },
      { vaultRoot: vault, ...judgedDeps, isTTY: true, confirm: async () => false },
    );
    expect(declined.code).not.toBe(0);
    expect(await snapshot(vault)).toBe(before);
    const accepted = await runConsolidate(
      'approve',
      { id },
      { vaultRoot: vault, ...judgedDeps, isTTY: true, confirm: async () => true },
    );
    expect(accepted.code).toBe(0);
    const a = await readFile(join(vault, 'Learnings/a.md'), 'utf8');
    expect(a).toContain('status: superseded');
  });
});
