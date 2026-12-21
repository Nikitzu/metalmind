import { existsSync } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { runCommand } from '../util/exec.js';
import { type UpgradeDeps, upgradeEngine } from './engine-upgrade.js';

export const ENGINE = { pkg: 'metamind-vault-rag', version: '1.1.0' } as const;
export const LEGACY_ENGINE_PACKAGE = 'metalmind-vault-rag';

export const ENGINE_STATE_DIR = join(homedir(), '.metalmind');
export const ENGINE_VENV = join(ENGINE_STATE_DIR, 'engine');
export const RECALL_LOG_PATH = join(ENGINE_STATE_DIR, 'recall-log.ndjson');
export const ENGINE_PYTHON_RANGE = '>=3.11,<3.15';

const engineBin = (name: string) => join(ENGINE_VENV, 'bin', `${ENGINE.pkg}-${name}`);
export const VAULT_RAG_SERVER_BIN = engineBin('server');
export const VAULT_RAG_WATCHER_BIN = engineBin('watcher');
export const VAULT_RAG_INDEXER_BIN = engineBin('indexer');
export const VAULT_RAG_DOCTOR_BIN = engineBin('doctor');

export function engineEnv(vaultPath?: string): Record<string, string> {
  return {
    VAULT_STATE_DIR: ENGINE_STATE_DIR,
    ORT_DISABLE_TELEMETRY: '1',
    ...(vaultPath ? { VAULT_PATH: vaultPath } : {}),
  };
}

export interface InstallVaultRagResult {
  installed: boolean;
  alreadyInstalled: boolean;
}

export async function installedToolVersion(pkg: string): Promise<string | null> {
  const res = await runCommand('uv', ['tool', 'list'], { timeoutMs: 10_000 });
  if (!res.ok) return null;
  for (const line of res.stdout.split('\n')) {
    const [name, version] = line.trim().split(/\s+/);
    if (name === pkg) return version?.replace(/^v/, '') ?? null;
  }
  return null;
}

async function engineVersionAt(venv: string): Promise<string | null> {
  const res = await runCommand(
    join(venv, 'bin', 'python'),
    ['-c', `import importlib.metadata as m; print(m.version('${ENGINE.pkg}'))`],
    { timeoutMs: 30_000 },
  );
  return res.ok ? res.stdout.trim() || null : null;
}

export async function installedEngineVersion(): Promise<string | null> {
  return engineVersionAt(ENGINE_VENV);
}

export type EngineDirDeps = Omit<
  UpgradeDeps,
  'answeringBefore' | 'restartWatcher' | 'recallAnswers'
>;

export function engineDirDeps(base: string = ENGINE_STATE_DIR): EngineDirDeps {
  const engine = join(base, 'engine');
  const next = join(base, 'engine.next');
  const prev = join(base, 'engine.prev');
  const drop = (dir: string) => rm(dir, { recursive: true, force: true });
  return {
    target: ENGINE.version,
    installedVersion: () => (existsSync(engine) ? engineVersionAt(engine) : Promise.resolve(null)),
    repairLeftovers: async () => {
      if (!existsSync(engine) && existsSync(prev)) await rename(prev, engine);
      await drop(next);
      await drop(prev);
    },
    build: async () => {
      const venv = await runCommand(
        'uv',
        ['venv', '--clear', '--relocatable', '--python', ENGINE_PYTHON_RANGE, next],
        { timeoutMs: 300_000 },
      );
      if (!venv.ok) throw new Error(`uv venv failed: ${venv.stderr || venv.stdout}`);
      const spec = `${ENGINE.pkg}==${ENGINE.version}`;
      const pip = await runCommand(
        'uv',
        ['pip', 'install', '--python', join(next, 'bin', 'python'), spec],
        { timeoutMs: 900_000 },
      );
      if (!pip.ok) throw new Error(`uv pip install ${spec} failed: ${pip.stderr || pip.stdout}`);
      const built = await engineVersionAt(next);
      if (built !== ENGINE.version) {
        throw new Error(`the new engine does not import (got ${built ?? 'nothing'})`);
      }
    },
    swap: async () => {
      if (existsSync(engine)) await rename(engine, prev);
      await rename(next, engine);
    },
    restore: async () => {
      if (!existsSync(prev)) return;
      await drop(engine);
      await rename(prev, engine);
    },
    dropNext: () => drop(next),
    dropPrev: () => drop(prev),
  };
}

export function describeFailure(r: {
  status: string;
  step: string;
  error: string;
  restoreError?: string;
}): string {
  if (r.status === 'rolled-back') {
    return `the engine ${r.step} step failed (${r.error}); the previous engine is still installed and serving`;
  }
  if (r.status === 'broken') {
    return `the engine ${r.step} step failed (${r.error}) and the previous engine could not be put back (${r.restoreError}). Recover with: rm -rf ~/.metalmind/engine && metalmind stamp`;
  }
  return `the engine ${r.step} step failed (${r.error})`;
}

export async function installVaultRag(
  base: string = ENGINE_STATE_DIR,
): Promise<InstallVaultRagResult> {
  const result = await upgradeEngine({
    ...engineDirDeps(base),
    answeringBefore: async () => false,
    restartWatcher: async () => {},
    recallAnswers: async () => true,
  });
  if (result.status === 'current') return { installed: false, alreadyInstalled: true };
  if (result.status === 'upgraded') return { installed: true, alreadyInstalled: false };
  throw new Error(describeFailure(result));
}

export async function resolveWatcherBinPath(): Promise<string> {
  if (!existsSync(VAULT_RAG_WATCHER_BIN)) {
    throw new Error(
      `${VAULT_RAG_WATCHER_BIN} not found; run metalmind stamp to install the engine`,
    );
  }
  return VAULT_RAG_WATCHER_BIN;
}

export async function uninstallVaultRag(): Promise<{ uninstalled: boolean }> {
  let uninstalled = existsSync(ENGINE_VENV);
  await rm(ENGINE_VENV, { recursive: true, force: true });
  if ((await installedToolVersion(LEGACY_ENGINE_PACKAGE)) !== null) {
    const res = await runCommand('uv', ['tool', 'uninstall', LEGACY_ENGINE_PACKAGE], {
      timeoutMs: 60_000,
    });
    uninstalled = uninstalled || res.ok;
  }
  return { uninstalled };
}
