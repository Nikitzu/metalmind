import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  readConfig: vi.fn(async () => null),
  writeConfig: vi.fn(async () => undefined),
  detectPrereqs: vi.fn(async () => [{ name: 'uv', ok: true, detail: 'ok' }]),
  setupVault: vi.fn(async () => ({
    vaultPath: '/tmp/mm-wizard-vault',
    claudeMdAction: 'unchanged',
    agentsMdAction: 'unchanged',
    createdFolders: [],
  })),
  setupVaultGit: vi.fn(async () => ({ action: 'already-tracked' })),
  installVaultRag: vi.fn(async () => ({ alreadyInstalled: true, installed: false })),
  promptHosts: vi.fn(async () => ({ hosts: ['antigravity'], cancelled: false })),
  installAntigravity: vi.fn(async () => ({ agentsMd: 'created', skills: ['metalmind-recall'] })),
  installGrok: vi.fn(async () => ({ skipped: false, skills: ['metalmind-recall'] })),
  installCodex: vi.fn(),
  installCursor: vi.fn(),
  installAliases: vi.fn(async () => ({})),
  appendGlobalGitignore: vi.fn(async () => ({ added: [], path: '/tmp/gitignore' })),
  removeGraphifyResidue: vi.fn(async () => ({ removedAnything: false })),
}));

vi.mock('@clack/prompts', () => ({
  intro: vi.fn(),
  outro: vi.fn(),
  cancel: vi.fn(),
  confirm: vi.fn(),
  select: vi.fn(),
  password: vi.fn(),
  isCancel: vi.fn(() => false),
  log: { step: vi.fn(), info: vi.fn(), warn: vi.fn(), success: vi.fn(), error: vi.fn() },
}));
vi.mock('../config.js', () => ({
  readConfig: m.readConfig,
  writeConfig: m.writeConfig,
  CURRENT_CONFIG_VERSION: 7,
  JUDGE_MODEL: 'jev-1.13.0',
}));
vi.mock('../flavor.js', () => ({ configuredFlavor: () => 'classic' }));
vi.mock('../judge/client.js', () => ({
  resolveJudgeKey: vi.fn(async () => ({ key: null })),
  storeJudgeKey: vi.fn(),
}));
vi.mock('../capture/init-choice.js', () => ({
  decideCapture: vi.fn(async () => false),
}));
vi.mock('./aliases.js', () => ({
  installAliases: m.installAliases,
  describeAliasSourcing: vi.fn(() => ''),
}));
vi.mock('./claude-desktop.js', () => ({ stampClaudeDesktop: vi.fn() }));
vi.mock('./codex.js', () => ({ installCodex: m.installCodex }));
vi.mock('./cursor.js', () => ({ installCursor: m.installCursor }));
vi.mock('./antigravity.js', () => ({ installAntigravity: m.installAntigravity }));
vi.mock('./grok.js', () => ({
  installGrok: m.installGrok,
  GROK_READS_CLAUDE_FILES: "Grok reads metalmind from Claude Code's files",
}));
vi.mock('./engine-migration.js', () => ({
  DEFAULT_RECALL_ENDPOINT: 'http://127.0.0.1:17317',
  upgradeEngineInPlace: vi.fn(),
  upgradeReport: () => ({ warn: false, text: 'ok' }),
}));
vi.mock('./git.js', () => ({ setupVaultGit: m.setupVaultGit }));
vi.mock('./graphify-legacy.js', () => ({ removeGraphifyResidue: m.removeGraphifyResidue }));
vi.mock('./host-prompt.js', () => ({ promptHosts: m.promptHosts }));
vi.mock('./mcp.js', () => ({
  registerMcpServers: vi.fn(async () => ({ added: [], skipped: [] })),
}));
vi.mock('./output-style-cleanup.js', () => ({
  cleanupOutputStyle: vi.fn(async () => ({ cleaned: false })),
}));
vi.mock('./prereqs.js', () => ({ detectPrereqs: m.detectPrereqs }));
vi.mock('./profile.js', () => ({
  resolveProfile: () => 'core',
  resolveTeams: () => false,
}));
vi.mock('./serena.js', () => ({ installSerena: vi.fn() }));
vi.mock('./settings.js', () => ({
  applyAgentTeams: vi.fn(async () => ({ owned: [], changed: false })),
  applyCaptureHooks: vi.fn(async () => ({ changed: false })),
  applyMemoryRouting: vi.fn(async () => ({ owned: false, changed: false, settingsPath: '/tmp/s' })),
  applyMetalmindSessionStartHook: vi.fn(async () => ({ changed: false })),
}));
vi.mock('./templates.js', () => ({
  appendGlobalGitignore: m.appendGlobalGitignore,
  copyClaudeHooks: vi.fn(async () => ({
    action: 'unchanged',
    hookScriptPath: '/tmp/hook',
    hookCommand: 'bash x',
  })),
  copyClaudeTemplates: vi.fn(async () => ({ copied: [], backedUp: [] })),
  stampClaudeMd: vi.fn(async () => ({
    starterWritten: false,
    path: '/tmp/CLAUDE.md',
    blockAction: 'unchanged',
  })),
}));
vi.mock('./uv.js', () => ({ installUv: vi.fn(), UV_INSTALL_COMMAND: 'uv' }));
vi.mock('./vault.js', () => ({
  promptVaultPath: vi.fn(),
  setupVault: m.setupVault,
}));
vi.mock('./vault-rag.js', () => ({
  describeFailure: vi.fn(),
  ENGINE: { pkg: 'metamind-vault-rag', version: '1.0.0' },
  installVaultRag: m.installVaultRag,
  resolveWatcherBinPath: vi.fn(),
}));
vi.mock('./watcher.js', () => ({ installWatcher: vi.fn() }));

describe('init writes Antigravity files', () => {
  beforeEach(() => {
    for (const fn of Object.values(m)) fn.mockClear();
    m.readConfig.mockResolvedValue(null);
    m.detectPrereqs.mockResolvedValue([{ name: 'uv', ok: true, detail: 'ok' }]);
    m.promptHosts.mockResolvedValue({ hosts: ['antigravity'], cancelled: false });
    m.installAntigravity.mockResolvedValue({
      agentsMd: 'created',
      skills: ['metalmind-recall'],
    });
  });

  it('calls installAntigravity when init chooses antigravity', async () => {
    const { runWizard } = await import('./wizard.js');
    await runWizard({
      vaultPath: '/tmp/mm-wizard-vault',
      flavor: 'classic',
      core: true,
      serena: false,
      memoryRouting: 'vault-only',
      enableTeams: false,
      eodHook: false,
      notifications: false,
      judge: false,
      capture: false,
      vaultGit: false,
      skipWatcher: true,
      hosts: ['antigravity'],
    });
    expect(m.installAntigravity).toHaveBeenCalled();
    expect(m.installCodex).not.toHaveBeenCalled();
    expect(m.installCursor).not.toHaveBeenCalled();
  });
});

describe('init Grok host', () => {
  beforeEach(() => {
    for (const fn of Object.values(m)) fn.mockClear();
    m.readConfig.mockResolvedValue(null);
    m.detectPrereqs.mockResolvedValue([{ name: 'uv', ok: true, detail: 'ok' }]);
    m.installGrok.mockResolvedValue({ skipped: false, skills: ['metalmind-recall'] });
  });

  it('calls installGrok when init chooses grok only', async () => {
    m.promptHosts.mockResolvedValue({ hosts: ['grok'], cancelled: false });
    const { runWizard } = await import('./wizard.js');
    await runWizard({
      vaultPath: '/tmp/mm-wizard-vault',
      flavor: 'classic',
      core: true,
      serena: false,
      memoryRouting: 'vault-only',
      enableTeams: false,
      eodHook: false,
      notifications: false,
      judge: false,
      capture: false,
      vaultGit: false,
      skipWatcher: true,
      hosts: ['grok'],
    });
    expect(m.installGrok).toHaveBeenCalled();
  });

  it('prints that Grok reads Claude files when both hosts are chosen', async () => {
    m.promptHosts.mockResolvedValue({ hosts: ['claude', 'grok'], cancelled: false });
    m.installGrok.mockResolvedValue({ skipped: true, skills: [] });
    const { log } = await import('@clack/prompts');
    const { runWizard } = await import('./wizard.js');
    await runWizard({
      vaultPath: '/tmp/mm-wizard-vault',
      flavor: 'classic',
      core: true,
      serena: false,
      memoryRouting: 'vault-only',
      enableTeams: false,
      eodHook: false,
      notifications: false,
      judge: false,
      capture: false,
      vaultGit: false,
      skipWatcher: true,
      hosts: ['claude', 'grok'],
    });
    expect(m.installGrok).toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith("Grok reads metalmind from Claude Code's files");
  });
});
