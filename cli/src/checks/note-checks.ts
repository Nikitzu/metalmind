import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { frontmatterString, readNoteFrontmatter } from '../scribe/frontmatter.js';

export const CHECK_TIMEOUT_MS = 60_000;
export const EXCERPT_CHARS = 240;

const SKIP_DIRS = new Set(['.obsidian', '.metalmind-stack', '.trash', '.git']);

export interface NoteCheck {
  relPath: string;
  command: string;
  cwdRaw: string | null;
  cwd: string | null;
}

export interface CheckRecord {
  hash: string;
  approved: boolean;
  status: 'passed' | 'failed';
  checkedAt: string;
  failedAt: string | null;
  excerpt: string;
}

export interface CheckState {
  notes: Record<string, CheckRecord>;
}

export interface RunCheckOpts {
  command: string;
  cwd: string;
  timeoutMs: number;
}

export interface RunCheckResult {
  ok: boolean;
  timedOut: boolean;
  excerpt: string;
  exitCode: number | null;
}

export interface DoctorChecksOpts {
  vaultPath: string;
  home?: string;
  yes?: boolean;
  isTTY?: boolean;
  timeoutMs?: number;
  now?: () => Date;
  ask?: (check: NoteCheck) => Promise<boolean>;
  run?: (opts: RunCheckOpts) => Promise<RunCheckResult>;
}

export interface DoctorChecksResult {
  lines: string[];
  passed: number;
  failed: number;
  couldNotRun: number;
  skipped: number;
  needsApproval: number;
  exitCode: number;
}

export function checkHash(command: string, cwd: string): string {
  return createHash('sha256').update(`${command}\0${cwd}`).digest('hex');
}

export function stateFilePath(home = homedir()): string {
  return join(home, '.metalmind', 'note-checks.json');
}

export async function resolveCheckCwd(
  vaultPath: string,
  raw: string | null,
): Promise<string | null> {
  if (!raw?.trim()) return null;
  const abs = isAbsolute(raw) ? resolve(raw) : resolve(vaultPath, raw);
  try {
    const info = await stat(abs);
    return info.isDirectory() ? abs : null;
  } catch {
    return null;
  }
}

export async function collectNoteChecks(vaultPath: string): Promise<NoteCheck[]> {
  const out: NoteCheck[] = [];
  const walk = async (dir: string): Promise<void> => {
    let items: import('node:fs').Dirent[];
    try {
      items = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      const full = join(dir, item.name);
      if (item.isDirectory()) {
        if (!SKIP_DIRS.has(item.name)) await walk(full);
        continue;
      }
      if (item.isSymbolicLink() || !item.name.endsWith('.md')) continue;
      const fm = await readNoteFrontmatter(full);
      const command = frontmatterString(fm, 'verify');
      if (!command?.trim()) continue;
      const cwdRaw = frontmatterString(fm, 'verify_cwd');
      out.push({
        relPath: relative(vaultPath, full),
        command: command.trim(),
        cwdRaw,
        cwd: await resolveCheckCwd(vaultPath, cwdRaw),
      });
    }
  };
  await walk(vaultPath);
  out.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return out;
}

export async function readCheckState(path: string): Promise<CheckState> {
  try {
    const raw = JSON.parse(await readFile(path, 'utf8')) as CheckState;
    if (!raw || typeof raw !== 'object' || !raw.notes || typeof raw.notes !== 'object') {
      return { notes: {} };
    }
    return { notes: raw.notes };
  } catch {
    return { notes: {} };
  }
}

async function writeCheckState(path: string, state: CheckState): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

export async function runNoteCheck(opts: RunCheckOpts): Promise<RunCheckResult> {
  return new Promise((resolveResult) => {
    const child = spawn('/bin/sh', ['-c', opts.command], {
      cwd: opts.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    let excerpt = '';
    let timedOut = false;
    const take = (chunk: Buffer | string): void => {
      if (excerpt.length >= EXCERPT_CHARS) return;
      excerpt = `${excerpt}${chunk.toString('utf8')}`.slice(0, EXCERPT_CHARS);
    };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
    }, opts.timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolveResult({
        ok: !timedOut && code === 0,
        timedOut,
        excerpt: timedOut ? `timed out after ${opts.timeoutMs}ms` : excerpt,
        exitCode: code,
      });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolveResult({
        ok: false,
        timedOut,
        excerpt: err.message.slice(0, EXCERPT_CHARS),
        exitCode: null,
      });
    });
  });
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export async function runDoctorChecks(opts: DoctorChecksOpts): Promise<DoctorChecksResult> {
  const home = opts.home ?? homedir();
  const timeoutMs = opts.timeoutMs ?? CHECK_TIMEOUT_MS;
  const now = opts.now ?? (() => new Date());
  const run = opts.run ?? runNoteCheck;
  const checks = await collectNoteChecks(opts.vaultPath);
  const lines: string[] = [];
  for (const check of checks) {
    lines.push(check.relPath);
    lines.push(`  command: ${check.command}`);
    lines.push(`  cwd: ${check.cwd ?? `${check.cwdRaw ?? '(none)'} (cannot run)`}`);
  }
  if (checks.length === 0) lines.push('No note checks found.');

  const isTTY = opts.isTTY ?? false;
  if (!isTTY && !opts.yes) {
    lines.push(
      'nothing ran: approve these checks in a terminal first, then --yes runs the approved ones here',
    );
    return {
      lines,
      passed: 0,
      failed: 0,
      couldNotRun: checks.filter((c) => !c.cwd).length,
      skipped: checks.filter((c) => c.cwd).length,
      needsApproval: 0,
      exitCode: 0,
    };
  }

  const statePath = stateFilePath(home);
  const state = await readCheckState(statePath);
  let passed = 0;
  let failed = 0;
  let couldNotRun = 0;
  let skipped = 0;
  let needsApproval = 0;

  for (const check of checks) {
    if (!check.cwd) {
      couldNotRun += 1;
      lines.push(`${check.relPath}: cannot run`);
      continue;
    }
    const hash = checkHash(check.command, check.cwd);
    const prev = state.notes[check.relPath];
    const remembered = Boolean(prev?.approved && prev.hash === hash);

    if (!isTTY && !remembered) {
      needsApproval += 1;
      lines.push(`${check.relPath}: needs approval in a terminal`);
      continue;
    }

    let approved = remembered;
    if (!approved) {
      approved = opts.ask ? await opts.ask(check) : false;
    }
    if (!approved) {
      skipped += 1;
      lines.push(`${check.relPath}: skipped`);
      continue;
    }

    const result = await run({ command: check.command, cwd: check.cwd, timeoutMs });
    const day = isoDay(now());
    if (result.ok) {
      passed += 1;
      lines.push(`${check.relPath}: passed`);
      state.notes[check.relPath] = {
        hash,
        approved: true,
        status: 'passed',
        checkedAt: day,
        failedAt: null,
        excerpt: result.excerpt,
      };
    } else {
      failed += 1;
      lines.push(`${check.relPath}: failed${result.timedOut ? ' (timed out)' : ''}`);
      state.notes[check.relPath] = {
        hash,
        approved: true,
        status: 'failed',
        checkedAt: day,
        failedAt: day,
        excerpt: result.excerpt,
      };
    }
  }

  await writeCheckState(statePath, state);
  lines.push(
    `passed: ${passed}  failed: ${failed}  could not run: ${couldNotRun}  skipped: ${skipped}  needs approval: ${needsApproval}`,
  );
  return {
    lines,
    passed,
    failed,
    couldNotRun,
    skipped,
    needsApproval,
    exitCode: failed > 0 ? 1 : 0,
  };
}

export async function failedChecksByPath(
  home = homedir(),
): Promise<Map<string, { failedAt: string }>> {
  const state = await readCheckState(stateFilePath(home));
  const out = new Map<string, { failedAt: string }>();
  for (const [rel, rec] of Object.entries(state.notes)) {
    if (rec.status === 'failed' && rec.failedAt) out.set(rel, { failedAt: rec.failedAt });
  }
  return out;
}
