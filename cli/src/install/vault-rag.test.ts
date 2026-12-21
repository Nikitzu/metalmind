import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandResult } from '../util/exec.js';

const runCommand = vi.hoisted(() =>
  vi.fn<(cmd: string, args: string[], opts?: unknown) => Promise<CommandResult>>(),
);

vi.mock('../util/exec.js', () => ({
  runCommand,
}));

const rm = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('node:fs/promises', async (orig) => ({
  ...(await orig<typeof import('node:fs/promises')>()),
  rm,
}));

function mockResult(partial: Partial<CommandResult>): CommandResult {
  return { stdout: '', stderr: '', ok: true, exitCode: 0, ...partial };
}

const { ENGINE, ENGINE_VENV, engineEnv, uninstallVaultRag } = await import('./vault-rag.js');

describe('uninstallVaultRag', () => {
  beforeEach(() => {
    runCommand.mockReset();
    rm.mockReset();
  });

  it('removes its own environment and the legacy engine, and leaves the shared tool alone', async () => {
    const list = mockResult({ stdout: `${ENGINE.pkg} v1.0.0\nmetalmind-vault-rag v0.11.1\n` });
    runCommand.mockImplementation(async (_cmd, args) =>
      args?.[1] === 'list' ? list : mockResult({}),
    );
    const r = await uninstallVaultRag();
    expect(r.uninstalled).toBe(true);
    expect(rm).toHaveBeenCalledWith(ENGINE_VENV, { recursive: true, force: true });
    const removed = runCommand.mock.calls
      .filter((c) => c[1]?.[1] === 'uninstall')
      .map((c) => c[1][2]);
    expect(removed).toEqual(['metalmind-vault-rag']);
  });
});

describe('engineEnv', () => {
  it('points the engine at metalmind state and the vault', () => {
    const env = engineEnv('/v');
    expect(env.VAULT_PATH).toBe('/v');
    expect(env.VAULT_STATE_DIR).toMatch(/\.metalmind$/);
  });

  it('disables ONNX Runtime telemetry so a :memory: fallback cannot write a sidecar', () => {
    expect(engineEnv('/v').ORT_DISABLE_TELEMETRY).toBe('1');
  });
});

describe('ENGINE pin', () => {
  it('installs metamind-vault-rag 1.2.0, the as-of release', () => {
    expect(ENGINE.pkg).toBe('metamind-vault-rag');
    expect(ENGINE.version).toBe('1.2.0');
  });
});
