import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanVault } from './scan.js';
import { findStale } from './stale.js';
import { writeNote } from './test-helpers.js';

let vault: string;
let repo: string;

beforeEach(async () => {
  vault = await mkdtemp(join(tmpdir(), 'mm-consolidate-stale-'));
  repo = await mkdtemp(join(tmpdir(), 'mm-consolidate-repo-'));
  await mkdir(join(vault, 'Learnings'), { recursive: true });
  await writeFile(join(repo, 'live.ts'), 'export function liveSymbol() { return 1; }\n');
});

afterEach(async () => {
  await rm(vault, { recursive: true, force: true });
  await rm(repo, { recursive: true, force: true });
});

describe('findStale', () => {
  it('lists a missing code ref as stale evidence', async () => {
    const repoName = repo.split('/').pop() ?? 'repo';
    await writeNote(
      vault,
      'Learnings/gone.md',
      { title: 'Gone', status: 'active', code: `["${repoName}#missingSymbol"]` },
      'talks about code',
    );
    const findings = await findStale(await scanVault(vault), {
      g: { repos: [repo] },
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.evidence.join(' ')).toMatch(/missingSymbol/);
  });

  it('does not treat an unresolvable repo as stale by itself', async () => {
    await writeNote(
      vault,
      'Learnings/unknown.md',
      { title: 'Unknown', status: 'active', code: '["no-such-repo#foo"]' },
      'x',
    );
    const findings = await findStale(await scanVault(vault), {});
    expect(findings).toEqual([]);
  });

  it('lists a cited file that is absent from a registered repo', async () => {
    const repoName = repo.split('/').pop() ?? 'repo';
    await writeNote(
      vault,
      'Learnings/cite.md',
      { title: 'Cite', status: 'active' },
      `See \`${repoName}/missing.ts\` for the old path.`,
    );
    const findings = await findStale(await scanVault(vault), {
      g: { repos: [repo] },
    });
    expect(findings[0]?.evidence.join(' ')).toMatch(/missing\.ts/);
  });

  it('does not flag a cited file that still exists in a registered repo', async () => {
    const repoName = repo.split('/').pop() ?? 'repo';
    await writeNote(
      vault,
      'Learnings/live-cite.md',
      { title: 'Live cite', status: 'active' },
      `See \`${repoName}/live.ts\`.`,
    );
    const findings = await findStale(await scanVault(vault), {
      g: { repos: [repo] },
    });
    expect(findings).toEqual([]);
  });

  it('does not flag an existing cited file that carries a line range', async () => {
    const repoName = repo.split('/').pop() ?? 'repo';
    await writeNote(
      vault,
      'Learnings/live-lines.md',
      { title: 'Live lines', status: 'active' },
      `See \`${repoName}/live.ts:88-95\`.`,
    );
    const findings = await findStale(await scanVault(vault), {
      g: { repos: [repo] },
    });
    expect(findings).toEqual([]);
  });

  it('does not flag an existing cited file that carries a git ref suffix', async () => {
    const repoName = repo.split('/').pop() ?? 'repo';
    await writeNote(
      vault,
      'Learnings/live-ref.md',
      { title: 'Live ref', status: 'active' },
      `See \`${repoName}/live.ts@stable\`.`,
    );
    const findings = await findStale(await scanVault(vault), {
      g: { repos: [repo] },
    });
    expect(findings).toEqual([]);
  });

  it('still flags a missing cited file that carries a line range', async () => {
    const repoName = repo.split('/').pop() ?? 'repo';
    await writeNote(
      vault,
      'Learnings/gone-lines.md',
      { title: 'Gone lines', status: 'active' },
      `See \`${repoName}/missing.ts:13-38\`.`,
    );
    const findings = await findStale(await scanVault(vault), {
      g: { repos: [repo] },
    });
    expect(findings[0]?.evidence.join(' ')).toMatch(/missing\.ts:13-38/);
  });

  it('ignores a personal path that is not a forge-registered repository', async () => {
    await writeNote(
      vault,
      'Learnings/house.md',
      { title: 'House', status: 'active' },
      'See `Downloads/House/split.pdf` for the scan.',
    );
    const findings = await findStale(await scanVault(vault), {
      g: { repos: [repo] },
    });
    expect(findings).toEqual([]);
  });

  it('ignores a shell command that happens to contain a path', async () => {
    await writeNote(
      vault,
      'Learnings/cmd.md',
      { title: 'Cmd', status: 'active' },
      'Run `npm test -- transformers/__tests__/time.test.ts`.',
    );
    const findings = await findStale(await scanVault(vault), {
      g: { repos: [repo] },
    });
    expect(findings).toEqual([]);
  });

  it('ignores an elided path', async () => {
    await writeNote(
      vault,
      'Learnings/elided.md',
      { title: 'Elided', status: 'active' },
      'See `.../pre-pickup-reminder/helpers/planReminders.ts`.',
    );
    const findings = await findStale(await scanVault(vault), {
      g: { repos: [repo] },
    });
    expect(findings).toEqual([]);
  });

  it('ignores a bare relative path with no repository', async () => {
    await writeNote(
      vault,
      'Learnings/bare.md',
      { title: 'Bare', status: 'active' },
      'See `app/_layout.tsx` and `helpers/planReminders.ts`.',
    );
    const findings = await findStale(await scanVault(vault), {
      g: { repos: [repo] },
    });
    expect(findings).toEqual([]);
  });

  it('ignores a path whose repository is not checked out locally', async () => {
    const missingRoot = join(repo, 'not-checked-out');
    const repoName = missingRoot.split('/').pop() ?? 'not-checked-out';
    await writeNote(
      vault,
      'Learnings/away.md',
      { title: 'Away', status: 'active' },
      `See \`${repoName}/specs/gone.md\`.`,
    );
    const findings = await findStale(await scanVault(vault), {
      g: { repos: [missingRoot] },
    });
    expect(findings).toEqual([]);
  });

  it('flags an absolute path under exactly one registered checkout when the file is absent', async () => {
    await writeNote(
      vault,
      'Learnings/abs.md',
      { title: 'Abs', status: 'active' },
      `See \`${join(repo, 'gone.ts')}\`.`,
    );
    const findings = await findStale(await scanVault(vault), {
      g: { repos: [repo] },
    });
    expect(findings[0]?.evidence.join(' ')).toMatch(/gone\.ts/);
  });

  it('keeps one finding per note and at most five evidence lines plus a remainder count', async () => {
    const repoName = repo.split('/').pop() ?? 'repo';
    const cites = Array.from({ length: 7 }, (_, i) => `\`${repoName}/gone-${i}.ts\``).join(' ');
    await writeNote(vault, 'Learnings/many.md', { title: 'Many', status: 'active' }, cites);
    const findings = await findStale(await scanVault(vault), {
      g: { repos: [repo] },
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.evidence).toHaveLength(6);
    expect(findings[0]?.evidence[5]).toMatch(/and 2 more/);
  });
});
