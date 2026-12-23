import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir, platform } from 'node:os';
import { basename, join } from 'node:path';
import { confirm, intro, log, outro } from '@clack/prompts';
import pkg from '../../package.json' with { type: 'json' };
import { recallTokenPath } from '../backends/recall-token.js';
import { runDoctorChecks } from '../checks/note-checks.js';
import {
  type CodeRefStatus,
  collectVaultCodeRefs,
  type ForgeGroups,
  verifyCodeRefs,
} from '../coderefs/coderefs.js';
import { CONFIG_PATH, type Config, readConfig, writeConfig } from '../config.js';
import { command } from '../flavor.js';
import { antigravitySkillsRoot, DEFAULT_GEMINI_DIR } from '../install/antigravity.js';
import { AUTO_STAMP_PATHS, readStampedVersion } from '../install/auto-stamp.js';
import { checkClaudeDesktop } from '../install/claude-desktop.js';
import { type CodexMcpListEntry, startsLaunch } from '../install/codex/mcp.js';
import {
  DEFAULT_CODEX_DIR,
  DEFAULT_CODEX_MCP_NAME,
  METALMIND_CODEX_HOOK_FILENAME,
  METALMIND_CODEX_SKILLS,
  METALMIND_RULES_FILENAME,
} from '../install/codex.js';
import { METALMIND_CURSOR_HOOK_FILENAME } from '../install/cursor/hooks.js';
import { DEFAULT_CURSOR_DIR } from '../install/cursor.js';
import { isGraphifyInstalled } from '../install/graphify-legacy.js';
import { DEFAULT_GROK_DIR, grokRulesPath, grokSkillsRoot } from '../install/grok.js';
import { detectPrereqs } from '../install/prereqs.js';
import { inferInstallShape } from '../install/profile.js';
import { findGraphifyHooks } from '../install/settings.js';
import { DEFAULT_CLAUDE_DIR } from '../install/templates.js';
import { RECALL_LOG_PATH, resolveWatcherBinPath } from '../install/vault-rag.js';
import { installWatcher } from '../install/watcher.js';
import { scanForgeIntentSkills } from '../intent/intent.js';
import { metalmindMcpLaunch } from '../mcp/launch.js';
import { probeMcpServer } from '../mcp/probe.js';
import {
  frontmatterString,
  looksLikeNoteStem,
  readNoteFrontmatter,
} from '../scribe/frontmatter.js';
import { scribeBackfillType, typeGapSummary } from '../scribe/scribe.js';
import { runCommand } from '../util/exec.js';
import { detectObsidian } from '../util/obsidian.js';
import { detectTolaria } from '../util/tolaria.js';
import { runRecallAudit } from './recall-audit.js';

export interface DoctorOptions {
  deep?: boolean;
  recallAudit?: boolean;
  recallAuditDays?: number;
  recallLog?: 'on' | 'off';
  recallToken?: 'on' | 'off';
  checks?: boolean;
  yes?: boolean;
}

export interface DeepCheck {
  name: string;
  ok: boolean;
  detail: string;
  remediation?: string;
}

export async function checkRecallHttp(): Promise<DeepCheck> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch('http://127.0.0.1:17317/health', { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) {
      return {
        name: 'recall-http',
        ok: false,
        detail: `endpoint up but returned HTTP ${res.status}`,
        remediation: 'Check watcher logs: `tail ~/Knowledge/.metalmind-stack/watcher.err`.',
      };
    }
    return {
      name: 'recall-http',
      ok: true,
      detail: 'fast-path endpoint reachable (127.0.0.1:17317)',
    };
  } catch {
    return {
      name: 'recall-http',
      ok: false,
      detail: 'fast-path endpoint unreachable - tap copper will fall back to stdio MCP',
      remediation: 'Watcher not running or port 17317 in use. Check `vault-watcher-status`.',
    };
  }
}

export async function checkRecallAuth(): Promise<DeepCheck> {
  const tokenPath = recallTokenPath();
  const tokenOnDisk = existsSync(tokenPath);
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch('http://127.0.0.1:17317/auth/status', { signal: controller.signal });
    clearTimeout(timer);
    if (res.status === 404) {
      return {
        name: 'recall-auth',
        ok: true,
        detail: 'watcher predates the auth token (harmless - the token is optional by default)',
        remediation: 'Update: `metalmind stamp` reinstalls the watcher package.',
      };
    }
    if (!res.ok) {
      return { name: 'recall-auth', ok: false, detail: `auth status returned HTTP ${res.status}` };
    }
    const body = (await res.json()) as { token_present?: boolean; mode?: string };
    if (!body.token_present || !tokenOnDisk) {
      return {
        name: 'recall-auth',
        ok: false,
        detail: `token file missing at ${tokenPath}`,
        remediation: 'Restart the watcher - it regenerates the token on boot.',
      };
    }
    return {
      name: 'recall-auth',
      ok: true,
      detail: `token present (${tokenPath}), mode: ${body.mode ?? 'optional'}`,
    };
  } catch {
    return {
      name: 'recall-auth',
      ok: true,
      detail: 'watcher unreachable - auth not evaluated (see recall-http)',
    };
  }
}

export function checkInstallManifest(
  config: Config,
  claudeDir: string = DEFAULT_CLAUDE_DIR,
): DeepCheck {
  const onDisk = inferInstallShape(claudeDir);
  const recorded = config.install;
  if (recorded.profile === 'full' && onDisk.profile === 'core') {
    return {
      name: 'install-manifest',
      ok: false,
      detail: 'config records a full install but the metalmind subagents are missing on disk',
      remediation:
        'Re-run `metalmind init` to restore the full surface, or `metalmind init --core` to record core.',
    };
  }
  if (recorded.teams && !onDisk.teams) {
    return {
      name: 'install-manifest',
      ok: false,
      detail: 'config records teams but no team-* commands exist on disk',
      remediation:
        'Re-run `metalmind init` to restore them, or `metalmind init --no-teams` to record the change.',
    };
  }
  return {
    name: 'install-manifest',
    ok: true,
    detail: `recorded ${recorded.profile}${recorded.teams ? '+teams' : ''}, disk agrees`,
  };
}

export async function checkWatcherService(): Promise<DeepCheck> {
  if (platform() === 'darwin') {
    const res = await runCommand('launchctl', ['list']);
    if (!res.ok) {
      return { name: 'watcher', ok: false, detail: 'launchctl list failed' };
    }
    const loaded = res.stdout.includes('com.metalmind.vault-indexer');
    return {
      name: 'watcher',
      ok: loaded,
      detail: loaded ? 'launchd loaded' : 'not loaded',
      remediation: loaded
        ? undefined
        : `Run \`${command('burn brass')}\` to re-install the watcher.`,
    };
  }
  if (platform() === 'linux') {
    const res = await runCommand('systemctl', [
      '--user',
      'is-active',
      'metalmind-vault-indexer.service',
    ]);
    const active = res.stdout.trim() === 'active';
    return {
      name: 'watcher',
      ok: active,
      detail: active ? 'systemd --user active' : `not active (${res.stdout.trim() || 'missing'})`,
      remediation: active
        ? undefined
        : `Run \`systemctl --user start metalmind-vault-indexer.service\` or \`${command('burn brass')}\`.`,
    };
  }
  return { name: 'watcher', ok: false, detail: `unsupported platform ${platform()}` };
}

export async function checkClaudeMdSentinel(config: Config): Promise<DeepCheck[]> {
  const claudeMd = join(process.env.HOME ?? '', '.claude', 'CLAUDE.md');
  const vaultMd = join(config.vaultPath, 'CLAUDE.md');
  const results: DeepCheck[] = [];
  for (const path of [claudeMd, vaultMd]) {
    const name = path === claudeMd ? 'global-claude-md' : 'vault-claude-md';
    if (!existsSync(path)) {
      results.push({
        name,
        ok: false,
        detail: 'missing',
        remediation: `Run \`${command('burn brass')}\` to re-stamp.`,
      });
      continue;
    }
    const { readFile } = await import('node:fs/promises');
    const contents = await readFile(path, 'utf8');
    const hasBlock = contents.includes('<!-- metalmind:managed:begin -->');
    results.push({
      name,
      ok: hasBlock,
      detail: hasBlock ? 'sentinel block present' : 'sentinel block missing',
      remediation: hasBlock ? undefined : `Run \`${command('burn brass')}\` to re-stamp.`,
    });
  }
  return results;
}

/**
 * Codex per-host deep checks: AGENTS.md sentinel, hooks.json registration,
 * sandbox network_access, prefix rules, skills, optional MCP server.
 * Only invoked when config.hosts.includes('codex'); skipped otherwise.
 */
export async function checkCodexInstall(
  opts: {
    codexDir?: string;
    checkMcp?: boolean;
    /** Override $HOME for the ~/.agents/skills/ mirror probe (test injection). */
    homeDir?: string;
  } = {},
): Promise<DeepCheck[]> {
  const codexDir = opts.codexDir ?? DEFAULT_CODEX_DIR;
  const homeDirPath = opts.homeDir ?? homedir();
  const out: DeepCheck[] = [];

  // 1. AGENTS.md sentinel
  const agentsPath = join(codexDir, 'AGENTS.md');
  if (existsSync(agentsPath)) {
    const content = await readFile(agentsPath, 'utf8');
    const present = content.includes('<!-- metalmind:codex:agents:begin -->');
    out.push({
      name: 'codex-agents-md',
      ok: present,
      detail: present ? 'sentinel block present' : 'sentinel block missing',
      remediation: present ? undefined : 'Run `metalmind stamp --host codex` to re-stamp.',
    });
  } else {
    out.push({
      name: 'codex-agents-md',
      ok: false,
      detail: 'AGENTS.md not stamped',
      remediation: 'Run `metalmind stamp --host codex`.',
    });
  }

  // 2. SessionStart hook (script + hooks.json entry)
  const hookScriptPath = join(codexDir, 'hooks', METALMIND_CODEX_HOOK_FILENAME);
  out.push({
    name: 'codex-hook-script',
    ok: existsSync(hookScriptPath),
    detail: existsSync(hookScriptPath) ? hookScriptPath : 'missing',
    remediation: existsSync(hookScriptPath) ? undefined : 'Run `metalmind stamp --host codex`.',
  });

  const hooksJsonPath = join(codexDir, 'hooks.json');
  if (existsSync(hooksJsonPath)) {
    try {
      const data = JSON.parse(await readFile(hooksJsonPath, 'utf8')) as {
        hooks?: { SessionStart?: Array<{ hooks?: Array<{ command?: string }> }> };
      };
      const groups = data?.hooks?.SessionStart ?? [];
      const ours = groups.find((g) =>
        g.hooks?.some(
          (h) =>
            typeof h?.command === 'string' && h.command.includes(METALMIND_CODEX_HOOK_FILENAME),
        ),
      );
      out.push({
        name: 'codex-hooks-json',
        ok: ours !== undefined,
        detail: ours !== undefined ? 'SessionStart entry registered' : 'SessionStart entry missing',
        remediation: ours !== undefined ? undefined : 'Run `metalmind stamp --host codex`.',
      });
    } catch (err) {
      out.push({
        name: 'codex-hooks-json',
        ok: false,
        detail: `parse error: ${err instanceof Error ? err.message : String(err)}`,
        remediation: 'Inspect ~/.codex/hooks.json for invalid JSON.',
      });
    }
  } else {
    out.push({
      name: 'codex-hooks-json',
      ok: false,
      detail: 'hooks.json absent',
      remediation: 'Run `metalmind stamp --host codex`.',
    });
  }

  // 3. Sandbox network_access
  const configTomlPath = join(codexDir, 'config.toml');
  if (existsSync(configTomlPath)) {
    const content = await readFile(configTomlPath, 'utf8');
    const ok =
      content.includes('# metalmind:codex:network:begin') &&
      content.includes('network_access = true');
    out.push({
      name: 'codex-network-access',
      ok,
      detail: ok
        ? 'sentinel block present + network_access=true'
        : 'sentinel missing or value wrong',
      remediation: ok ? undefined : 'Run `metalmind stamp --host codex`.',
    });
  } else {
    out.push({
      name: 'codex-network-access',
      ok: false,
      detail: 'config.toml absent',
      remediation: 'Run `metalmind stamp --host codex`.',
    });
  }

  // 4. Prefix rules
  const rulesPath = join(codexDir, 'rules', METALMIND_RULES_FILENAME);
  if (existsSync(rulesPath)) {
    const content = await readFile(rulesPath, 'utf8');
    const ok = content.includes('prefix_rule(["metalmind", "tap"]');
    out.push({
      name: 'codex-prefix-rules',
      ok,
      detail: ok ? rulesPath : 'malformed (no metalmind tap allow)',
      remediation: ok ? undefined : 'Run `metalmind stamp --host codex`.',
    });
  } else {
    out.push({
      name: 'codex-prefix-rules',
      ok: false,
      detail: 'metalmind.rules absent',
      remediation: 'Run `metalmind stamp --host codex`.',
    });
  }

  // 5. Skills
  const skillsRoot = join(codexDir, 'skills');
  const present = METALMIND_CODEX_SKILLS.filter((s) => existsSync(join(skillsRoot, s, 'SKILL.md')));
  out.push({
    name: 'codex-skills',
    ok: present.length === METALMIND_CODEX_SKILLS.length,
    detail:
      present.length === METALMIND_CODEX_SKILLS.length
        ? present.join(', ')
        : `missing: ${METALMIND_CODEX_SKILLS.filter((s) => !present.includes(s)).join(', ')}`,
    remediation:
      present.length === METALMIND_CODEX_SKILLS.length
        ? undefined
        : 'Run `metalmind stamp --host codex`.',
  });

  // 7. Codex auto-mirrors ~/.claude/skills/ to ~/.agents/skills/ on first
  // launch (one-time copy, no auto-refresh). If we ever fixed source
  // SKILL.md files post-mirror, the stale broken copies persist and
  // Codex logs `Skipped loading N skill(s)` on every launch. Detect by
  // checking whether our .shared/-sourced skills' on-disk content
  // differs from the live ~/.agents/skills/ copy.
  const agentsSkillsDir = join(homeDirPath, '.agents', 'skills');
  const mirrorIssues: string[] = [];
  for (const skill of ['writing-vault-notes']) {
    const mirrorPath = join(agentsSkillsDir, skill, 'SKILL.md');
    const cclPath = join(homeDirPath, '.claude', 'skills', skill, 'SKILL.md');
    if (!existsSync(mirrorPath) || !existsSync(cclPath)) continue;
    const mirror = await readFile(mirrorPath, 'utf8');
    const ccl = await readFile(cclPath, 'utf8');
    if (mirror !== ccl) mirrorIssues.push(skill);
  }
  if (mirrorIssues.length > 0) {
    out.push({
      name: 'codex-agents-mirror',
      ok: false,
      detail: `~/.agents/skills/{${mirrorIssues.join(',')}} stale vs ~/.claude/skills/ - Codex skips these on every launch with "Skipped loading N skill(s) due to invalid SKILL.md files"`,
      remediation: `rm -rf ${mirrorIssues.map((s) => `~/.agents/skills/${s}`).join(' ')}`,
    });
  } else if (existsSync(agentsSkillsDir)) {
    out.push({
      name: 'codex-agents-mirror',
      ok: true,
      detail: '~/.agents/skills/ in sync with ~/.claude/skills/',
    });
  }

  // 6. MCP (only when --check-mcp / --deep, since it spawns a subprocess).
  // The MCP server is OPT-IN via --with-mcp; absence is not a failure.
  // Mark not-registered as ok=true with informational detail so the doctor
  // summary doesn't flag a non-issue.
  //
  // Disambiguate "binary missing" from "command failed/timed out" via a
  // first `which codex` probe. `codex mcp list --json` may legitimately
  // time out (5s default in runCommand) when the user has live stdio MCP
  // servers (e.g. MCP_DOCKER) registered - Codex pings each one to report
  // status, which can exceed 5s. Misattributing that as "binary not on
  // PATH" was the v0.8.0 doctor lie this v0.8.1 patch fixes.
  if (opts.checkMcp) {
    const which = await runCommand('which', ['codex']);
    if (!which.ok) {
      out.push({
        name: 'codex-mcp',
        ok: true,
        detail: 'codex binary not on PATH - MCP check skipped (opt-in feature)',
      });
    } else {
      const res = await runCommand('codex', ['mcp', 'list', '--json']);
      if (!res.ok) {
        out.push({
          name: 'codex-mcp',
          ok: true,
          detail:
            'codex mcp list failed or timed out - MCP check skipped (opt-in feature; common when live MCP servers slow Codex to ping)',
        });
      } else {
        try {
          const list = JSON.parse(res.stdout) as CodexMcpListEntry[];
          const ours = list.find((e) => e.name === DEFAULT_CODEX_MCP_NAME);
          if (ours === undefined) {
            out.push({
              name: 'codex-mcp',
              ok: true,
              detail: 'not registered - opt-in via `metalmind stamp --host codex --with-mcp`',
            });
          } else {
            const launch = metalmindMcpLaunch();
            const current = startsLaunch(ours, launch);
            const t = ours.transport;
            const shown = t?.url ?? [t?.command, ...(t?.args ?? [])].join(' ');
            const probe = current ? await probeMcpServer(launch) : null;
            out.push({
              name: 'codex-mcp',
              ok: current && probe?.ok === true,
              detail: !current
                ? `${DEFAULT_CODEX_MCP_NAME} starts an old or different command: ${shown}`
                : `${DEFAULT_CODEX_MCP_NAME} → ${shown}: ${probe?.detail}`,
              remediation: !current
                ? 'Run `metalmind stamp --host codex` to point it at this install.'
                : probe?.ok
                  ? undefined
                  : 'Run `metalmind mcp` by hand to see why the server does not start.',
            });
          }
        } catch {
          out.push({
            name: 'codex-mcp',
            ok: false,
            detail: 'codex mcp list returned non-JSON',
          });
        }
      }
    }
  }

  return out;
}

/**
 * Cursor per-host deep checks: metalmind-recall skill, sessionStart hook
 * (script + hooks.json entry). Only invoked when config.hosts.includes('cursor').
 */
export async function checkCursorInstall(opts: { cursorDir?: string } = {}): Promise<DeepCheck[]> {
  const cursorDir = opts.cursorDir ?? DEFAULT_CURSOR_DIR;
  const out: DeepCheck[] = [];

  // 1. metalmind-recall skill
  const skillPath = join(cursorDir, 'skills', 'metalmind-recall', 'SKILL.md');
  out.push({
    name: 'cursor-recall-skill',
    ok: existsSync(skillPath),
    detail: existsSync(skillPath) ? skillPath : 'metalmind-recall skill not installed',
    remediation: existsSync(skillPath) ? undefined : 'Run `metalmind stamp --host cursor`.',
  });

  // 2. sessionStart hook script
  const hookScriptPath = join(cursorDir, 'hooks', METALMIND_CURSOR_HOOK_FILENAME);
  out.push({
    name: 'cursor-hook-script',
    ok: existsSync(hookScriptPath),
    detail: existsSync(hookScriptPath) ? hookScriptPath : 'missing',
    remediation: existsSync(hookScriptPath) ? undefined : 'Run `metalmind stamp --host cursor`.',
  });

  // 3. hooks.json sessionStart entry
  const hooksJsonPath = join(cursorDir, 'hooks.json');
  if (existsSync(hooksJsonPath)) {
    try {
      const data = JSON.parse(await readFile(hooksJsonPath, 'utf8')) as {
        hooks?: { sessionStart?: Array<{ command?: string }> };
      };
      const entries = data?.hooks?.sessionStart ?? [];
      const ours = entries.find(
        (e) => typeof e?.command === 'string' && e.command.includes(METALMIND_CURSOR_HOOK_FILENAME),
      );
      out.push({
        name: 'cursor-hooks-json',
        ok: ours !== undefined,
        detail: ours !== undefined ? 'sessionStart entry registered' : 'sessionStart entry missing',
        remediation: ours !== undefined ? undefined : 'Run `metalmind stamp --host cursor`.',
      });
    } catch (err) {
      out.push({
        name: 'cursor-hooks-json',
        ok: false,
        detail: `parse error: ${err instanceof Error ? err.message : String(err)}`,
        remediation: 'Inspect ~/.cursor/hooks.json for invalid JSON.',
      });
    }
  } else {
    out.push({
      name: 'cursor-hooks-json',
      ok: false,
      detail: 'hooks.json absent',
      remediation: 'Run `metalmind stamp --host cursor`.',
    });
  }

  return out;
}

export async function checkAntigravityInstall(
  opts: { geminiDir?: string } = {},
): Promise<DeepCheck[]> {
  const geminiDir = opts.geminiDir ?? DEFAULT_GEMINI_DIR;
  const out: DeepCheck[] = [];
  const agentsPath = join(geminiDir, 'AGENTS.md');
  if (existsSync(agentsPath)) {
    const content = await readFile(agentsPath, 'utf8');
    const present = content.includes('<!-- metalmind:antigravity:agents:begin -->');
    out.push({
      name: 'antigravity-agents-md',
      ok: present,
      detail: present ? 'sentinel block present' : 'sentinel block missing',
      remediation: present ? undefined : 'Run `metalmind stamp --host antigravity` to re-stamp.',
    });
  } else {
    out.push({
      name: 'antigravity-agents-md',
      ok: false,
      detail: 'AGENTS.md not stamped',
      remediation: 'Run `metalmind stamp --host antigravity`.',
    });
  }

  const skillPath = join(antigravitySkillsRoot(geminiDir), 'metalmind-recall', 'SKILL.md');
  out.push({
    name: 'antigravity-recall-skill',
    ok: existsSync(skillPath),
    detail: existsSync(skillPath) ? skillPath : 'metalmind-recall skill not installed',
    remediation: existsSync(skillPath) ? undefined : 'Run `metalmind stamp --host antigravity`.',
  });
  return out;
}

export async function checkGrokInstall(
  opts: { grokDir?: string; claudeAlsoHost?: boolean } = {},
): Promise<DeepCheck[]> {
  if (opts.claudeAlsoHost) {
    return [
      {
        name: 'grok-via-claude',
        ok: true,
        detail: "Grok reads metalmind from Claude Code's files",
      },
    ];
  }
  const grokDir = opts.grokDir ?? DEFAULT_GROK_DIR;
  const rulesPath = grokRulesPath(grokDir);
  const skillPath = join(grokSkillsRoot(grokDir), 'metalmind-recall', 'SKILL.md');
  return [
    {
      name: 'grok-rules',
      ok: existsSync(rulesPath),
      detail: existsSync(rulesPath) ? rulesPath : 'metalmind.md not stamped',
      remediation: existsSync(rulesPath) ? undefined : 'Run `metalmind stamp --host grok`.',
    },
    {
      name: 'grok-recall-skill',
      ok: existsSync(skillPath),
      detail: existsSync(skillPath) ? skillPath : 'metalmind-recall skill not installed',
      remediation: existsSync(skillPath) ? undefined : 'Run `metalmind stamp --host grok`.',
    },
  ];
}

export async function checkGraphifyResidue(
  groups: ForgeGroups,
  opts: { settingsPath?: string; homeDir?: string } = {},
): Promise<DeepCheck> {
  const leftovers: string[] = [];

  if (await isGraphifyInstalled()) leftovers.push('graphify still installed');

  const hooks = await findGraphifyHooks(opts.settingsPath);
  if (hooks.length > 0) {
    leftovers.push(`graphify hook in ~/.claude/settings.json (${hooks.join(', ')})`);
  }

  const homeStamp = join(opts.homeDir ?? homedir(), 'CLAUDE.md');
  const homeText = await readFile(homeStamp, 'utf8').catch(() => '');
  if (homeText.includes('## graphify')) leftovers.push('graphify stamp in ~/CLAUDE.md');

  const repos = new Set(Object.values(groups).flatMap((g) => g.repos ?? []));
  const staleGraphs = [...repos].filter((repo) =>
    existsSync(join(repo, 'graphify-out', 'graph.json')),
  );
  if (staleGraphs.length > 0) {
    leftovers.push(
      `${staleGraphs.length} repo${staleGraphs.length === 1 ? '' : 's'} with a stale graphify-out/`,
    );
  }

  if (leftovers.length === 0) {
    return { name: 'graphify-residue', ok: true, detail: 'none' };
  }

  const steps = ['any metalmind command clears the hook and stamp automatically.'];
  if (leftovers.some((l) => l.startsWith('graphify still'))) {
    steps.push('Remove the binary with `uv tool uninstall graphifyy`.');
  }
  if (staleGraphs.length > 0) {
    steps.push(`\`rm -rf ${staleGraphs.map((r) => join(r, 'graphify-out')).join(' ')}\``);
  }

  return {
    name: 'graphify-residue',
    ok: false,
    detail: leftovers.join('; '),
    remediation: steps.join(' '),
  };
}

export async function checkIntentSkills(groups: ForgeGroups): Promise<DeepCheck> {
  const repoCount = new Set(Object.values(groups).flatMap((g) => g.repos ?? [])).size;
  if (repoCount === 0) {
    return { name: 'intent-skills', ok: true, detail: 'no forge repos registered' };
  }

  const { repos } = await scanForgeIntentSkills(groups);
  const scanned = repos.filter((r) => r.status === 'ok');
  if (scanned.length === 0) {
    return {
      name: 'intent-skills',
      ok: true,
      detail: `intent CLI not available in any of ${repoCount} forge repos - skipped`,
    };
  }

  const withSkills = scanned.filter((r) => r.packages.length > 0);
  const skillCount = withSkills.reduce((n, r) => n + r.skillCount, 0);
  const packageCount = withSkills.reduce((n, r) => n + r.packages.length, 0);
  if (skillCount === 0) {
    return {
      name: 'intent-skills',
      ok: true,
      detail: `no intent-enabled dependencies in ${scanned.length} scanned repos`,
    };
  }

  const named = withSkills
    .slice(0, 3)
    .map((r) => `${basename(r.repo)}: ${r.packages.map((p) => p.name).join(', ')}`)
    .join('; ');
  return {
    name: 'intent-skills',
    ok: true,
    detail: `${skillCount} skills from ${packageCount} packages across ${withSkills.length} repos (${named}${withSkills.length > 3 ? ', …' : ''}) - wire them in with \`intent install\` in the repo`,
  };
}

export async function checkCodeRefsIntegrity(
  vaultPath: string,
  groups: ForgeGroups,
): Promise<DeepCheck> {
  const perNote = await collectVaultCodeRefs(vaultPath);
  if (perNote.size === 0) {
    return { name: 'code-refs-integrity', ok: true, detail: 'no code refs in vault frontmatter' };
  }
  const problems: string[] = [];
  const weak: string[] = [];
  let total = 0;
  const deadline = Date.now() + 10_000;
  const cache = new Map<string, { status: CodeRefStatus; detail?: string }>();
  for (const [stem, refs] of perNote) {
    const results = await verifyCodeRefs(refs, groups, { deadline, cache });
    total += results.length;
    for (const r of results) {
      if (r.status !== 'ok') problems.push(`${stem}: ${r.ref} ${r.status}`);
      else if (r.detail) weak.push(`${stem}: ${r.ref}`);
    }
  }
  const weakNote =
    weak.length > 0
      ? ` · ${weak.length} matched a reference but no definition (${weak.slice(0, 3).join(', ')}${weak.length > 3 ? ', …' : ''})`
      : '';
  return {
    name: 'code-refs-integrity',
    ok: problems.length === 0,
    detail:
      problems.length === 0
        ? `${total} code refs across ${perNote.size} notes all resolve${weakNote}`
        : problems.slice(0, 5).join('; ') +
          (problems.length > 5 ? ` (+${problems.length - 5} more)` : '') +
          weakNote,
    remediation:
      problems.length === 0
        ? undefined
        : `update the notes (${command('scribe patch')} --find/--replace or --code), or register the repo with \`${command('forge add')}\``,
  };
}

interface SupersedeEntry {
  stem: string;
  supersededBy: string | null;
  supersedes: string | null;
}

async function collectSupersedeEntries(
  vaultPath: string,
  collisions: Set<string> = new Set(),
): Promise<Map<string, SupersedeEntry>> {
  const { readdir } = await import('node:fs/promises');
  const entries = new Map<string, SupersedeEntry>();
  const skip = new Set(['.obsidian', '.metalmind-stack', '.trash', '.git']);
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
        if (!skip.has(item.name)) await walk(full);
        continue;
      }
      if (item.isSymbolicLink()) continue;
      if (!item.name.endsWith('.md')) continue;
      const fm = await readNoteFrontmatter(full);
      const stem = item.name.replace(/\.md$/, '');
      if (entries.has(stem)) collisions.add(stem);
      entries.set(stem, {
        stem,
        supersededBy: frontmatterString(fm, 'superseded_by'),
        supersedes: frontmatterString(fm, 'supersedes'),
      });
    }
  };
  await walk(vaultPath);
  return entries;
}

export async function checkSupersedeIntegrity(vaultPath: string): Promise<DeepCheck> {
  const collisions = new Set<string>();
  const entries = await collectSupersedeEntries(vaultPath, collisions);
  const problems: string[] = [];
  const prose: string[] = [];
  for (const stem of collisions) {
    problems.push(`two notes share the stem '${stem}' - supersede pointers resolve by stem`);
  }

  for (const e of entries.values()) {
    if (e.supersededBy) {
      if (!looksLikeNoteStem(e.supersededBy)) {
        prose.push(`${e.stem}: superseded_by is prose, not a note stem`);
      } else if (!entries.has(e.supersededBy)) {
        problems.push(`${e.stem}: superseded_by '${e.supersededBy}' does not resolve`);
      }
    }
    if (e.supersedes) {
      if (!looksLikeNoteStem(e.supersedes)) {
        prose.push(`${e.stem}: supersedes is prose, not a note stem`);
        continue;
      }
      const target = entries.get(e.supersedes);
      if (!target) {
        problems.push(`${e.stem}: supersedes '${e.supersedes}' does not resolve`);
      } else if (target.supersededBy !== e.stem) {
        problems.push(
          `${e.stem}: claims to supersede '${e.supersedes}', but that note points at '${target.supersededBy ?? 'nothing'}'`,
        );
      }
    }
  }

  for (const start of entries.values()) {
    if (!start.supersededBy) continue;
    const seen = new Set<string>([start.stem]);
    let cur = entries.get(start.supersededBy);
    while (cur?.supersededBy) {
      if (seen.has(cur.stem)) {
        problems.push(`supersede cycle through '${cur.stem}'`);
        break;
      }
      seen.add(cur.stem);
      cur = entries.get(cur.supersededBy);
    }
  }

  const unique = [...new Set(problems)];
  const uniqueProse = [...new Set(prose)];

  if (unique.length > 0) {
    return {
      name: 'supersede-integrity',
      ok: false,
      detail:
        unique.slice(0, 5).join('; ') + (unique.length > 5 ? ` (+${unique.length - 5} more)` : ''),
      remediation: `fix the named frontmatter fields, or re-run \`${command('scribe supersede --force')}\` to re-point`,
    };
  }

  if (uniqueProse.length > 0) {
    return {
      name: 'supersede-integrity',
      ok: true,
      detail: `pointers resolve; ${uniqueProse.length} note(s) carry prose instead of a pointer - ${uniqueProse.slice(0, 3).join('; ')}${uniqueProse.length > 3 ? ` (+${uniqueProse.length - 3} more)` : ''}`,
      remediation: `not a failure - a human-written value was never a pointer. Move it into the body and run \`${command('scribe supersede <old> <new>')}\` to record the real link.`,
    };
  }

  return {
    name: 'supersede-integrity',
    ok: true,
    detail: 'all supersede pointers resolve, no stale reverse links, no cycles',
  };
}

export async function checkUpgradeState(
  config: Config,
  opts: { markerFile?: string; current?: string } = {},
): Promise<DeepCheck[]> {
  const current = opts.current ?? pkg.version;
  const stamped = await readStampedVersion(opts.markerFile ?? AUTO_STAMP_PATHS.marker);
  const agentsMd = join(config.vaultPath, 'AGENTS.md');
  const hasAgentsBlock =
    existsSync(agentsMd) &&
    (await readFile(agentsMd, 'utf8')).includes('<!-- metalmind:managed:begin -->');
  const typeGaps = typeGapSummary(
    await scribeBackfillType({ vaultRoot: config.vaultPath }, { dryRun: true, fromFolder: true }),
  );
  return [
    {
      name: 'stamped-version',
      ok: stamped === current,
      detail:
        stamped === current
          ? `managed files stamped by ${current}`
          : `managed files stamped by ${stamped ?? 'an unrecorded version'}, CLI is ${current}`,
      remediation: stamped === current ? undefined : 'Run `metalmind stamp`.',
    },
    {
      name: 'vault-agents-md',
      ok: hasAgentsBlock,
      detail: hasAgentsBlock ? 'sentinel block present' : 'sentinel block missing',
      remediation: hasAgentsBlock ? undefined : 'Run `metalmind stamp`.',
    },
    {
      name: 'note-types',
      ok: true,
      detail: typeGaps ?? 'every note has kind: and type:',
    },
  ];
}

export async function runDeepChecks(config: Config): Promise<DeepCheck[]> {
  const installClaude = config.hosts.includes('claude');
  const installCodex = config.hosts.includes('codex');
  const installCursor = config.hosts.includes('cursor');
  const installAntigravity = config.hosts.includes('antigravity');
  const installGrok = config.hosts.includes('grok');

  const stamps = installClaude ? await checkClaudeMdSentinel(config) : [];
  const codexChecks = installCodex ? await checkCodexInstall({ checkMcp: true }) : [];
  const cursorChecks = installCursor ? await checkCursorInstall() : [];
  const antigravityChecks = installAntigravity ? await checkAntigravityInstall() : [];
  const grokChecks = installGrok
    ? await checkGrokInstall({ claudeAlsoHost: config.hosts.includes('claude') })
    : [];
  const desktopChecks = config.hosts.includes('claude-desktop')
    ? [await checkClaudeDesktop(pkg.version)]
    : [];

  const [watcher, http, recallAuth, supersede, codeRefs, intentSkills, graphifyResidue] =
    await Promise.all([
      checkWatcherService(),
      checkRecallHttp(),
      checkRecallAuth(),
      checkSupersedeIntegrity(config.vaultPath),
      checkCodeRefsIntegrity(config.vaultPath, config.forge.groups),
      checkIntentSkills(config.forge.groups),
      checkGraphifyResidue(config.forge.groups),
    ]);

  return [
    watcher,
    http,
    recallAuth,
    checkInstallManifest(config),
    supersede,
    codeRefs,
    intentSkills,
    graphifyResidue,
    ...stamps,
    ...(await checkUpgradeState(config)),
    ...codexChecks,
    ...cursorChecks,
    ...antigravityChecks,
    ...grokChecks,
    ...desktopChecks,
  ];
}

async function setRecallLog(on: boolean): Promise<void> {
  const config = await readConfig();
  if (!config) {
    log.error('No metalmind config yet. Run `metalmind init` first.');
    process.exitCode = 1;
    return;
  }
  config.recall.logQueries = on;
  await writeConfig(config);
  await installWatcher({
    vaultPath: config.vaultPath,
    watcherBin: await resolveWatcherBinPath(),
    recallLogPath: on ? RECALL_LOG_PATH : '',
    forceRestart: true,
  });
  log.success(on ? `Recall log on: queries are written to ${RECALL_LOG_PATH}` : 'Recall log off');
}

async function setRecallToken(on: boolean): Promise<void> {
  const config = await readConfig();
  if (!config) {
    log.error('No metalmind config yet. Run `metalmind init` first.');
    process.exitCode = 1;
    return;
  }
  config.recall.requireToken = on;
  await writeConfig(config);
  await installWatcher({
    vaultPath: config.vaultPath,
    watcherBin: await resolveWatcherBinPath(),
    requireToken: on,
    forceRestart: true,
  });
  log.success(
    on
      ? 'Recall token required: other accounts on this machine can no longer query your vault'
      : 'Recall token not required',
  );
}

export async function doctor(invokedAs = 'doctor', opts: DoctorOptions = {}): Promise<void> {
  if (opts.recallLog) {
    await setRecallLog(opts.recallLog === 'on');
    return;
  }
  if (opts.recallToken) {
    await setRecallToken(opts.recallToken === 'on');
    return;
  }
  if (opts.recallAudit) {
    intro(`metalmind ${invokedAs} --recall-audit`);
    await runRecallAudit({ days: opts.recallAuditDays });
    outro('Audit complete.');
    return;
  }
  if (opts.checks) {
    intro(`metalmind ${invokedAs} --checks`);
    const config = await readConfig();
    if (!config) {
      log.error('No metalmind config. Run `metalmind init` first.');
      process.exitCode = 1;
      return;
    }
    const result = await runDoctorChecks({
      vaultPath: config.vaultPath,
      yes: opts.yes,
      isTTY: Boolean(process.stdin.isTTY),
      ask: async (check) => {
        const answer = await confirm({
          message: `Run check for ${check.relPath}?`,
          initialValue: false,
        });
        return answer === true;
      },
    });
    for (const line of result.lines) log.info(line);
    outro(result.failed > 0 ? `${result.failed} check(s) failed.` : 'Checks complete.');
    if (result.exitCode !== 0) process.exitCode = result.exitCode;
    return;
  }
  intro(`metalmind ${invokedAs}${opts.deep ? ' --deep' : ''}`);

  log.step('Prerequisites');
  const prereqs = await detectPrereqs();
  for (const r of prereqs) {
    if (r.ok) {
      log.success(`${r.name.padEnd(14)} ${r.detail}`);
    } else {
      log.error(`${r.name.padEnd(14)} ${r.detail}`);
      if (r.remediation) log.info(`  → ${r.remediation}`);
    }
  }
  const failed = prereqs.filter((r) => !r.ok).length;

  log.step('Config');
  const config = await readConfig();
  if (!config) {
    log.warn(`No config at ${CONFIG_PATH}`);
    log.info('Run `metalmind init` to perform the interactive setup.');
  } else {
    log.success(`Config at ${CONFIG_PATH}`);
    log.info(`flavor:         ${config.flavor}`);
    log.info(`vaultPath:      ${config.vaultPath}`);
    log.info(`hosts:          ${config.hosts.join(', ')}`);
    log.info(`embeddings:     ${config.embeddings.provider}`);
    log.info(`recall.default: ${config.recall.defaultTier}`);
    log.info(`mcp:            ${config.mcp.registered.join(', ') || '(none)'}`);
    log.info(`hooks.claude:   ${config.hooks.claudeCode}`);
    log.info(`forge.groups:   ${Object.keys(config.forge.groups).join(', ') || '(none)'}`);

    const obsidian = await detectObsidian();
    if (obsidian.found) {
      log.info(`obsidian:       detected (${obsidian.location})`);
    } else {
      log.info('obsidian:       not detected - vault works without it');
      log.info(`  install hint: ${obsidian.installHint}`);
    }

    const tolaria = await detectTolaria();
    if (tolaria.found) {
      log.info(`tolaria:        detected (${tolaria.location})`);
    } else {
      log.info('tolaria:        not detected - vault works without it');
      log.info(`  install hint: ${tolaria.installHint}`);
    }
  }

  let deepFailed = 0;
  if (opts.deep && config) {
    log.step('Runtime');
    const deep = await runDeepChecks(config);
    for (const c of deep) {
      if (c.ok) log.success(`${c.name.padEnd(22)} ${c.detail}`);
      else {
        log.error(`${c.name.padEnd(22)} ${c.detail}`);
        if (c.remediation) log.info(`  → ${c.remediation}`);
        deepFailed++;
      }
    }
  }

  const totalFailed = failed + deepFailed;
  const summary =
    totalFailed === 0 && config
      ? 'All systems nominal.'
      : totalFailed > 0
        ? `${totalFailed} issue(s) flagged - see remediation above.`
        : 'Prereqs ok; no config - run `metalmind init`.';
  outro(summary);

  if (totalFailed > 0) process.exitCode = 1;
}
