import { existsSync } from 'node:fs';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getTemplatesDir } from '../../util/paths.js';
import { DEFAULT_METALMIND_MARKERS } from '../../util/sentinel.js';
import { resolvePartials } from '../templates.js';
import { DEFAULT_GROK_DIR, recallCommand } from './shared.js';

export function grokRulesPath(grokDir = DEFAULT_GROK_DIR): string {
  return join(grokDir, 'rules', 'metalmind.md');
}

export async function stampGrokRules(opts: {
  vaultPath: string;
  flavor: 'scadrial' | 'classic';
  templatesDir?: string;
  grokDir?: string;
}): Promise<void> {
  const templatesDir = opts.templatesDir ?? getTemplatesDir();
  const grokDir = opts.grokDir ?? DEFAULT_GROK_DIR;
  const target = grokRulesPath(grokDir);
  await mkdir(join(grokDir, 'rules'), { recursive: true });
  const blockSource = await readFile(
    join(templatesDir, 'codex', 'AGENTS.md.block.template'),
    'utf8',
  );
  const rendered = (await resolvePartials(blockSource, templatesDir))
    .replace(/\{\{VAULT_PATH\}\}/g, opts.vaultPath)
    .replace(/\{\{RECALL_CMD\}\}/g, recallCommand(opts.flavor));
  const body = rendered.endsWith('\n') ? rendered : `${rendered}\n`;
  await writeFile(
    target,
    `${DEFAULT_METALMIND_MARKERS.begin}\n${body}${DEFAULT_METALMIND_MARKERS.end}\n`,
    'utf8',
  );
}

export async function removeGrokRules(opts: { grokDir?: string } = {}): Promise<boolean> {
  const target = grokRulesPath(opts.grokDir);
  if (!existsSync(target)) return false;
  await unlink(target);
  return true;
}
