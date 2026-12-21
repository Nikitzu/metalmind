import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandResult } from '../util/exec.js';

const runCommand = vi.hoisted(() =>
  vi.fn<(cmd: string, args?: string[], opts?: { timeoutMs?: number }) => Promise<CommandResult>>(),
);

vi.mock('../util/exec.js', () => ({ runCommand }));

function ok(stdout = ''): CommandResult {
  return { stdout, stderr: '', ok: true, exitCode: 0 };
}

describe('systemd watcher', () => {
  let tmp: string;
  let templatesDir: string;
  let systemdUserDir: string;

  const serviceTemplate = `[Unit]
Description=test
[Service]
ExecStart={{WATCHER_BIN}}
Environment=VAULT_PATH={{VAULT_PATH}}
Environment=PATH={{PATH_VALUE}}
`;

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'metalmind-systemd-'));
    templatesDir = join(tmp, 'templates');
    systemdUserDir = join(tmp, 'systemd-user');
    await mkdir(join(templatesDir, 'systemd'), { recursive: true });
    await writeFile(
      join(templatesDir, 'systemd', 'metalmind-vault-indexer.service.template'),
      serviceTemplate,
      'utf8',
    );
    runCommand.mockReset();
  });

  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it('carries the recall log setting into the real unit, so stamp keeps it', async () => {
    runCommand.mockResolvedValue(ok());
    const { getTemplatesDir } = await import('../util/paths.js');
    const { installSystemdWatcher } = await import('./systemd.js');
    const base = {
      vaultPath: '/v',
      watcherBin: '/w',
      templatesDir: getTemplatesDir(),
      systemdUserDir,
    };

    const on = await installSystemdWatcher({ ...base, recallLogPath: '/s/recall-log.ndjson' });
    expect(await readFile(on.servicePath, 'utf8')).toContain(
      'Environment=VAULT_RECALL_LOG_PATH=/s/recall-log.ndjson',
    );
    const off = await installSystemdWatcher(base);
    expect(await readFile(off.servicePath, 'utf8')).toContain(
      'Environment=VAULT_RECALL_LOG_PATH=\n',
    );
  });

  it('carries the token setting into the real unit, and writes 0 by default', async () => {
    runCommand.mockResolvedValue(ok());
    const { getTemplatesDir } = await import('../util/paths.js');
    const { installSystemdWatcher } = await import('./systemd.js');
    const base = {
      vaultPath: '/v',
      watcherBin: '/w',
      templatesDir: getTemplatesDir(),
      systemdUserDir,
    };

    const on = await installSystemdWatcher({ ...base, requireToken: true });
    expect(await readFile(on.servicePath, 'utf8')).toContain(
      'Environment=VAULT_RECALL_REQUIRE_TOKEN=1\n',
    );
    const off = await installSystemdWatcher(base);
    expect(await readFile(off.servicePath, 'utf8')).toContain(
      'Environment=VAULT_RECALL_REQUIRE_TOKEN=0\n',
    );
    expect(await readFile(off.servicePath, 'utf8')).toContain(
      'Environment=ORT_DISABLE_TELEMETRY=1\n',
    );
  });

  it('renders service file with vaultPath + watcherBin substituted', async () => {
    runCommand
      .mockResolvedValueOnce(ok()) // daemon-reload
      .mockResolvedValueOnce(ok()); // enable --now

    const { installSystemdWatcher } = await import('./systemd.js');
    const result = await installSystemdWatcher({
      vaultPath: '/home/alice/Knowledge',
      watcherBin: '/home/alice/.local/bin/metamind-vault-rag-watcher',
      templatesDir,
      systemdUserDir,
    });

    expect(result.wroteService).toBe(true);
    expect(result.enabled).toBe(true);
    const contents = await readFile(result.servicePath, 'utf8');
    expect(contents).toContain('ExecStart=/home/alice/.local/bin/metamind-vault-rag-watcher');
    expect(contents).toContain('VAULT_PATH=/home/alice/Knowledge');
    expect(contents).not.toContain('{{');
  });

  it('overwrites stale service on re-install and restarts it', async () => {
    await mkdir(systemdUserDir, { recursive: true });
    const servicePath = join(systemdUserDir, 'metalmind-vault-indexer.service');
    await writeFile(servicePath, '# stale\n', 'utf8');
    runCommand.mockResolvedValue(ok());

    const { installSystemdWatcher } = await import('./systemd.js');
    const result = await installSystemdWatcher({
      vaultPath: '/v',
      watcherBin: '/b',
      templatesDir,
      systemdUserDir,
    });

    expect(result.wroteService).toBe(true);
    const contents = await readFile(servicePath, 'utf8');
    expect(contents).not.toBe('# stale\n');
    expect(contents).toContain('ExecStart=/b');
    // daemon-reload, enable --now, restart - three systemctl calls on stale-rewrite.
    const cmds = runCommand.mock.calls.map((c) => c[1]?.[1]);
    expect(cmds).toContain('daemon-reload');
    expect(cmds).toContain('enable');
    expect(cmds).toContain('restart');
  });

  it('reports wroteService=false when the rendered template matches the existing service', async () => {
    await mkdir(systemdUserDir, { recursive: true });
    const servicePath = join(systemdUserDir, 'metalmind-vault-indexer.service');
    const identical = serviceTemplate
      .replace(/\{\{WATCHER_BIN\}\}/g, '/b')
      .replace(/\{\{PATH_VALUE\}\}/g, process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin')
      .replace(/\{\{VAULT_PATH\}\}/g, '/v');
    await writeFile(servicePath, identical, 'utf8');
    runCommand.mockResolvedValue(ok());

    const { installSystemdWatcher } = await import('./systemd.js');
    const result = await installSystemdWatcher({
      vaultPath: '/v',
      watcherBin: '/b',
      templatesDir,
      systemdUserDir,
    });

    expect(result.wroteService).toBe(false);
    const cmds = runCommand.mock.calls.map((c) => c[1]?.[1]);
    expect(cmds).not.toContain('restart');
  });

  it('forceRestart restarts even when the unit file is unchanged', async () => {
    await mkdir(systemdUserDir, { recursive: true });
    const servicePath = join(systemdUserDir, 'metalmind-vault-indexer.service');
    const identical = serviceTemplate
      .replace(/\{\{WATCHER_BIN\}\}/g, '/b')
      .replace(/\{\{PATH_VALUE\}\}/g, process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin')
      .replace(/\{\{VAULT_PATH\}\}/g, '/v');
    await writeFile(servicePath, identical, 'utf8');
    runCommand.mockResolvedValue(ok());

    const { installSystemdWatcher } = await import('./systemd.js');
    const result = await installSystemdWatcher({
      vaultPath: '/v',
      watcherBin: '/b',
      templatesDir,
      systemdUserDir,
      forceRestart: true,
    });

    expect(result.wroteService).toBe(false);
    const cmds = runCommand.mock.calls.map((c) => c[1]?.[1]);
    expect(cmds).toContain('restart');
  });

  it('skipEnable writes service without starting', async () => {
    const { installSystemdWatcher } = await import('./systemd.js');
    const result = await installSystemdWatcher({
      vaultPath: '/v',
      watcherBin: '/b',
      templatesDir,
      systemdUserDir,
      skipEnable: true,
    });

    expect(result.wroteService).toBe(true);
    expect(result.enabled).toBe(false);
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('uninstall disables + removes the service file', async () => {
    await mkdir(systemdUserDir, { recursive: true });
    const servicePath = join(systemdUserDir, 'metalmind-vault-indexer.service');
    await writeFile(servicePath, '# exists', 'utf8');
    runCommand
      .mockResolvedValueOnce(ok()) // disable --now
      .mockResolvedValueOnce(ok()); // daemon-reload

    const { uninstallSystemdWatcher } = await import('./systemd.js');
    const result = await uninstallSystemdWatcher({ systemdUserDir });

    expect(result.disabled).toBe(true);
    expect(result.removedService).toBe(true);
    expect(existsSync(servicePath)).toBe(false);
  });

  it('uninstall is a no-op when service is absent', async () => {
    const { uninstallSystemdWatcher } = await import('./systemd.js');
    const result = await uninstallSystemdWatcher({ systemdUserDir });

    expect(result.disabled).toBe(false);
    expect(result.removedService).toBe(false);
    expect(runCommand).not.toHaveBeenCalled();
  });
});
