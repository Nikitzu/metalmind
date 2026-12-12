import { existsSync } from 'node:fs';
import { rm, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { CONFIG_PATH, type Config, readConfig } from '../config.js';
import { runCommand } from '../util/exec.js';
import { removeSentinelBlock, type SentinelRemoveAction } from '../util/sentinel.js';
import { uninstallAliases } from './aliases.js';
import { removeGraphifyResidue } from './graphify-legacy.js';
import { unregisterMcpServers } from './mcp.js';
import { type CleanupOutputStyleResult, cleanupOutputStyle } from './output-style-cleanup.js';
import { uninstallSerena } from './serena.js';
import {
  applyCaptureHooks,
  clearAgentTeams,
  clearMemoryRouting,
  clearMetalmindSessionStartHook,
} from './settings.js';
import { METALMIND_HOOK_FILENAME } from './templates.js';
import { uninstallVaultRag } from './vault-rag.js';
import type { WatcherPlatform } from './watcher.js';
import { uninstallWatcher } from './watcher.js';

export interface TeardownOptions {
  /**
   * REQUIRED. Directory the teardown operates on - typically `~/.claude` in
   * production, a tmp dir in tests. We do NOT default to the real home dir:
   * silently stomping a user's `~/.claude/CLAUDE.md` from a test run is the
   * kind of bug that costs a day to find. Callers (the uninstall command,
   * tests) must opt in explicitly.
   */
  claudeDir: string;
  /**
   * REQUIRED. Path to the Claude Code settings.json the teardown may mutate.
   * Same reasoning as `claudeDir` - no silent fallback to the real user file.
   */
  settingsPath: string;
  config?: Config;
  removeSerena?: boolean;
  removeGraphify?: boolean;
  removeVolumes?: boolean;
  launchAgentsDir?: string;
  claudeJsonPath?: string;
  aliasesPath?: string;
  zshrcPath?: string;
  configPath?: string;
  removeVaultRag?: boolean;
  /** Force the watcher-uninstall path in tests so the same expectations hold
   *  on macOS + Linux CI. Production callers leave this undefined. */
  platformOverride?: WatcherPlatform;
}

/** The Qdrant + Ollama stack was removed in v0.16.0. Machines that ran it
 *  still carry the directory and possibly live containers, so teardown
 *  keeps clearing both. */
export const LEGACY_STACK_SUBDIR = '.metalmind-stack';

export interface TeardownResult {
  watcher: { removedPlist: boolean; unloaded: boolean };
  stackStopped: boolean;
  stackRemoved: boolean;
  serenaUninstalled: boolean;
  graphifyUninstalled: boolean;
  mcp: { removed: string[]; notPresent: string[] };
  aliases: { removedAliases: boolean; removedSourceLine: boolean };
  outputStyle: CleanupOutputStyleResult;
  configRemoved: boolean;
  vaultRagUninstalled: boolean;
  memoryRoutingCleared: boolean;
  agentTeamsCleared: boolean;
  captureHooksCleared: boolean;
  sessionStartHook: { registrationCleared: boolean; scriptRemoved: boolean };
  claudeMdBlocks: { global: SentinelRemoveAction; vault: SentinelRemoveAction };
  agentsMdBlock: SentinelRemoveAction;
}

export async function teardown(opts: TeardownOptions): Promise<TeardownResult> {
  const configPath = opts.configPath ?? CONFIG_PATH;
  const config = opts.config ?? (await readConfig(configPath));

  const result: TeardownResult = {
    watcher: { removedPlist: false, unloaded: false },
    stackStopped: false,
    stackRemoved: false,
    serenaUninstalled: false,
    graphifyUninstalled: false,
    mcp: { removed: [], notPresent: [] },
    aliases: { removedAliases: false, removedSourceLine: false },
    outputStyle: {
      cleaned: false,
      stylesRemoved: [],
      skillsRemoved: [],
      hookScriptsRemoved: [],
      sessionStartHookCleared: false,
      userPromptSubmitHookCleared: false,
      settingsOutputStyle: null,
      settingsChanged: false,
    },
    configRemoved: false,
    vaultRagUninstalled: false,
    memoryRoutingCleared: false,
    agentTeamsCleared: false,
    captureHooksCleared: false,
    sessionStartHook: { registrationCleared: false, scriptRemoved: false },
    claudeMdBlocks: { global: 'no-file', vault: 'no-file' },
    agentsMdBlock: 'no-file',
  };

  const watcher = await uninstallWatcher({
    launchAgentsDir: opts.launchAgentsDir,
    platformOverride: opts.platformOverride,
  });
  result.watcher = { removedPlist: watcher.removedUnit, unloaded: watcher.stopped };

  if (config?.vaultPath) {
    const stackDir = join(config.vaultPath, LEGACY_STACK_SUBDIR);
    if (existsSync(join(stackDir, 'compose.yml'))) {
      const args = ['compose', '-f', join(stackDir, 'compose.yml'), 'down'];
      if (opts.removeVolumes) args.push('-v');
      const res = await runCommand('docker', args, { timeoutMs: 120_000 });
      result.stackStopped = res.ok;
    }
    if (existsSync(stackDir)) {
      await rm(stackDir, { recursive: true, force: true });
      result.stackRemoved = true;
    }
  }

  if (opts.removeSerena) {
    const { uninstalled } = await uninstallSerena();
    result.serenaUninstalled = uninstalled;
  }

  if (opts.removeGraphify) {
    const { uninstalled } = await removeGraphifyResidue();
    result.graphifyUninstalled = uninstalled;
  }

  if (opts.removeVaultRag) {
    const { uninstalled } = await uninstallVaultRag();
    result.vaultRagUninstalled = uninstalled;
  }

  const { claudeDir, settingsPath } = opts;

  result.memoryRoutingCleared = await clearMemoryRouting(settingsPath);
  result.agentTeamsCleared = await clearAgentTeams(settingsPath, config?.install?.teamsOwned);
  result.sessionStartHook.registrationCleared = await clearMetalmindSessionStartHook(settingsPath);
  result.captureHooksCleared = (await applyCaptureHooks(false, settingsPath)).changed;
  const hookScriptPath = join(claudeDir, 'hooks', METALMIND_HOOK_FILENAME);
  if (existsSync(hookScriptPath)) {
    await rm(hookScriptPath, { force: true });
    result.sessionStartHook.scriptRemoved = true;
  }

  // Retired feature. Still swept here so uninstalling an upgraded install
  // leaves nothing behind from the versions that shipped it.
  // Every path is derived from the caller's claudeDir. Letting any of them
  // fall back to the real ~/.claude would make a test teardown delete the
  // running user's files.
  result.outputStyle = await cleanupOutputStyle({
    priorValue: config?.outputStylePriorValue ?? null,
    settingsPath,
    hooksDir: join(claudeDir, 'hooks'),
    outputStylesDir: join(claudeDir, 'output-styles'),
    skillsDir: join(claudeDir, 'skills'),
  });

  const mcp = await unregisterMcpServers({
    servers: ['vault-rag', 'serena'],
    claudeJsonPath: opts.claudeJsonPath,
    clearTeammateMode: true,
  });
  result.mcp = { removed: mcp.removed, notPresent: mcp.notPresent };

  const aliases = await uninstallAliases({
    aliasesPath: opts.aliasesPath,
    zshrcPath: opts.zshrcPath,
  });
  result.aliases = aliases;

  const globalClaudeMd = join(claudeDir, 'CLAUDE.md');
  const vaultClaudeMd = config?.vaultPath ? join(config.vaultPath, 'CLAUDE.md') : null;
  const vaultAgentsMd = config?.vaultPath ? join(config.vaultPath, 'AGENTS.md') : null;

  result.claudeMdBlocks.global = (await removeSentinelBlock({ path: globalClaudeMd })).action;
  if (vaultClaudeMd) {
    result.claudeMdBlocks.vault = (
      await removeSentinelBlock({ path: vaultClaudeMd, deleteIfEmpty: true })
    ).action;
  }
  if (vaultAgentsMd) {
    result.agentsMdBlock = (
      await removeSentinelBlock({ path: vaultAgentsMd, deleteIfEmpty: true })
    ).action;
  }

  if (existsSync(configPath)) {
    await unlink(configPath);
    result.configRemoved = true;
  }

  return result;
}
