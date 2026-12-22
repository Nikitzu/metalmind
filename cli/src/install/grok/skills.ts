import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getTemplatesDir } from '../../util/paths.js';
import {
  removeLegacySkills,
  renderFlavorSentinels,
  renderSkillSentinels,
  resolvePartials,
} from '../templates.js';
import { DEFAULT_GROK_DIR, recallCommand } from './shared.js';

export const METALMIND_GROK_SKILLS = [
  'metalmind-recall',
  'writing-vault-notes',
  'save',
  'sync',
  'save-sync',
  'metalmind-cli',
] as const;
export type MetalmindGrokSkill = (typeof METALMIND_GROK_SKILLS)[number];

const SOURCE: Record<MetalmindGrokSkill, '.shared' | 'codex' | 'cursor' | 'claude'> = {
  'metalmind-recall': 'cursor',
  'writing-vault-notes': '.shared',
  save: 'codex',
  sync: 'codex',
  'save-sync': 'codex',
  'metalmind-cli': 'claude',
};

async function copyTree(
  srcDir: string,
  destDir: string,
  render: (raw: string) => Promise<string>,
): Promise<void> {
  await mkdir(destDir, { recursive: true });
  for (const entry of await readdir(srcDir, { withFileTypes: true })) {
    const src = join(srcDir, entry.name);
    const dest = join(destDir, entry.name);
    if (entry.isDirectory()) await copyTree(src, dest, render);
    else if (entry.name.endsWith('.md'))
      await writeFile(dest, await render(await readFile(src, 'utf8')), 'utf8');
    else await copyFile(src, dest);
  }
}

export function grokSkillsRoot(grokDir = DEFAULT_GROK_DIR): string {
  return join(grokDir, 'skills');
}

export async function copyGrokSkills(opts: {
  flavor: 'scadrial' | 'classic';
  templatesDir?: string;
  grokDir?: string;
  eodHook?: boolean;
  notifications?: boolean;
}): Promise<{ copied: MetalmindGrokSkill[] }> {
  const templatesDir = opts.templatesDir ?? getTemplatesDir();
  const root = grokSkillsRoot(opts.grokDir);
  await mkdir(root, { recursive: true });
  await removeLegacySkills(root);
  const recall = recallCommand(opts.flavor);
  const render = async (raw: string) =>
    renderSkillSentinels(
      renderFlavorSentinels(await resolvePartials(raw, templatesDir), opts.flavor),
      { eodHook: opts.eodHook ?? true, notifications: opts.notifications ?? true },
    )
      .replace(/\{\{RECALL_CMD\}\}/g, recall)
      .replace(/^model: .*\n/m, '');
  const copied: MetalmindGrokSkill[] = [];
  for (const skill of METALMIND_GROK_SKILLS) {
    const tree = SOURCE[skill];
    const src = join(templatesDir, tree === '.shared' ? '.shared' : tree, 'skills', skill);
    if (!existsSync(src)) continue;
    await copyTree(src, join(root, skill), render);
    copied.push(skill);
  }
  return { copied };
}

export async function removeGrokSkills(
  opts: { grokDir?: string } = {},
): Promise<MetalmindGrokSkill[]> {
  const root = grokSkillsRoot(opts.grokDir);
  if (!existsSync(root)) return [];
  await removeLegacySkills(root);
  const removed: MetalmindGrokSkill[] = [];
  for (const skill of METALMIND_GROK_SKILLS) {
    const path = join(root, skill);
    if (existsSync(path)) {
      await rm(path, { recursive: true, force: true });
      removed.push(skill);
    }
  }
  return removed;
}
