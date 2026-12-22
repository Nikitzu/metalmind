import { cancel, intro, log, outro } from '@clack/prompts';
import pkg from '../../package.json' with { type: 'json' };
import { type MetalmindHost, readConfig, writeConfig } from '../config.js';
import { describeAliasSourcing, installAliases } from '../install/aliases.js';
import { installAntigravity } from '../install/antigravity.js';
import { writeStampedVersion } from '../install/auto-stamp.js';
import { stampClaudeDesktop } from '../install/claude-desktop.js';
import { installCodex } from '../install/codex.js';
import { installCursor } from '../install/cursor.js';
import {
  DEFAULT_RECALL_ENDPOINT,
  defaultMigrationDeps,
  migrateEngine,
  upgradeEngineInPlace,
  upgradeReport,
} from '../install/engine-migration.js';
import { GROK_READS_CLAUDE_FILES, installGrok } from '../install/grok.js';
import { hostsToPersist, promptHosts } from '../install/host-prompt.js';
import { cleanupOutputStyle } from '../install/output-style-cleanup.js';
import {
  applyCaptureHooks,
  applyMemoryRouting,
  applyMetalmindSessionStartHook,
} from '../install/settings.js';
import { copyClaudeHooks, copyClaudeTemplates, stampClaudeMd } from '../install/templates.js';
import { setupVault } from '../install/vault.js';
import { ENGINE, resolveWatcherBinPath } from '../install/vault-rag.js';
import { installWatcher } from '../install/watcher.js';
import { scribeBackfillType, typeGapSummary } from '../scribe/scribe.js';
import { awaitIndexStatus, promptRebuildIfStale } from './index-cmd.js';

export interface StampOptions {
  skipWatcher?: boolean;
  /** Force the host set; bypasses the multi-select prompt. */
  hosts?: MetalmindHost[];
  /** Skip the multi-select; use the previously-chosen set. For CI / scripted re-stamps. */
  noPrompt?: boolean;
  /** Opt-in MCP registration for Codex. Off by default. */
  withMcp?: boolean;
}

export async function stamp(opts: StampOptions = {}): Promise<void> {
  intro('metalmind stamp');

  const config = await readConfig();
  if (!config) {
    log.error('No ~/.metalmind/config.json - run `metalmind init` first.');
    process.exitCode = 1;
    return;
  }

  // Always re-prompt by default so newly-installed hosts (e.g. user installed
  // Codex after a CC-only stamp) surface for opt-in. --no-prompt skips and
  // re-uses config.hosts; --host claude|codex|both bypasses with explicit set.
  log.step('Choosing hosts');
  const hostsResult = await promptHosts({
    forced: opts.hosts,
    noPrompt: opts.noPrompt,
    preChecked: config.hosts,
  });
  if (hostsResult.cancelled) {
    cancel('Cancelled.');
    process.exitCode = 1;
    return;
  }
  const chosenHosts = hostsResult.hosts;
  if (chosenHosts.length === 0) {
    log.warn('  no host found; refreshing the vault files, the engine and the watcher only');
  } else {
    log.success(`  ${chosenHosts.join(', ')}`);
  }

  log.step('Vault CLAUDE.md + AGENTS.md');
  const vault = await setupVault({ vaultPath: config.vaultPath, flavor: config.flavor });
  log.info(`  CLAUDE.md ${vault.claudeMdAction}`);
  log.info(`  AGENTS.md ${vault.agentsMdAction}`);
  const typeGaps = typeGapSummary(
    await scribeBackfillType({ vaultRoot: config.vaultPath }, { dryRun: true, fromFolder: true }),
  );
  if (typeGaps) log.warn(`  ${typeGaps}`);

  if (chosenHosts.includes('claude')) {
    log.step('Global CLAUDE.md block + rules/agents/commands');
    const tpl = await copyClaudeTemplates({
      flavor: config.flavor,
      eodHook: config.skills.eodHook,
      notifications: config.skills.notifications,
      core: config.install.profile === 'core',
      withTeams: config.install.teams,
    });
    log.info(`  ${tpl.copied.length} files refreshed`);
    const claudeMd = await stampClaudeMd({
      vaultPath: config.vaultPath,
      flavor: config.flavor,
    });
    log.info(`  ~/.claude/CLAUDE.md block: ${claudeMd.blockAction}`);

    log.step('Memory routing');
    const mem = await applyMemoryRouting({
      disableNative: config.memoryRouting === 'vault-only',
      owned: config.memoryRoutingOwned,
    });
    if (mem.owned !== (config.memoryRoutingOwned === true)) {
      config.memoryRoutingOwned = mem.owned;
      await writeConfig(config);
    }
    log.info(mem.changed ? '  settings.json env updated' : '  settings.json already correct');

    log.step('SessionStart hook');
    const hookScript = await copyClaudeHooks({ flavor: config.flavor });
    const hookReg = await applyMetalmindSessionStartHook({ hookCommand: hookScript.hookCommand });
    log.info(`  script: ${hookScript.action}`);
    log.info(
      hookReg.changed ? '  settings.json: registered' : '  settings.json: already registered',
    );

    const captureOn = config.capture?.enabled === true;
    const captureHooks = await applyCaptureHooks(captureOn);
    if (captureHooks.changed) {
      log.step('Compaction capture');
      log.info(captureOn ? '  added the compaction hooks' : '  removed the compaction hooks');
    }

    log.step('Retired output-style cleanup');
    const styleCleanup = await cleanupOutputStyle({
      priorValue: config.outputStylePriorValue,
    });
    if (!styleCleanup.cleaned) {
      log.info('  nothing to remove');
    } else {
      if (styleCleanup.stylesRemoved.length > 0)
        log.info(`  output-styles removed: ${styleCleanup.stylesRemoved.join(', ')}`);
      if (styleCleanup.skillsRemoved.length > 0)
        log.info(`  skills removed: ${styleCleanup.skillsRemoved.join(', ')}`);
      if (styleCleanup.hookScriptsRemoved.length > 0)
        log.info(`  hook scripts removed: ${styleCleanup.hookScriptsRemoved.join(', ')}`);
      if (styleCleanup.sessionStartHookCleared)
        log.info('  settings.json: SessionStart registration removed');
      if (styleCleanup.userPromptSubmitHookCleared)
        log.info('  settings.json: UserPromptSubmit registration removed');
      if (styleCleanup.settingsChanged)
        log.info(
          styleCleanup.settingsOutputStyle
            ? `  settings.json: outputStyle restored to ${styleCleanup.settingsOutputStyle}`
            : '  settings.json: outputStyle cleared',
        );
    }
  }

  if (chosenHosts.includes('codex')) {
    log.step('Codex CLI integration');
    const codexResult = await installCodex({
      vaultPath: config.vaultPath,
      flavor: config.flavor,
      eodHook: config.skills.eodHook,
      notifications: config.skills.notifications,
      withMcp: opts.withMcp ?? false,
    });
    log.info(`  AGENTS.md: ${codexResult.agentsMd}`);
    log.info(`  hook script: ${codexResult.hookScript}; hooks.json: ${codexResult.hooksJson}`);
    log.info(`  network_access: ${codexResult.networkAccess}`);
    log.info(`  prefix rules: ${codexResult.prefixRules}`);
    log.info(`  skills: ${codexResult.skills.join(', ')}`);
    if (codexResult.mcp === 'codex-not-found') {
      log.warn('  --with-mcp requested but `codex` binary not on PATH; skipped MCP registration.');
    } else {
      log.info(`  MCP server: ${codexResult.mcp}`);
    }
  }

  if (chosenHosts.includes('cursor')) {
    log.step('Cursor');
    const cursorResult = await installCursor({
      vaultPath: config.vaultPath,
      flavor: config.flavor,
      withMcp: opts.withMcp ?? false,
    });
    log.info(`  skills: ${cursorResult.skills.join(', ')}`);
    log.info(`  agents: ${cursorResult.agents.length} copied`);
    log.info(`  hook script: ${cursorResult.hookScript}; hooks.json: ${cursorResult.hooksJson}`);
    log.info(`  MCP server: ${cursorResult.mcp}`);
  }

  if (chosenHosts.includes('antigravity')) {
    log.step('Antigravity');
    const agy = await installAntigravity({
      vaultPath: config.vaultPath,
      flavor: config.flavor,
      eodHook: config.skills.eodHook,
      notifications: config.skills.notifications,
    });
    log.info(`  ~/.gemini/AGENTS.md: ${agy.agentsMd}`);
    log.info(`  skills (~/.gemini/config/skills): ${agy.skills.join(', ')}`);
  }

  if (chosenHosts.includes('grok')) {
    log.step('Grok Build');
    const grok = await installGrok({
      vaultPath: config.vaultPath,
      flavor: config.flavor,
      hosts: chosenHosts,
      eodHook: config.skills.eodHook,
      notifications: config.skills.notifications,
    });
    if (grok.skipped) log.info(GROK_READS_CLAUDE_FILES);
    else {
      log.info('  ~/.grok/rules/metalmind.md written');
      log.info(`  skills (~/.grok/skills): ${grok.skills.join(', ')}`);
    }
  }

  if (chosenHosts.includes('claude-desktop')) await stampClaudeDesktop(pkg.version);

  log.step('Shell aliases');
  const aliases = await installAliases();
  log.info(`  aliases.sh written; ${describeAliasSourcing(aliases)}`);

  const persisted = hostsToPersist(config.hosts, chosenHosts, opts.hosts);
  const hostsChanged =
    persisted.length !== config.hosts.length || persisted.some((h) => !config.hosts.includes(h));
  if (hostsChanged && persisted.length > 0) {
    await writeConfig({
      ...config,
      hosts: persisted as [MetalmindHost, ...MetalmindHost[]],
    });
    log.info(`  hosts updated → ${persisted.join(', ')}`);
  }

  let migrationFailed = false;
  if (!opts.skipWatcher) {
    const migration = await migrateEngine(
      defaultMigrationDeps(
        config.vaultPath,
        config.recall.httpEndpoint ?? process.env.METALMIND_RECALL_HTTP ?? 'http://127.0.0.1:17317',
      ),
    );
    if (migration.status === 'migrated') {
      log.step('Retrieval engine moved');
      log.info(`  now ${ENGINE.pkg} ${ENGINE.version} from PyPI; the bundled engine is removed`);
    } else if (migration.status === 'failed') {
      migrationFailed = true;
      log.step('Retrieval engine not moved');
      log.warn(`  step "${migration.step}" failed: ${migration.error}`);
      log.warn(
        '  the previous engine is still installed and serving recall; run stamp again to retry',
      );
    }
  }

  if (!opts.skipWatcher && !migrationFailed) {
    log.step(`Retrieval engine (${ENGINE.pkg} ${ENGINE.version})`);
    const upgrade = await upgradeEngineInPlace(
      config.vaultPath,
      config.recall.httpEndpoint ?? process.env.METALMIND_RECALL_HTTP ?? DEFAULT_RECALL_ENDPOINT,
    );
    const report = upgradeReport(upgrade);
    if (report.warn) log.warn(report.text);
    else log.info(report.text);

    log.step('Watcher unit file');
    try {
      const watcherBin = await resolveWatcherBinPath();
      const watcher = await installWatcher({
        vaultPath: config.vaultPath,
        watcherBin,
      });
      log.info(
        watcher.wroteUnit
          ? `  refreshed ${watcher.unitPath} (service restarted)`
          : `  ${watcher.unitPath} already current`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn(`  skipped: ${message}`);
    }
  }

  await promptRebuildIfStale(await awaitIndexStatus(), { noPrompt: opts.noPrompt });

  await writeStampedVersion(pkg.version);
  outro('Stamp complete. Run `metalmind pulse` to verify.');
}
