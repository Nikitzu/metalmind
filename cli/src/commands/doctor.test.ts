import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Config } from '../config.js';
import type { CommandResult } from '../util/exec.js';

const runCommand = vi.hoisted(() =>
  vi.fn<(cmd: string, args?: string[], opts?: { timeoutMs?: number }) => Promise<CommandResult>>(),
);

vi.mock('../util/exec.js', () => ({ runCommand }));

function ok(stdout = ''): CommandResult {
  return { stdout, stderr: '', ok: true, exitCode: 0 };
}

describe('doctor deep checks', () => {
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    runCommand.mockReset();
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  describe('checkRecallHttp', () => {
    it('ok when /health returns 200', async () => {
      globalThis.fetch = vi.fn(
        async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      ) as typeof fetch;
      const { checkRecallHttp } = await import('./doctor.js');
      expect((await checkRecallHttp()).ok).toBe(true);
    });

    it('flags unreachable endpoint with a watcher-status remediation', async () => {
      globalThis.fetch = vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch;
      const { checkRecallHttp } = await import('./doctor.js');
      const res = await checkRecallHttp();
      expect(res.ok).toBe(false);
      expect(res.detail).toContain('fall back to stdio');
      expect(res.remediation).toContain('vault-watcher-status');
    });
  });

  describe('checkClaudeMdSentinel', () => {
    let tmp: string;
    let config: Config;

    beforeEach(async () => {
      tmp = await mkdtemp(join(tmpdir(), 'metalmind-doctor-'));
      process.env.HOME = tmp;
      await mkdir(join(tmp, '.claude'), { recursive: true });
      await mkdir(join(tmp, 'vault'), { recursive: true });
      config = {
        version: 7,
        judge: { enabled: false, model: 'jev-1.13.0', logContent: false },
        flavor: 'scadrial',
        vaultPath: join(tmp, 'vault'),
        outputStylePriorValue: null,
        embeddings: { provider: 'local', baseURL: null },
        recall: { defaultTier: 'fast', httpEndpoint: null },
        verbose: false,
        mcp: { registered: [] },
        hooks: { claudeCode: false },
        memoryRouting: 'vault-only',
        skills: { eodHook: true, notifications: true },
        forge: { groups: {} },
        hosts: ['claude'],
        install: { profile: 'full', teams: false },
      };
    });

    afterEach(async () => {
      await rm(tmp, { recursive: true, force: true });
    });

    it('ok when both files contain the sentinel block', async () => {
      const block = '<!-- metalmind:managed:begin -->\nstuff\n<!-- metalmind:managed:end -->\n';
      await writeFile(join(tmp, '.claude', 'CLAUDE.md'), block, 'utf8');
      await writeFile(join(tmp, 'vault', 'CLAUDE.md'), block, 'utf8');
      const { checkClaudeMdSentinel } = await import('./doctor.js');
      const res = await checkClaudeMdSentinel(config);
      expect(res).toHaveLength(2);
      expect(res.every((c) => c.ok)).toBe(true);
    });

    it('flags files that exist but lack the block', async () => {
      await writeFile(join(tmp, '.claude', 'CLAUDE.md'), '# my notes only\n', 'utf8');
      await writeFile(join(tmp, 'vault', 'CLAUDE.md'), '# vault notes\n', 'utf8');
      const { checkClaudeMdSentinel } = await import('./doctor.js');
      const res = await checkClaudeMdSentinel(config);
      expect(res.every((c) => !c.ok)).toBe(true);
      expect(res[0]?.remediation).toContain('burn brass');
    });

    it('flags missing files', async () => {
      const { checkClaudeMdSentinel } = await import('./doctor.js');
      const res = await checkClaudeMdSentinel(config);
      expect(res[0]?.detail).toBe('missing');
      expect(res[1]?.detail).toBe('missing');
    });
  });

  describe('checkSupersedeIntegrity', () => {
    let vault: string;

    beforeEach(async () => {
      vault = await mkdtemp(join(tmpdir(), 'mm-doctor-supersede-'));
      await mkdir(join(vault, 'Plans'), { recursive: true });
    });
    afterEach(async () => {
      await rm(vault, { recursive: true, force: true });
    });

    const note = (fm: string) => `---\n${fm}\n---\n\nbody\n`;

    it('ok on a healthy supersede pair', async () => {
      await writeFile(
        join(vault, 'Plans', 'old.md'),
        note('status: superseded\nsuperseded_by: new'),
      );
      await writeFile(join(vault, 'Plans', 'new.md'), note('supersedes: old'));

      const { checkSupersedeIntegrity } = await import('./doctor.js');
      const res = await checkSupersedeIntegrity(vault);
      expect(res.ok).toBe(true);
    });

    it('reports prose in supersedes without failing - a human-written value was never a pointer', async () => {
      await writeFile(
        join(vault, 'Plans', 'spec-v3.md'),
        note('supersedes: v1 (Gateway+Relay), v2 (bookings share_sessions)'),
      );

      const { checkSupersedeIntegrity } = await import('./doctor.js');
      const res = await checkSupersedeIntegrity(vault);
      expect(res.ok).toBe(true);
      expect(res.detail).toContain('prose');
      expect(res.remediation).toContain('scribe supersede');
    });

    it('still fails a stem-shaped supersedes that does not resolve', async () => {
      await writeFile(join(vault, 'Plans', 'spec-v3.md'), note('supersedes: spec-v2'));

      const { checkSupersedeIntegrity } = await import('./doctor.js');
      const res = await checkSupersedeIntegrity(vault);
      expect(res.ok).toBe(false);
      expect(res.detail).toContain("supersedes 'spec-v2' does not resolve");
    });

    it('reports prose in superseded_by without failing', async () => {
      await writeFile(
        join(vault, 'Plans', 'old.md'),
        note('superseded_by: the newer spec, see decision log'),
      );

      const { checkSupersedeIntegrity } = await import('./doctor.js');
      const res = await checkSupersedeIntegrity(vault);
      expect(res.ok).toBe(true);
      expect(res.detail).toContain('prose');
    });

    it('a real broken pointer still outranks prose in the report', async () => {
      await writeFile(join(vault, 'Plans', 'prose.md'), note('supersedes: v1 (old thing)'));
      await writeFile(join(vault, 'Plans', 'broken.md'), note('superseded_by: gone'));

      const { checkSupersedeIntegrity } = await import('./doctor.js');
      const res = await checkSupersedeIntegrity(vault);
      expect(res.ok).toBe(false);
      expect(res.detail).toContain("superseded_by 'gone' does not resolve");
    });

    it('flags a dangling superseded_by stem', async () => {
      await writeFile(join(vault, 'Plans', 'old.md'), note('superseded_by: gone'));

      const { checkSupersedeIntegrity } = await import('./doctor.js');
      const res = await checkSupersedeIntegrity(vault);
      expect(res.ok).toBe(false);
      expect(res.detail).toContain("superseded_by 'gone' does not resolve");
    });

    it('flags a stale reverse link after --force re-point', async () => {
      await writeFile(join(vault, 'Plans', 'a.md'), note('superseded_by: c'));
      await writeFile(join(vault, 'Plans', 'b.md'), note('supersedes: a'));
      await writeFile(join(vault, 'Plans', 'c.md'), note('supersedes: a'));

      const { checkSupersedeIntegrity } = await import('./doctor.js');
      const res = await checkSupersedeIntegrity(vault);
      expect(res.ok).toBe(false);
      expect(res.detail).toContain("b: claims to supersede 'a', but that note points at 'c'");
    });

    it('flags a supersede cycle', async () => {
      await writeFile(join(vault, 'Plans', 'a.md'), note('superseded_by: b'));
      await writeFile(join(vault, 'Plans', 'b.md'), note('superseded_by: a'));

      const { checkSupersedeIntegrity } = await import('./doctor.js');
      const res = await checkSupersedeIntegrity(vault);
      expect(res.ok).toBe(false);
      expect(res.detail).toContain('supersede cycle');
    });

    it('flags two notes sharing a stem, since pointers resolve by stem', async () => {
      await mkdir(join(vault, 'Work'), { recursive: true });
      await writeFile(join(vault, 'Plans', 'twin.md'), note('status: active'));
      await writeFile(join(vault, 'Work', 'twin.md'), note('status: active'));

      const { checkSupersedeIntegrity } = await import('./doctor.js');
      const res = await checkSupersedeIntegrity(vault);
      expect(res.ok).toBe(false);
      expect(res.detail).toMatch(/twin/);
    });

    it('ok on a vault with no supersede fields at all', async () => {
      await writeFile(join(vault, 'Plans', 'plain.md'), note('status: active'));

      const { checkSupersedeIntegrity } = await import('./doctor.js');
      const res = await checkSupersedeIntegrity(vault);
      expect(res.ok).toBe(true);
    });
  });

  describe('runDeepChecks wiring', () => {
    it('includes both integrity checks in the returned list', async () => {
      const vault = await mkdtemp(join(tmpdir(), 'mm-doctor-wiring-'));
      runCommand.mockResolvedValue(ok(''));
      globalThis.fetch = vi.fn(async () => new Response('{}', { status: 200 })) as typeof fetch;

      const { runDeepChecks } = await import('./doctor.js');
      const checks = await runDeepChecks({
        vaultPath: vault,
        hosts: [],
        forge: { groups: {} },
        install: { profile: 'core', teams: false },
      } as unknown as Config);

      const names = checks.map((c) => c.name);
      expect(names).toContain('supersede-integrity');
      expect(names).toContain('code-refs-integrity');
      expect(names).toContain('intent-skills');
      expect(names).toContain('graphify-residue');
      await rm(vault, { recursive: true, force: true });
    });
  });

  describe('checkGraphifyResidue', () => {
    beforeEach(() => {
      runCommand.mockReset();
    });

    it('passes when graphify is gone and no repo holds a stale graph', async () => {
      runCommand.mockResolvedValue({ ok: false, stdout: '', stderr: 'not found', exitCode: 127 });
      const isolated = await mkdtemp(join(tmpdir(), 'mm-residue-'));
      const { checkGraphifyResidue } = await import('./doctor.js');
      const res = await checkGraphifyResidue(
        {},
        { settingsPath: join(isolated, 'settings.json'), homeDir: isolated },
      );
      expect(res.ok).toBe(true);
      expect(res.detail).toBe('none');
      await rm(isolated, { recursive: true, force: true });
    });

    it('flags a graphify install that survived the upgrade', async () => {
      runCommand.mockResolvedValue(ok('graphify 0.9.2'));
      const isolated = await mkdtemp(join(tmpdir(), 'mm-residue-'));
      const { checkGraphifyResidue } = await import('./doctor.js');
      const res = await checkGraphifyResidue(
        {},
        { settingsPath: join(isolated, 'settings.json'), homeDir: isolated },
      );
      expect(res.ok).toBe(false);
      expect(res.detail).toContain('graphify still installed');
      expect(res.remediation).toContain('uv tool uninstall graphifyy');
    });

    it('flags a stale graphify-out directory in a registered forge repo', async () => {
      runCommand.mockResolvedValue({ ok: false, stdout: '', stderr: '', exitCode: 127 });
      const repo = await mkdtemp(join(tmpdir(), 'mm-graphify-residue-'));
      await mkdir(join(repo, 'graphify-out'), { recursive: true });
      await writeFile(join(repo, 'graphify-out', 'graph.json'), '{}', 'utf8');

      const isolated = await mkdtemp(join(tmpdir(), 'mm-residue-'));
      const { checkGraphifyResidue } = await import('./doctor.js');
      const res = await checkGraphifyResidue(
        { g: { repos: [repo] } },
        { settingsPath: join(isolated, 'settings.json'), homeDir: isolated },
      );
      expect(res.ok).toBe(false);
      expect(res.detail).toContain('stale graphify-out');
      expect(res.remediation).toContain(join(repo, 'graphify-out'));
      await rm(repo, { recursive: true, force: true });
    });
  });

  describe('checkIntentSkills', () => {
    let repo: string;

    beforeEach(async () => {
      runCommand.mockReset();
      repo = await mkdtemp(join(tmpdir(), 'mm-doctor-intent-'));
      await mkdir(join(repo, 'node_modules', '.bin'), { recursive: true });
      await writeFile(join(repo, 'node_modules', '.bin', 'intent'), '#!/bin/sh\n', { mode: 0o755 });
    });
    afterEach(async () => {
      await rm(repo, { recursive: true, force: true });
    });

    it('says so when no forge repos are registered', async () => {
      const { checkIntentSkills } = await import('./doctor.js');
      const res = await checkIntentSkills({});
      expect(res.ok).toBe(true);
      expect(res.detail).toContain('no forge repos');
    });

    it('reports skill and package counts with repo names', async () => {
      runCommand.mockResolvedValue(
        ok(
          JSON.stringify({
            packages: [{ name: '@tanstack/db', version: '0.6.17', skillCount: 7 }],
            skills: [{ use: 'a' }, { use: 'b' }],
          }),
        ),
      );
      const { checkIntentSkills } = await import('./doctor.js');
      const res = await checkIntentSkills({ g: { repos: [repo] } });

      expect(res.ok).toBe(true);
      expect(res.detail).toContain('2 skills');
      expect(res.detail).toContain('@tanstack/db');
    });

    it('stays ok and reports skipped when the CLI is unavailable everywhere', async () => {
      const bare = await mkdtemp(join(tmpdir(), 'mm-doctor-bare-'));
      const { checkIntentSkills } = await import('./doctor.js');
      const res = await checkIntentSkills({ g: { repos: [bare] } });

      expect(res.ok).toBe(true);
      expect(res.detail).toMatch(/not available|skipped/i);
      await rm(bare, { recursive: true, force: true });
    });

    it('reports repos that scanned cleanly but expose nothing', async () => {
      runCommand.mockResolvedValue(ok(JSON.stringify({ packages: [], skills: [] })));
      const { checkIntentSkills } = await import('./doctor.js');
      const res = await checkIntentSkills({ g: { repos: [repo] } });

      expect(res.ok).toBe(true);
      expect(res.detail).toContain('no intent-enabled dependencies');
    });
  });

  describe('checkCodeRefsIntegrity', () => {
    let vault: string;
    let repo: string;

    beforeEach(async () => {
      vault = await mkdtemp(join(tmpdir(), 'mm-doctor-coderefs-'));
      repo = await mkdtemp(join(tmpdir(), 'mm-doctor-repo-'));
      await mkdir(join(vault, 'Work'), { recursive: true });
      await writeFile(join(repo, 'a.ts'), 'export function liveSymbol() {}\n');
      runCommand.mockImplementation(async (_cmd, args = []) => {
        const pattern = args.join(' ');
        if (pattern.includes('liveSymbol')) return ok('a.ts');
        return { stdout: '', stderr: '', ok: false, exitCode: 1 };
      });
    });
    afterEach(async () => {
      await rm(vault, { recursive: true, force: true });
      await rm(repo, { recursive: true, force: true });
    });

    it('ok when every ref resolves', async () => {
      const repoName = repo.split('/').pop() as string;
      await writeFile(
        join(vault, 'Work', 'n.md'),
        `---\ncode: ["${repoName}#liveSymbol"]\n---\n\nbody\n`,
      );
      const { checkCodeRefsIntegrity } = await import('./doctor.js');
      const res = await checkCodeRefsIntegrity(vault, { g: { repos: [repo] } });
      expect(res.ok).toBe(true);
    });

    it('flags missing symbols and unregistered repos with note context', async () => {
      const repoName = repo.split('/').pop() as string;
      await writeFile(
        join(vault, 'Work', 'n.md'),
        `---\ncode: ["${repoName}#goneSymbol", "ghost-repo#x"]\n---\n\nbody\n`,
      );
      const { checkCodeRefsIntegrity } = await import('./doctor.js');
      const res = await checkCodeRefsIntegrity(vault, { g: { repos: [repo] } });
      expect(res.ok).toBe(false);
      expect(res.detail).toContain(`Work/n.md: ${repoName}#goneSymbol missing`);
      expect(res.detail).toContain('Work/n.md: ghost-repo#x unresolvable-repo');
    });

    it('caps the detail at five offenders with a +N more suffix and gives remediation', async () => {
      const refs = Array.from({ length: 7 }, (_, i) => `"ghost-repo#sym${i}"`).join(', ');
      await writeFile(join(vault, 'Work', 'many.md'), `---\ncode: [${refs}]\n---\n\nbody\n`);
      const { checkCodeRefsIntegrity } = await import('./doctor.js');
      const res = await checkCodeRefsIntegrity(vault, { g: { repos: [repo] } });
      expect(res.ok).toBe(false);
      expect(res.detail).toContain('+2 more');
      expect(res.remediation).toBeTruthy();
    });

    it('names colliding stems by path rather than dropping one', async () => {
      const repoName = repo.split('/').pop() as string;
      await mkdir(join(vault, 'Plans'), { recursive: true });
      await writeFile(
        join(vault, 'Work', 'dup.md'),
        `---\ncode: ["${repoName}#goneOne"]\n---\n\nbody\n`,
      );
      await writeFile(
        join(vault, 'Plans', 'dup.md'),
        `---\ncode: ["${repoName}#goneTwo"]\n---\n\nbody\n`,
      );
      const { checkCodeRefsIntegrity } = await import('./doctor.js');
      const res = await checkCodeRefsIntegrity(vault, { g: { repos: [repo] } });
      expect(res.ok).toBe(false);
      expect(res.detail).toContain('goneOne');
      expect(res.detail).toContain('goneTwo');
    });

    it('ok on a vault with no code refs', async () => {
      await writeFile(join(vault, 'Work', 'plain.md'), '---\ntitle: x\n---\n\nbody\n');
      const { checkCodeRefsIntegrity } = await import('./doctor.js');
      const res = await checkCodeRefsIntegrity(vault, { g: { repos: [repo] } });
      expect(res.ok).toBe(true);
      expect(res.detail).toContain('no code refs');
    });
  });
});

describe('checkInstallManifest', () => {
  let claudeDir: string;

  beforeEach(async () => {
    claudeDir = await mkdtemp(join(tmpdir(), 'mm-manifest-'));
  });
  afterEach(async () => {
    await rm(claudeDir, { recursive: true, force: true });
  });

  function cfgWith(install: Config['install']): Config {
    return {
      version: 7,
      judge: { enabled: false, model: 'jev-1.13.0', logContent: false },
      flavor: 'scadrial',
      vaultPath: '/v',
      outputStylePriorValue: null,
      embeddings: { provider: 'local', baseURL: null },
      recall: { defaultTier: 'fast', httpEndpoint: null },
      verbose: false,
      mcp: { registered: [] },
      hooks: { claudeCode: false },
      forge: { groups: {} },
      memoryRouting: 'vault-only',
      skills: { eodHook: true, notifications: true },
      hosts: ['claude'],
      install,
    };
  }

  it('flags a recorded full install whose subagents are gone from disk', async () => {
    const { checkInstallManifest } = await import('./doctor.js');
    const res = checkInstallManifest(cfgWith({ profile: 'full', teams: false }), claudeDir);
    expect(res.ok).toBe(false);
    expect(res.detail).toContain('subagents');
  });

  it('flags recorded teams with no team commands on disk', async () => {
    await mkdir(join(claudeDir, 'agents'), { recursive: true });
    await writeFile(join(claudeDir, 'agents', 'architect.md'), 'x', 'utf8');
    const { checkInstallManifest } = await import('./doctor.js');
    const res = checkInstallManifest(cfgWith({ profile: 'full', teams: true }), claudeDir);
    expect(res.ok).toBe(false);
    expect(res.detail).toContain('team-');
  });

  it('passes when record and disk agree, including core on a fuller disk', async () => {
    await mkdir(join(claudeDir, 'agents'), { recursive: true });
    await writeFile(join(claudeDir, 'agents', 'architect.md'), 'x', 'utf8');
    const { checkInstallManifest } = await import('./doctor.js');
    expect(checkInstallManifest(cfgWith({ profile: 'full', teams: false }), claudeDir).ok).toBe(
      true,
    );
    expect(checkInstallManifest(cfgWith({ profile: 'core', teams: false }), claudeDir).ok).toBe(
      true,
    );
  });
});

describe('checkUpgradeState', () => {
  let tmp: string;
  let config: Config;
  const block = '<!-- metalmind:managed:begin -->\nrules\n<!-- metalmind:managed:end -->\n';

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'metalmind-upgrade-'));
    await mkdir(join(tmp, 'vault', 'Learnings'), { recursive: true });
    config = {
      version: 7,
      judge: { enabled: false, model: 'jev-1.13.0', logContent: false },
      flavor: 'scadrial',
      vaultPath: join(tmp, 'vault'),
      outputStylePriorValue: null,
      embeddings: { provider: 'local', baseURL: null },
      recall: { defaultTier: 'fast', httpEndpoint: null },
      verbose: false,
      mcp: { registered: [] },
      hooks: { claudeCode: false },
      memoryRouting: 'vault-only',
      skills: { eodHook: true, notifications: true },
      forge: { groups: {} },
      hosts: ['claude'],
      install: { profile: 'full', teams: false },
    };
  });

  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it('passes when the stamp matches the CLI, AGENTS.md has the block, and notes are typed', async () => {
    await writeFile(join(tmp, 'stamped-version'), '0.29.0\n', 'utf8');
    await writeFile(join(tmp, 'vault', 'AGENTS.md'), block, 'utf8');
    await writeFile(
      join(tmp, 'vault', 'Learnings', 'a.md'),
      '---\nkind: learning\ntype: learning\n---\n# A\n',
      'utf8',
    );
    const { checkUpgradeState } = await import('./doctor.js');
    const res = await checkUpgradeState(config, {
      markerFile: join(tmp, 'stamped-version'),
      current: '0.29.0',
    });
    expect(res.map((c) => [c.name, c.ok])).toEqual([
      ['stamped-version', true],
      ['vault-agents-md', true],
      ['note-types', true],
    ]);
  });

  it('flags an older stamp and a missing AGENTS.md block, and hints at untyped notes', async () => {
    await writeFile(join(tmp, 'stamped-version'), '0.27.1\n', 'utf8');
    await writeFile(
      join(tmp, 'vault', 'Learnings', 'a.md'),
      '---\nkind: learning\n---\n# A\n',
      'utf8',
    );
    const { checkUpgradeState } = await import('./doctor.js');
    const res = await checkUpgradeState(config, {
      markerFile: join(tmp, 'stamped-version'),
      current: '0.29.0',
    });
    const byName = Object.fromEntries(res.map((c) => [c.name, c]));
    expect(byName['stamped-version']?.ok).toBe(false);
    expect(byName['stamped-version']?.detail).toContain('0.27.1');
    expect(byName['vault-agents-md']?.ok).toBe(false);
    expect(byName['note-types']?.ok).toBe(true);
    expect(byName['note-types']?.detail).toContain('1 note');
    expect(byName['note-types']?.detail).toContain('backfill-type');
  });

  it('counts notes with no kind: and points at --from-folder', async () => {
    await writeFile(join(tmp, 'stamped-version'), '0.29.0\n', 'utf8');
    await writeFile(join(tmp, 'vault', 'Learnings', 'b.md'), '---\ntitle: B\n---\n# B\n', 'utf8');
    const { checkUpgradeState } = await import('./doctor.js');
    const res = await checkUpgradeState(config, {
      markerFile: join(tmp, 'stamped-version'),
      current: '0.29.0',
    });
    const types = res.find((c) => c.name === 'note-types');
    expect(types?.ok).toBe(true);
    expect(types?.detail).toContain('1 note without kind:');
    expect(types?.detail).toContain('backfill-type --from-folder');
  });
});

describe('checkAntigravityInstall', () => {
  let geminiDir: string;

  beforeEach(async () => {
    geminiDir = await mkdtemp(join(tmpdir(), 'mm-agy-doctor-'));
  });

  afterEach(async () => {
    await rm(geminiDir, { recursive: true, force: true });
  });

  it('passes when AGENTS.md has the block and the recall skill is present', async () => {
    await writeFile(
      join(geminiDir, 'AGENTS.md'),
      '<!-- metalmind:antigravity:agents:begin -->\nrules\n<!-- metalmind:antigravity:agents:end -->\n',
      'utf8',
    );
    await mkdir(join(geminiDir, 'config', 'skills', 'metalmind-recall'), { recursive: true });
    await writeFile(
      join(geminiDir, 'config', 'skills', 'metalmind-recall', 'SKILL.md'),
      '---\nname: metalmind-recall\n---\n',
      'utf8',
    );
    const { checkAntigravityInstall } = await import('./doctor.js');
    const res = await checkAntigravityInstall({ geminiDir });
    expect(res.every((c) => c.ok)).toBe(true);
  });

  it('fails when the Antigravity stamp is missing', async () => {
    const { checkAntigravityInstall } = await import('./doctor.js');
    const res = await checkAntigravityInstall({ geminiDir });
    expect(res.some((c) => !c.ok)).toBe(true);
  });
});

describe('checkGrokInstall', () => {
  let grokDir: string;

  beforeEach(async () => {
    grokDir = await mkdtemp(join(tmpdir(), 'mm-grok-doctor-'));
  });

  afterEach(async () => {
    await rm(grokDir, { recursive: true, force: true });
  });

  it('passes when Claude is also a host, without requiring Grok files', async () => {
    const { checkGrokInstall } = await import('./doctor.js');
    const res = await checkGrokInstall({ grokDir, claudeAlsoHost: true });
    expect(res).toEqual([
      {
        name: 'grok-via-claude',
        ok: true,
        detail: "Grok reads metalmind from Claude Code's files",
      },
    ]);
  });

  it('fails when grok-only files are missing', async () => {
    const { checkGrokInstall } = await import('./doctor.js');
    const res = await checkGrokInstall({ grokDir });
    expect(res.some((c) => !c.ok)).toBe(true);
  });
});
