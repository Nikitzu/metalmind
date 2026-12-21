import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { scribeSupersede, scribeUpdate } from '../scribe/scribe.js';
import type { Proposal } from './propose.js';

const SECTION = /^## (.+)$/gm;

function sections(body: string): Map<string, string> {
  const matches = [...body.matchAll(SECTION)];
  const out = new Map<string, string>();
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    if (!m || m.index === undefined) continue;
    const heading = (m[1] ?? '').trim();
    const start = m.index;
    const end = matches[i + 1]?.index ?? body.length;
    out.set(heading, body.slice(start, end).trim());
  }
  return out;
}

export function mergeAppend(keeper: string, donor: string, donorStem: string): string {
  const have = sections(keeper);
  const extra: string[] = [];
  for (const [heading, block] of sections(donor)) {
    if (!have.has(heading)) extra.push(block);
  }
  extra.push(`Merged from [[${donorStem}]].`);
  return extra.join('\n\n');
}

export async function applyProposal(
  proposal: Proposal,
  opts: { vaultRoot: string; dryRun: boolean },
): Promise<{ dryRun: boolean; commands: string[] }> {
  if (!proposal.apply) {
    throw new Error(`refuse: proposal ${proposal.id} is listed only`);
  }
  const ctx = { vaultRoot: opts.vaultRoot };
  if (proposal.kind === 'merge') {
    if (!proposal.keep || !proposal.drop) throw new Error('merge proposal missing notes');
    const keepRaw = await readFile(join(opts.vaultRoot, proposal.keep), 'utf8');
    const dropRaw = await readFile(join(opts.vaultRoot, proposal.drop), 'utf8');
    const dropStem = basename(proposal.drop, '.md');
    const append = mergeAppend(keepRaw, dropRaw, dropStem);
    await scribeUpdate(proposal.keep, append, ctx, { dryRun: opts.dryRun });
    await scribeSupersede(proposal.drop, proposal.keep, ctx, { dryRun: opts.dryRun });
    return { dryRun: opts.dryRun, commands: proposal.commands };
  }
  if (proposal.kind === 'supersede' || proposal.kind === 'gap') {
    if (!proposal.keep || !proposal.drop) throw new Error('supersede proposal missing notes');
    await scribeSupersede(proposal.drop, proposal.keep, ctx, { dryRun: opts.dryRun });
    return { dryRun: opts.dryRun, commands: proposal.commands };
  }
  throw new Error(`refuse: proposal ${proposal.id} is listed only`);
}
