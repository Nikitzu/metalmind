import type { MetalmindHost } from '../../config.js';
import { removeGrokRules, stampGrokRules } from './rules.js';
import { DEFAULT_GROK_DIR, grokReadsClaudeFiles } from './shared.js';
import { copyGrokSkills, type MetalmindGrokSkill, removeGrokSkills } from './skills.js';

export { GROK_READS_CLAUDE_FILES, grokReadsClaudeFiles } from './shared.js';

export interface InstallGrokOptions {
  vaultPath: string;
  flavor: 'scadrial' | 'classic';
  hosts: MetalmindHost[];
  eodHook?: boolean;
  notifications?: boolean;
  templatesDir?: string;
  grokDir?: string;
}

export interface InstallGrokResult {
  skipped: boolean;
  skills: MetalmindGrokSkill[];
}

export async function installGrok(opts: InstallGrokOptions): Promise<InstallGrokResult> {
  const grokDir = opts.grokDir ?? DEFAULT_GROK_DIR;
  if (grokReadsClaudeFiles(opts.hosts)) {
    await uninstallGrok({ grokDir });
    return { skipped: true, skills: [] };
  }
  await stampGrokRules({ ...opts, grokDir });
  const skills = await copyGrokSkills({ ...opts, grokDir });
  return { skipped: false, skills: skills.copied };
}

export async function uninstallGrok(
  opts: { grokDir?: string } = {},
): Promise<{ rules: boolean; skills: MetalmindGrokSkill[] }> {
  const grokDir = opts.grokDir ?? DEFAULT_GROK_DIR;
  const rules = await removeGrokRules({ grokDir });
  const skills = await removeGrokSkills({ grokDir });
  return { rules, skills };
}
