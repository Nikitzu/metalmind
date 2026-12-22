import { cancel, confirm, intro, isCancel, log, outro, password, select } from '@clack/prompts';
import pkg from '../../package.json' with { type: 'json' };
import { decideCapture } from '../capture/init-choice.js';
import {
  type Config,
  CURRENT_CONFIG_VERSION,
  JUDGE_MODEL,
  type MetalmindHost,
  readConfig,
  writeConfig,
} from '../config.js';
import { configuredFlavor } from '../flavor.js';
import { resolveJudgeKey, storeJudgeKey } from '../judge/client.js';
import { describeAliasSourcing, installAliases } from './aliases.js';
import { installAntigravity } from './antigravity.js';
import { stampClaudeDesktop } from './claude-desktop.js';
import { installCodex } from './codex.js';
import { installCursor } from './cursor.js';
import {
  DEFAULT_RECALL_ENDPOINT,
  upgradeEngineInPlace,
  upgradeReport,
} from './engine-migration.js';
import { setupVaultGit } from './git.js';
import { removeGraphifyResidue } from './graphify-legacy.js';
import { GROK_READS_CLAUDE_FILES, installGrok } from './grok.js';
import { promptHosts } from './host-prompt.js';
import { registerMcpServers } from './mcp.js';
import { cleanupOutputStyle } from './output-style-cleanup.js';
import { detectPrereqs, type PrereqResult } from './prereqs.js';
import { resolveProfile, resolveTeams } from './profile.js';
import { installSerena } from './serena.js';
import {
  applyAgentTeams,
  applyCaptureHooks,
  applyMemoryRouting,
  applyMetalmindSessionStartHook,
} from './settings.js';
import {
  appendGlobalGitignore,
  copyClaudeHooks,
  copyClaudeTemplates,
  stampClaudeMd,
} from './templates.js';
import { installUv, UV_INSTALL_COMMAND } from './uv.js';
import { promptVaultPath, setupVault } from './vault.js';
import { describeFailure, ENGINE, installVaultRag, resolveWatcherBinPath } from './vault-rag.js';
import { installWatcher } from './watcher.js';

export interface RunWizardOptions {
  vaultPath?: string;
  serena?: boolean;
  enableTeams?: boolean;
  flavor?: 'scadrial' | 'classic';
  skipWatcher?: boolean;
  memoryRouting?: 'vault-only' | 'both';
  eodHook?: boolean;
  notifications?: boolean;
  /** Jev judgments (TypeSafe): coverage refusal on scribe, judged recall order. Off unless asked. */
  judge?: boolean;
  capture?: boolean;
  vaultGit?: boolean;
  autoInstallUv?: boolean;
  /** When set, skip the host multi-select and use this exact host set. */
  hosts?: MetalmindHost[];
  /** Opt-in MCP registration for Codex. Off by default. */
  withMcp?: boolean;
  /** Memory surface only - skips Serena, subagents, team commands, and the
   *  deliberation skill. Lets the recall thesis be evaluated without
   *  installing the workflow layer. */
  core?: boolean;
  full?: boolean;
}

function checkCancelled<T>(value: T | symbol, label: string): asserts value is T {
  if (isCancel(value)) {
    cancel(`${label} cancelled`);
    throw new Error(`wizard cancelled at ${label}`);
  }
}

function summarisePrereqs(results: PrereqResult[]): { failing: PrereqResult[]; passed: number } {
  const failing = results.filter((r) => !r.ok);
  return { failing, passed: results.length - failing.length };
}

export async function runWizard(opts: RunWizardOptions = {}): Promise<Config> {
  intro('metalmind init');

  const priorConfig = await readConfig().catch(() => null);

  log.step('Checking prerequisites');
  let prereqs = await detectPrereqs();
  let summary = summarisePrereqs(prereqs);

  // uv has the only sanctioned one-line installer of any prereq. Offer to
  // run it inline so a fresh laptop doesn't bounce off the prereq wall.
  const uvFailing = summary.failing.find((r) => r.name === 'uv');
  if (uvFailing) {
    let runIt: boolean;
    if (opts.autoInstallUv !== undefined) {
      runIt = opts.autoInstallUv;
    } else {
      const answer = await confirm({
        message: `uv not found - install it now via the official Astral installer? (\`${UV_INSTALL_COMMAND}\`)`,
        initialValue: true,
      });
      checkCancelled(answer, 'uv auto-install prompt');
      runIt = answer;
    }
    if (runIt) {
      log.step('Installing uv');
      const result = await installUv();
      if (result.installed) {
        log.success(`  uv installed at ${result.binPath}`);
        if (result.pathPrepended) log.info('  prepended ~/.local/bin to PATH for this session');
        prereqs = await detectPrereqs();
        summary = summarisePrereqs(prereqs);
      } else {
        log.error(`  uv installer failed: ${result.stderr ?? 'unknown error'}`);
      }
    }
  }

  for (const r of prereqs) {
    if (r.ok) log.success(`${r.name.padEnd(14)} ${r.detail}`);
    else {
      log.error(`${r.name.padEnd(14)} ${r.detail}`);
      if (r.remediation) log.info(`  → ${r.remediation}`);
    }
  }
  if (summary.failing.length > 0) {
    outro(
      `${summary.failing.length} prereq(s) failing. Fix them and re-run. ${summary.passed} passing.`,
    );
    throw new Error('prereqs failed');
  }

  const vaultPathInput =
    opts.vaultPath ??
    (await promptVaultPath().catch((err) => {
      cancel(String(err));
      throw err;
    }));

  const recordedInstall = priorConfig?.install ?? null;
  const profileFlags = { core: opts.core, full: opts.full, teams: opts.enableTeams };
  const profileResolution = resolveProfile(profileFlags, recordedInstall);
  let core: boolean;
  if (profileResolution === 'prompt') {
    const answer = await select({
      message: 'Install profile',
      options: [
        {
          value: 'core',
          label: 'core (recommended)',
          hint: 'memory surface only - recall, scribe, sync; add the rest any time',
        },
        {
          value: 'full',
          label: 'full',
          hint: 'plus Serena, subagents, team commands, and the deliberation skill',
        },
      ],
      initialValue: 'core',
    });
    checkCancelled(answer, 'profile prompt');
    core = answer === 'core';
  } else {
    core = profileResolution === 'core';
    if (opts.core === undefined && opts.full === undefined && recordedInstall) {
      log.info(
        `Keeping recorded install profile: ${recordedInstall.profile}. Pass --core or --full to change.`,
      );
    }
  }
  if (core) {
    log.info(
      'Core install: memory surface only (no Serena, subagents, or team commands). ' +
        'Explicit flags still win - pass --teams or --serena to keep either.',
    );
  }

  let serena: boolean;
  if (core && opts.serena === undefined) {
    serena = false;
  } else if (opts.serena !== undefined) {
    serena = opts.serena;
  } else {
    const answer = await confirm({
      message: 'Install Serena (LSP-based code navigation)?',
      initialValue: true,
    });
    checkCancelled(answer, 'Serena prompt');
    serena = answer;
  }

  const flavor = opts.flavor ?? configuredFlavor();

  let memoryRouting: 'vault-only' | 'both';
  if (opts.memoryRouting !== undefined) {
    memoryRouting = opts.memoryRouting;
  } else {
    const answer = await select({
      message: 'Memory routing - where should Claude persist recalled context?',
      initialValue: 'vault-only',
      options: [
        {
          value: 'vault-only',
          label: 'Vault only (disable native auto-memory, route everything via metalmind)',
        },
        {
          value: 'both',
          label: 'Both (keep native auto-memory + vault, vault is primary)',
        },
      ],
    });
    checkCancelled(answer, 'memory routing prompt');
    memoryRouting = answer as 'vault-only' | 'both';
  }

  let enableTeams: boolean;
  const teamsResolution = resolveTeams(profileFlags, recordedInstall);
  if (teamsResolution !== 'prompt') {
    enableTeams = teamsResolution;
    if (opts.enableTeams === undefined && opts.core === undefined && recordedInstall) {
      log.info(
        `Keeping recorded teams choice: ${enableTeams ? 'on' : 'off'}. Pass --teams or --no-teams to change.`,
      );
    }
  } else if (core) {
    enableTeams = false;
  } else {
    const answer = await confirm({
      message: 'Enable agent teams (experimental multi-Claude orchestration)?',
      initialValue: false,
    });
    checkCancelled(answer, 'Teams prompt');
    enableTeams = answer;
  }

  let eodHook: boolean;
  if (core && opts.eodHook === undefined) {
    eodHook = false;
  } else if (opts.eodHook !== undefined) {
    eodHook = opts.eodHook;
  } else {
    const answer = await confirm({
      message:
        "End-of-day hook in /save: when you save between 16:00-18:00 local, offer to push pending items into tomorrow's daily note?",
      initialValue: true,
    });
    checkCancelled(answer, 'EOD hook prompt');
    eodHook = answer;
  }

  const isMac = process.platform === 'darwin';
  let notifications: boolean;
  if (core && opts.notifications === undefined) {
    notifications = false;
  } else if (opts.notifications !== undefined) {
    notifications = opts.notifications;
  } else if (!isMac) {
    notifications = false;
  } else {
    const answer = await confirm({
      message:
        'Fire macOS desktop notifications (flare/notify commands, used by /save to confirm writes)?',
      initialValue: true,
    });
    checkCancelled(answer, 'Notifications prompt');
    notifications = answer;
  }

  let judge: boolean;
  if (opts.judge !== undefined) {
    judge = opts.judge;
  } else {
    const answer = await confirm({
      message:
        'Enable Jev judgments? (TypeSafe hosted API, needs a key: refuses a note an existing one already covers, reorders recall by relevance; without it metalmind works exactly as before)',
      initialValue: false,
    });
    checkCancelled(answer, 'Judge prompt');
    judge = answer;
  }
  if (judge) {
    const existing = await resolveJudgeKey();
    if (existing.key) {
      log.info(`  TypeSafe key found (${existing.source})`);
    } else {
      const entered = await password({
        message:
          'TypeSafe API key (stored in the macOS Keychain as typesafe-api-key; leave empty to set TYPESAFE_API_KEY yourself later)',
      });
      checkCancelled(entered, 'Judge key prompt');
      const key = (entered ?? '').trim();
      if (key) {
        const stored = await storeJudgeKey(key);
        if (stored.stored === 'keychain') log.info('  key stored in the Keychain');
        else
          log.warn('  no Keychain on this platform: export TYPESAFE_API_KEY in your shell profile');
      } else {
        log.warn(
          '  no key yet: judged commands print "unjudged: no-key" until TYPESAFE_API_KEY is set',
        );
      }
    }
  }

  let vaultGit: boolean;
  if (opts.vaultGit !== undefined) {
    vaultGit = opts.vaultGit;
  } else {
    const answer = await confirm({
      message:
        'Track the vault in git? (versioning + multi-device sync via your own remote - skipped cleanly if it is already a repo)',
      initialValue: true,
    });
    checkCancelled(answer, 'Vault git prompt');
    vaultGit = answer;
  }

  log.step('Setting up vault');
  const vault = await setupVault({ vaultPath: vaultPathInput, flavor });
  log.success(`Vault at ${vault.vaultPath}`);
  if (vault.claudeMdAction === 'created') log.info('  wrote vault CLAUDE.md');
  else if (vault.claudeMdAction === 'inserted')
    log.info('  inserted metalmind block into vault CLAUDE.md');
  else if (vault.claudeMdAction === 'updated')
    log.info('  refreshed metalmind block in vault CLAUDE.md');
  if (vault.agentsMdAction !== 'unchanged') log.info(`  vault AGENTS.md ${vault.agentsMdAction}`);
  if (vault.createdFolders.length > 0) log.info(`  created: ${vault.createdFolders.join(', ')}`);

  if (vaultGit) {
    log.step('Tracking vault in git');
    const git = await setupVaultGit({ vaultPath: vault.vaultPath, enable: true });
    if (git.action === 'initialized') log.success(`  git init at ${vault.vaultPath}`);
    else if (git.action === 'already-tracked')
      log.info('  vault was already a git repo - skipped init');
    if (git.gitignoreAction === 'created') log.info('  wrote .gitignore');
    else if (git.gitignoreAction === 'inserted')
      log.info('  inserted metalmind block into .gitignore');
    else if (git.gitignoreAction === 'updated')
      log.info('  refreshed metalmind block in .gitignore');
    if (git.initialCommit) log.info('  made initial commit');
    if (git.commitWarning) log.warn(`  initial commit skipped: ${git.commitWarning}`);
    log.info(`  add a remote with: git -C ${vault.vaultPath} remote add origin <url>`);
  }

  if (serena) {
    log.step('Installing Serena');
    const result = await installSerena();
    if (result.alreadyInstalled) log.info('  serena already on PATH - skipped install');
    if (result.installed) log.success('  uv tool install serena-agent complete');
    if (result.wroteConfig) log.info(`  wrote ${result.configPath}`);
  }

  const graphifyResidue = await removeGraphifyResidue();
  if (graphifyResidue.removedAnything) {
    log.step('Clearing retired graphify integration');
    if (graphifyResidue.claudeUnwired) log.info('  removed the graphify PreToolUse hook');
    if (graphifyResidue.homeStampRemoved) log.info('  cleaned the graphify stamp from ~/CLAUDE.md');
    if (graphifyResidue.uninstalled) log.info('  uv tool uninstall graphifyy complete');
  }

  log.step('Installing vault-rag (MCP server + watcher + indexer + doctor)');
  if (opts.skipWatcher) {
    const vaultRag = await installVaultRag();
    if (vaultRag.alreadyInstalled)
      log.info(`  ${ENGINE.pkg} ${ENGINE.version} already installed - skipped`);
    if (vaultRag.installed)
      log.success(`  installed ${ENGINE.pkg} ${ENGINE.version} into ~/.metalmind/engine`);
  } else {
    const upgrade = await upgradeEngineInPlace(
      vault.vaultPath,
      priorConfig?.recall.httpEndpoint ??
        process.env.METALMIND_RECALL_HTTP ??
        DEFAULT_RECALL_ENDPOINT,
    );
    const report = upgradeReport(upgrade);
    if (report.warn) log.warn(report.text);
    else log.success(report.text);
    if (upgrade.status === 'failed' || upgrade.status === 'broken') {
      throw new Error(describeFailure(upgrade));
    }
  }

  if (opts.skipWatcher) {
    log.warn('Skipping watcher install (opts.skipWatcher)');
  } else {
    log.step('Installing watcher service');
    const watcherBinPath = await resolveWatcherBinPath();
    const watcher = await installWatcher({
      vaultPath: vault.vaultPath,
      watcherBin: watcherBinPath,
    });
    if (watcher.wroteUnit) log.success(`  wrote ${watcher.unitPath}`);
    if (watcher.started) {
      log.info(
        watcher.platform === 'darwin'
          ? '  launchctl load succeeded'
          : '  systemctl --user enable --now succeeded',
      );
    }
  }

  log.step('Choosing hosts');
  const hostsResult = await promptHosts({
    forced: opts.hosts,
    preChecked: priorConfig?.hosts,
  });
  if (hostsResult.cancelled) {
    cancel('Cancelled.');
    throw new Error('host-prompt cancelled');
  }
  const chosenHosts = hostsResult.hosts;
  if (chosenHosts.length === 0) {
    log.warn(
      '  no agent host set up; the vault, engine and recall still install. Add one later with `metalmind stamp --host <host>`.',
    );
  } else {
    log.success(`  chosen: ${chosenHosts.join(', ')}`);
  }
  const installClaude = chosenHosts.includes('claude');
  const capture = await decideCapture({
    flag: opts.capture,
    claude: installClaude,
    prior: priorConfig?.capture?.enabled,
    ask: async (initial) => {
      const answer = await confirm({
        message:
          'Capture decisions when Claude Code compacts a conversation? (they wait outside the vault until you keep or drop each one)',
        initialValue: initial,
      });
      checkCancelled(answer, 'Capture prompt');
      return answer;
    },
  });
  let teamsOwned = priorConfig?.install?.teamsOwned ?? [];
  let memoryRoutingOwned = priorConfig?.memoryRoutingOwned === true;
  const installCodexHost = chosenHosts.includes('codex');
  const installCursorHost = chosenHosts.includes('cursor');

  if (installClaude) {
    log.step('Registering MCP servers (serena)');
    const mcp = await registerMcpServers({ serena });
    if (mcp.added.length > 0) log.success(`  added: ${mcp.added.join(', ')}`);
    if (mcp.skipped.length > 0) log.info(`  already present: ${mcp.skipped.join(', ')}`);

    log.step('Configuring agent teams');
    const teams = await applyAgentTeams({ enable: enableTeams, owned: teamsOwned });
    teamsOwned = teams.owned;
    if (teams.changed) {
      if (enableTeams) {
        if (teams.envSet)
          log.success(`  set env.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1 in ${teams.settingsPath}`);
        if (teams.teammateModeSet)
          log.success(`  set teammateMode="tmux" in ${teams.settingsPath}`);
      } else {
        log.info(`  cleared agent-teams keys from ${teams.settingsPath}`);
      }
    } else {
      log.info(
        enableTeams
          ? '  agent teams already enabled'
          : '  agent teams: nothing metalmind set to remove (keys you set yourself are left alone)',
      );
    }

    const captureHooks = await applyCaptureHooks(capture);
    if (captureHooks.changed) {
      log.step('Compaction capture');
      log.info(
        capture ? '  added the PreCompact and PostCompact hooks' : '  removed the compaction hooks',
      );
    }

    log.step('Applying memory routing');
    const mem = await applyMemoryRouting({
      disableNative: memoryRouting === 'vault-only',
      owned: memoryRoutingOwned,
    });
    memoryRoutingOwned = mem.owned;
    if (mem.changed) {
      log.success(
        memoryRouting === 'vault-only'
          ? `  disabled native auto-memory in ${mem.settingsPath}`
          : `  native auto-memory re-enabled in ${mem.settingsPath}`,
      );
    } else {
      log.info(`  ${mem.settingsPath} already in desired state`);
    }

    log.step('Installing SessionStart hook (so every session knows memory is here)');
    const hookScript = await copyClaudeHooks({ flavor });
    const hookReg = await applyMetalmindSessionStartHook({ hookCommand: hookScript.hookCommand });
    log.success(`  ${hookScript.action} ${hookScript.hookScriptPath}`);
    log.info(
      hookReg.changed ? '  registered in settings.json → SessionStart' : '  already registered',
    );

    log.step('Copying rules, agents, commands');
    const tpl = await copyClaudeTemplates({
      withTeams: enableTeams,
      flavor,
      eodHook,
      notifications,
      core,
    });
    log.success(`  wrote ${tpl.copied.length} files`);
    if (tpl.backupDir) {
      log.warn(
        `  ${tpl.backedUp.length} file(s) you had edited were replaced: ${tpl.backedUp.join(', ')}`,
      );
      log.info(`  previous versions saved to ${tpl.backupDir}`);
    }
    const claudeMd = await stampClaudeMd({ vaultPath: vault.vaultPath, flavor });
    if (claudeMd.starterWritten) log.info(`  wrote starter ${claudeMd.path}`);
    if (claudeMd.blockAction === 'created') log.info(`  wrote metalmind block → ${claudeMd.path}`);
    else if (claudeMd.blockAction === 'inserted')
      log.info(`  inserted metalmind block → ${claudeMd.path}`);
    else if (claudeMd.blockAction === 'updated')
      log.info(`  refreshed metalmind block → ${claudeMd.path}`);
    else log.info(`  metalmind block up to date in ${claudeMd.path}`);

    const styleCleanup = await cleanupOutputStyle({
      priorValue: priorConfig?.outputStylePriorValue ?? null,
    });
    if (styleCleanup.cleaned) {
      log.step('Removing the retired output-style feature');
      if (styleCleanup.stylesRemoved.length > 0)
        log.success(`  removed styles: ${styleCleanup.stylesRemoved.join(', ')}`);
      if (styleCleanup.skillsRemoved.length > 0)
        log.success(`  removed skills: ${styleCleanup.skillsRemoved.join(', ')}`);
      if (styleCleanup.hookScriptsRemoved.length > 0)
        log.success(`  removed hooks: ${styleCleanup.hookScriptsRemoved.join(', ')}`);
      if (styleCleanup.settingsChanged)
        log.success(
          styleCleanup.settingsOutputStyle
            ? `  settings.json outputStyle restored to ${styleCleanup.settingsOutputStyle}`
            : '  settings.json outputStyle cleared',
        );
    }
  }

  if (installCodexHost) {
    log.step('Installing Codex CLI integration');
    const codexResult = await installCodex({
      vaultPath: vault.vaultPath,
      flavor,
      eodHook,
      notifications,
      withMcp: opts.withMcp ?? false,
    });
    log.info(`  AGENTS.md: ${codexResult.agentsMd}`);
    log.info(`  hook script: ${codexResult.hookScript}; hooks.json: ${codexResult.hooksJson}`);
    log.info(`  network_access: ${codexResult.networkAccess}`);
    log.info(`  prefix rules: ${codexResult.prefixRules}`);
    log.info(`  skills: ${codexResult.skills.join(', ')}`);
    if (codexResult.mcp === 'codex-not-found') {
      log.warn(
        '  --with-mcp requested but `codex` binary not on PATH; skipped MCP registration. Install Codex CLI and rerun `metalmind stamp --host codex --with-mcp`.',
      );
    } else {
      log.info(`  MCP server: ${codexResult.mcp}`);
    }
  }

  if (installCursorHost) {
    log.step('Installing Cursor integration');
    const cursorResult = await installCursor({
      vaultPath: vault.vaultPath,
      flavor,
      withMcp: opts.withMcp ?? false,
    });
    log.info(`  skills: ${cursorResult.skills.join(', ')}`);
    log.info(`  agents: ${cursorResult.agents.length} copied`);
    log.info(`  hook script: ${cursorResult.hookScript}; hooks.json: ${cursorResult.hooksJson}`);
    log.info(`  MCP server: ${cursorResult.mcp}`);
  }

  if (chosenHosts.includes('antigravity')) {
    log.step('Installing Antigravity integration');
    const agy = await installAntigravity({
      vaultPath: vault.vaultPath,
      flavor,
      eodHook,
      notifications,
    });
    log.info(`  ~/.gemini/AGENTS.md: ${agy.agentsMd}`);
    log.info(`  skills (~/.gemini/config/skills): ${agy.skills.join(', ')}`);
  }

  if (chosenHosts.includes('grok')) {
    log.step('Installing Grok Build integration');
    const grok = await installGrok({
      vaultPath: vault.vaultPath,
      flavor,
      hosts: chosenHosts,
      eodHook,
      notifications,
    });
    if (grok.skipped) log.info(GROK_READS_CLAUDE_FILES);
    else {
      log.info('  ~/.grok/rules/metalmind.md written');
      log.info(`  skills (~/.grok/skills): ${grok.skills.join(', ')}`);
    }
  }

  if (chosenHosts.includes('claude-desktop')) await stampClaudeDesktop(pkg.version);

  log.step('Updating global gitignore');
  const gi = await appendGlobalGitignore();
  if (gi.added.length > 0) log.info(`  added: ${gi.added.join(', ')} to ${gi.path}`);

  log.step('Installing shell aliases');
  const aliases = await installAliases();
  if (aliases.noRcFilesFound) log.warn(`  ${describeAliasSourcing(aliases)}`);
  else log.success(`  ${aliases.aliasesPath}; ${describeAliasSourcing(aliases)}`);

  const config: Config = {
    version: CURRENT_CONFIG_VERSION,
    flavor,
    vaultPath: vault.vaultPath,
    outputStylePriorValue: priorConfig?.outputStylePriorValue ?? null,
    embeddings: priorConfig?.embeddings ?? { provider: 'local', baseURL: null },
    recall: priorConfig?.recall ?? { defaultTier: 'fast', httpEndpoint: null },
    verbose: priorConfig?.verbose ?? false,
    mcp: {
      registered: [...(serena ? ['serena'] : [])],
    },
    memoryRouting,
    memoryRoutingOwned,
    hooks: { claudeCode: priorConfig?.hooks.claudeCode ?? false },
    forge: priorConfig?.forge ?? { groups: {} },
    skills: { eodHook, notifications },
    judge: {
      enabled: judge,
      model: priorConfig?.judge.model ?? JUDGE_MODEL,
      logContent: priorConfig?.judge.logContent ?? false,
    },
    hosts: chosenHosts,
    install: { profile: core ? 'core' : 'full', teams: enableTeams, teamsOwned },
    ...(capture ? { capture: { enabled: true } } : {}),
  };
  if (priorConfig) {
    const keptRepos = Object.values(config.forge.groups).reduce(
      (n, g) => n + (g.repos?.length ?? 0),
      0,
    );
    if (keptRepos > 0) {
      log.info(
        `  kept ${Object.keys(config.forge.groups).length} forge group(s), ${keptRepos} repo(s)`,
      );
    }
  }
  await writeConfig(config);
  log.success('Wrote ~/.metalmind/config.json');

  const verifyCmd = flavor === 'scadrial' ? 'pulse' : 'doctor';
  if (core) {
    log.info('Core install complete. Re-run `metalmind init --full` to add the rest.');
  }
  outro(`Installed. Run \`metalmind ${verifyCmd}\` to verify.`);
  return config;
}
