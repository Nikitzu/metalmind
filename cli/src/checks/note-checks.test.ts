import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkHash,
  collectNoteChecks,
  readCheckState,
  resolveCheckCwd,
  runDoctorChecks,
  runNoteCheck,
  stateFilePath,
} from './note-checks.js';

describe('note checks', () => {
  let home: string;
  let vault: string;
  let repo: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'mm-checks-home-'));
    vault = await mkdtemp(join(tmpdir(), 'mm-checks-vault-'));
    repo = await mkdtemp(join(tmpdir(), 'mm-checks-repo-'));
    process.env.HOME = home;
    await mkdir(join(vault, 'Work'), { recursive: true });
    await mkdir(join(home, '.metalmind'), { recursive: true });
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
    await rm(vault, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  });

  async function note(name: string, fm: string, body = 'body'): Promise<void> {
    await writeFile(join(vault, 'Work', name), `---\n${fm}\n---\n\n${body}\n`, 'utf8');
  }

  it('collects string verify fields and ignores a decision check object', async () => {
    await note('claim.md', `verify: test -f ok\nverify_cwd: ${repo}`);
    await writeFile(
      join(vault, 'Work', 'rule.md'),
      '---\nkind: decision\ncheck: {"regex":"sh"}\n---\n\nrule\n',
      'utf8',
    );
    const checks = await collectNoteChecks(vault);
    expect(checks).toHaveLength(1);
    expect(checks[0]?.relPath).toBe('Work/claim.md');
    expect(checks[0]?.command).toBe('test -f ok');
  });

  it('resolves a relative verify_cwd against the vault and refuses a missing directory', async () => {
    await mkdir(join(vault, 'repos', 'app'), { recursive: true });
    expect(await resolveCheckCwd(vault, 'repos/app')).toBe(join(vault, 'repos', 'app'));
    expect(await resolveCheckCwd(vault, 'repos/missing')).toBeNull();
    expect(await resolveCheckCwd(vault, null)).toBeNull();
  });

  it('hashes command and directory together', () => {
    expect(checkHash('true', '/a')).not.toBe(checkHash('true', '/b'));
    expect(checkHash('true', '/a')).not.toBe(checkHash('false', '/a'));
    expect(checkHash('true', '/a')).toBe(checkHash('true', '/a'));
  });

  it('runs a command in the named directory with no input', async () => {
    await writeFile(join(repo, 'ok'), 'yes\n', 'utf8');
    const res = await runNoteCheck({
      command: 'test -f ok',
      cwd: repo,
      timeoutMs: 5_000,
    });
    expect(res.ok).toBe(true);
    expect(res.timedOut).toBe(false);
  });

  it('kills the process group on timeout', async () => {
    const started = Date.now();
    const res = await runNoteCheck({
      command: 'sleep 30',
      cwd: repo,
      timeoutMs: 300,
    });
    expect(res.timedOut).toBe(true);
    expect(res.ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('prints every check before running and runs nothing outside a terminal without --yes', async () => {
    await writeFile(join(repo, 'ok'), 'yes\n', 'utf8');
    await note('claim.md', `verify: test -f ok\nverify_cwd: ${repo}`);
    const ran: string[] = [];
    const res = await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: false,
      yes: false,
      run: async (opts) => {
        ran.push(opts.command);
        return runNoteCheck(opts);
      },
    });
    expect(res.lines.join('\n')).toContain('Work/claim.md');
    expect(res.lines.join('\n')).toContain('test -f ok');
    expect(res.lines.join('\n')).toContain(repo);
    expect(res.lines.join('\n')).toMatch(/nothing ran/i);
    expect(ran).toEqual([]);
    expect(res.exitCode).toBe(0);
  });

  it('asks once per note in a terminal and skips when the answer is no', async () => {
    await note('claim.md', `verify: test -f missing\nverify_cwd: ${repo}`);
    const asked: string[] = [];
    const res = await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: true,
      ask: async (check) => {
        asked.push(check.relPath);
        return false;
      },
    });
    expect(asked).toEqual(['Work/claim.md']);
    expect(res.skipped).toBe(1);
    expect(res.failed).toBe(0);
    expect(res.exitCode).toBe(0);
  });

  it('records a failed check without rewriting the note', async () => {
    await note('claim.md', `verify: test -f missing\nverify_cwd: ${repo}`);
    const before = await readFile(join(vault, 'Work', 'claim.md'), 'utf8');
    const res = await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: true,
      ask: async () => true,
      now: () => new Date('2026-12-23T10:00:00.000Z'),
    });
    expect(res.failed).toBe(1);
    expect(res.exitCode).toBe(1);
    expect(await readFile(join(vault, 'Work', 'claim.md'), 'utf8')).toBe(before);
    const state = await readCheckState(stateFilePath(home));
    expect(state.notes['Work/claim.md']?.status).toBe('failed');
    expect(state.notes['Work/claim.md']?.failedAt).toBe('2026-12-23');
  });

  it('reports cannot run when the working directory is missing and does not guess', async () => {
    await note('claim.md', 'verify: test -f ok');
    const ran: string[] = [];
    const res = await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: false,
      yes: true,
      run: async (opts) => {
        ran.push(opts.cwd);
        return runNoteCheck(opts);
      },
    });
    expect(res.couldNotRun).toBe(1);
    expect(ran).toEqual([]);
    expect(res.lines.join('\n')).toMatch(/cannot run/i);
  });

  it('re-asks when the command changed since the last approval', async () => {
    await writeFile(join(repo, 'ok'), 'yes\n', 'utf8');
    await note('claim.md', `verify: test -f ok\nverify_cwd: ${repo}`);
    await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: true,
      ask: async () => true,
    });
    await note('claim.md', `verify: test -f other\nverify_cwd: ${repo}`);
    const asked: string[] = [];
    const ran: string[] = [];
    const res = await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: true,
      ask: async (check) => {
        asked.push(check.command);
        return false;
      },
      run: async (opts) => {
        ran.push(opts.command);
        return runNoteCheck(opts);
      },
    });
    expect(asked).toEqual(['test -f other']);
    expect(ran).toEqual([]);
    expect(res.skipped).toBe(1);
  });

  it('does not reuse a remembered approval for a changed check even with --yes', async () => {
    await writeFile(join(repo, 'ok'), 'yes\n', 'utf8');
    await note('claim.md', `verify: test -f ok\nverify_cwd: ${repo}`);
    await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: true,
      ask: async () => true,
    });
    await note('claim.md', `verify: test -f other\nverify_cwd: ${repo}`);
    const ran: string[] = [];
    const res = await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: false,
      yes: true,
      run: async (opts) => {
        ran.push(opts.command);
        return runNoteCheck(opts);
      },
    });
    expect(ran).toEqual([]);
    expect(res.needsApproval).toBe(1);
    expect(res.lines.join('\n')).toMatch(/needs approval in a terminal/);
  });

  it('never-approved --yes outside a terminal does not run the command', async () => {
    await note('claim.md', `verify: touch ran\nverify_cwd: ${repo}`);
    const res = await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: false,
      yes: true,
    });
    await expect(access(join(repo, 'ran'))).rejects.toThrow();
    expect(res.lines.join('\n')).toMatch(/needs approval in a terminal/);
    expect(res.needsApproval).toBe(1);
    expect(res.passed).toBe(0);
    expect(res.failed).toBe(0);
    expect(res.exitCode).toBe(0);
  });

  it('approved in a terminal then --yes outside a terminal runs the command', async () => {
    await note('claim.md', `verify: touch ran\nverify_cwd: ${repo}`);
    await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: true,
      ask: async () => true,
    });
    await rm(join(repo, 'ran'), { force: true });
    const res = await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: false,
      yes: true,
    });
    await access(join(repo, 'ran'));
    expect(res.passed).toBe(1);
    expect(res.needsApproval).toBe(0);
  });

  it('changed after approval does not run with --yes outside a terminal', async () => {
    await note('claim.md', `verify: touch ran\nverify_cwd: ${repo}`);
    await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: true,
      ask: async () => true,
    });
    await note('claim.md', `verify: touch changed\nverify_cwd: ${repo}`);
    const res = await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: false,
      yes: true,
    });
    await expect(access(join(repo, 'changed'))).rejects.toThrow();
    expect(res.lines.join('\n')).toMatch(/needs approval in a terminal/);
    expect(res.needsApproval).toBe(1);
    expect(res.exitCode).toBe(0);
  });

  it('in a terminal --yes still asks for a check with no matching approval', async () => {
    await note('claim.md', `verify: touch ran\nverify_cwd: ${repo}`);
    const asked: string[] = [];
    const res = await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: true,
      yes: true,
      ask: async (check) => {
        asked.push(check.relPath);
        return false;
      },
    });
    expect(asked).toEqual(['Work/claim.md']);
    await expect(access(join(repo, 'ran'))).rejects.toThrow();
    expect(res.skipped).toBe(1);
  });

  it('runs a remembered approval in a terminal without asking again', async () => {
    await writeFile(join(repo, 'ok'), 'yes\n', 'utf8');
    await note('claim.md', `verify: test -f ok\nverify_cwd: ${repo}`);
    await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: true,
      ask: async () => true,
    });
    let asked = 0;
    const res = await runDoctorChecks({
      vaultPath: vault,
      home,
      isTTY: true,
      ask: async () => {
        asked += 1;
        return false;
      },
    });
    expect(asked).toBe(0);
    expect(res.passed).toBe(1);
  });
});
