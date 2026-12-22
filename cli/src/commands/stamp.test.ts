import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  readConfig: vi.fn(),
  writeConfig: vi.fn(),
  promptHosts: vi.fn(),
  hostsToPersist: vi.fn(() => []),
  setupVault: vi.fn(async () => ({ claudeMdAction: 'unchanged', agentsMdAction: 'unchanged' })),
  installAliases: vi.fn(async () => ({})),
  migrateEngine: vi.fn(async () => ({ status: 'none' })),
  upgradeEngineInPlace: vi.fn(async () => ({ status: 'current' })),
  resolveWatcherBinPath: vi.fn(async () => '/engine/bin/watcher'),
  installWatcher: vi.fn(async () => ({ unitPath: '/unit', wroteUnit: false })),
  applyCaptureHooks: vi.fn(async () => ({ changed: false })),
  stampClaudeMd: vi.fn(),
  installCodex: vi.fn(),
  installCursor: vi.fn(),
  installAntigravity: vi.fn(),
  installGrok: vi.fn(),
  stampClaudeDesktop: vi.fn(),
}));

vi.mock('@clack/prompts', () => ({
  intro: vi.fn(),
  outro: vi.fn(),
  cancel: vi.fn(),
  log: { step: vi.fn(), info: vi.fn(), warn: vi.fn(), success: vi.fn(), error: vi.fn() },
}));
vi.mock('../config.js', () => ({ readConfig: m.readConfig, writeConfig: m.writeConfig }));
vi.mock('../install/host-prompt.js', () => ({
  promptHosts: m.promptHosts,
  hostsToPersist: m.hostsToPersist,
}));
vi.mock('../install/vault.js', () => ({ setupVault: m.setupVault }));
vi.mock('../scribe/scribe.js', () => ({
  scribeBackfillType: vi.fn(async () => ({})),
  typeGapSummary: vi.fn(() => ''),
}));
vi.mock('../install/aliases.js', () => ({
  installAliases: m.installAliases,
  describeAliasSourcing: vi.fn(() => ''),
}));
vi.mock('../install/engine-migration.js', () => ({
  migrateEngine: m.migrateEngine,
  defaultMigrationDeps: vi.fn(),
  DEFAULT_RECALL_ENDPOINT: 'http://127.0.0.1:17317',
  upgradeEngineInPlace: m.upgradeEngineInPlace,
  upgradeReport: () => ({ warn: false, text: '  already current' }),
}));
vi.mock('../install/vault-rag.js', () => ({
  ENGINE: { pkg: 'metamind-vault-rag', version: '1.0.0' },
  resolveWatcherBinPath: m.resolveWatcherBinPath,
}));
vi.mock('../install/watcher.js', () => ({ installWatcher: m.installWatcher }));
vi.mock('../install/templates.js', () => ({
  stampClaudeMd: m.stampClaudeMd,
  copyClaudeTemplates: vi.fn(),
  copyClaudeHooks: vi.fn(),
}));
vi.mock('../install/settings.js', () => ({
  applyCaptureHooks: m.applyCaptureHooks,
  applyMemoryRouting: vi.fn(),
  applyMetalmindSessionStartHook: vi.fn(),
}));
vi.mock('../install/output-style-cleanup.js', () => ({ cleanupOutputStyle: vi.fn() }));
vi.mock('../install/codex.js', () => ({ installCodex: m.installCodex }));
vi.mock('../install/cursor.js', () => ({ installCursor: m.installCursor }));
vi.mock('../install/antigravity.js', () => ({ installAntigravity: m.installAntigravity }));
vi.mock('../install/grok.js', () => ({
  installGrok: m.installGrok,
  GROK_READS_CLAUDE_FILES: "Grok reads metalmind from Claude Code's files",
}));
vi.mock('../install/claude-desktop.js', () => ({ stampClaudeDesktop: m.stampClaudeDesktop }));
vi.mock('../install/auto-stamp.js', () => ({ writeStampedVersion: vi.fn() }));
vi.mock('./index-cmd.js', () => ({
  awaitIndexStatus: vi.fn(async () => null),
  promptRebuildIfStale: vi.fn(),
}));

describe('stamp with no host found', () => {
  beforeEach(() => {
    for (const fn of Object.values(m)) fn.mockClear();
    m.readConfig.mockResolvedValue({
      vaultPath: '/vault',
      flavor: 'classic',
      hosts: ['claude'],
      recall: { defaultTier: 'fast', httpEndpoint: null },
    });
    m.promptHosts.mockResolvedValue({ cancelled: false, hosts: [] });
  });

  it('still refreshes the engine and the watcher, and stamps no host', async () => {
    const { stamp } = await import('./stamp.js');
    await stamp({ noPrompt: true });

    expect(m.setupVault).toHaveBeenCalled();
    expect(m.installAliases).toHaveBeenCalled();
    expect(m.upgradeEngineInPlace).toHaveBeenCalledWith('/vault', 'http://127.0.0.1:17317');
    expect(m.installWatcher).toHaveBeenCalledWith(
      expect.objectContaining({ vaultPath: '/vault', watcherBin: '/engine/bin/watcher' }),
    );
    for (const hostStep of [
      m.stampClaudeMd,
      m.installCodex,
      m.installCursor,
      m.installAntigravity,
      m.stampClaudeDesktop,
    ]) {
      expect(hostStep).not.toHaveBeenCalled();
    }
    expect(m.writeConfig).not.toHaveBeenCalled();
    expect(m.applyCaptureHooks).not.toHaveBeenCalled();
  });
});

describe('stamp keeps the compaction hooks in line with the config', () => {
  beforeEach(() => {
    for (const fn of Object.values(m)) fn.mockClear();
    m.promptHosts.mockResolvedValue({ cancelled: false, hosts: ['claude'] });
  });

  it.each([
    [{ enabled: true }, true],
    [undefined, false],
  ])('capture %o -> hooks %s', async (capture, expected) => {
    m.readConfig.mockResolvedValue({
      vaultPath: '/vault',
      flavor: 'classic',
      hosts: ['claude'],
      recall: { defaultTier: 'fast', httpEndpoint: null },
      memoryRouting: 'vault-only',
      skills: { eodHook: false, notifications: false },
      judge: { enabled: false, model: 'jev-1.13.0', logContent: false },
      install: { profile: 'core', teams: false },
      outputStylePriorValue: null,
      capture,
    });
    const templates = await import('../install/templates.js');
    vi.mocked(templates.copyClaudeTemplates).mockResolvedValue({ copied: [] } as never);
    vi.mocked(templates.stampClaudeMd).mockResolvedValue({ blockAction: 'unchanged' } as never);
    vi.mocked(templates.copyClaudeHooks).mockResolvedValue({
      hookCommand: 'bash x',
      action: 'unchanged',
    } as never);
    const settings = await import('../install/settings.js');
    vi.mocked(settings.applyMemoryRouting).mockResolvedValue({ changed: false } as never);
    vi.mocked(settings.applyMetalmindSessionStartHook).mockResolvedValue({
      changed: false,
    } as never);
    const style = await import('../install/output-style-cleanup.js');
    vi.mocked(style.cleanupOutputStyle).mockResolvedValue({ cleaned: false } as never);
    const { stamp } = await import('./stamp.js');
    await stamp({ noPrompt: true });
    expect(m.applyCaptureHooks).toHaveBeenCalledWith(expected);
  });
});

describe('stamp writes Antigravity files', () => {
  beforeEach(() => {
    for (const fn of Object.values(m)) fn.mockClear();
    m.readConfig.mockResolvedValue({
      vaultPath: '/vault',
      flavor: 'classic',
      hosts: ['antigravity'],
      recall: { defaultTier: 'fast', httpEndpoint: null },
      skills: { eodHook: true, notifications: true },
      install: { profile: 'core', teams: false },
    });
    m.promptHosts.mockResolvedValue({ cancelled: false, hosts: ['antigravity'] });
    m.installAntigravity.mockResolvedValue({ agentsMd: 'created', skills: ['metalmind-recall'] });
  });

  it('calls installAntigravity when antigravity is chosen', async () => {
    const { stamp } = await import('./stamp.js');
    await stamp({ noPrompt: true, skipWatcher: true });
    expect(m.installAntigravity).toHaveBeenCalled();
  });
});

describe('stamp Grok host', () => {
  beforeEach(() => {
    for (const fn of Object.values(m)) fn.mockClear();
    m.readConfig.mockResolvedValue({
      vaultPath: '/vault',
      flavor: 'classic',
      hosts: ['grok'],
      recall: { defaultTier: 'fast', httpEndpoint: null },
      skills: { eodHook: true, notifications: true },
      install: { profile: 'core', teams: false },
    });
    m.installGrok.mockResolvedValue({ skipped: false, skills: ['metalmind-recall'] });
  });

  it('calls installGrok when grok is chosen', async () => {
    m.promptHosts.mockResolvedValue({ cancelled: false, hosts: ['grok'] });
    const { stamp } = await import('./stamp.js');
    await stamp({ noPrompt: true, skipWatcher: true });
    expect(m.installGrok).toHaveBeenCalled();
  });

  it('prints that Grok reads Claude files when both hosts are chosen', async () => {
    m.promptHosts.mockResolvedValue({ cancelled: false, hosts: ['claude', 'grok'] });
    m.installGrok.mockResolvedValue({ skipped: true, skills: [] });
    m.readConfig.mockResolvedValue({
      vaultPath: '/vault',
      flavor: 'classic',
      hosts: ['claude', 'grok'],
      recall: { defaultTier: 'fast', httpEndpoint: null },
      memoryRouting: 'vault-only',
      skills: { eodHook: false, notifications: false },
      judge: { enabled: false, model: 'jev-1.13.0', logContent: false },
      install: { profile: 'core', teams: false },
      outputStylePriorValue: null,
    });
    const templates = await import('../install/templates.js');
    vi.mocked(templates.copyClaudeTemplates).mockResolvedValue({ copied: [] } as never);
    vi.mocked(templates.stampClaudeMd).mockResolvedValue({ blockAction: 'unchanged' } as never);
    vi.mocked(templates.copyClaudeHooks).mockResolvedValue({
      hookCommand: 'bash x',
      action: 'unchanged',
    } as never);
    const settings = await import('../install/settings.js');
    vi.mocked(settings.applyMemoryRouting).mockResolvedValue({ changed: false } as never);
    vi.mocked(settings.applyMetalmindSessionStartHook).mockResolvedValue({
      changed: false,
    } as never);
    const style = await import('../install/output-style-cleanup.js');
    vi.mocked(style.cleanupOutputStyle).mockResolvedValue({ cleaned: false } as never);
    const { log } = await import('@clack/prompts');
    const { stamp } = await import('./stamp.js');
    await stamp({ noPrompt: true, skipWatcher: true });
    expect(m.installGrok).toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith("Grok reads metalmind from Claude Code's files");
  });
});
