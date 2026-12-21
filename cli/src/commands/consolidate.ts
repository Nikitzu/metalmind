import { confirm, isCancel } from '@clack/prompts';
import type { ForgeGroups } from '../coderefs/coderefs.js';
import { readConfig } from '../config.js';
import { applyProposal } from '../consolidate/apply.js';
import { httpSearch, type SearchFn, searchPairs } from '../consolidate/pairs.js';
import { LIST_CAP, type Proposal, propose } from '../consolidate/propose.js';
import {
  pairable,
  pairingNotes,
  scanVault,
  supersedeGaps,
  titlePairs,
  vaultStems,
} from '../consolidate/scan.js';
import { findStale } from '../consolidate/stale.js';
import { type JudgeConfig, judge as judgeCall, judgeEnabled } from '../judge/client.js';

export interface ConsolidateResult {
  code: number;
  out: string;
}

export interface ConsolidateDeps {
  vaultRoot: string;
  httpEndpoint?: string | null;
  search?: SearchFn;
  judgeEnabled?: boolean;
  judge?: Parameters<typeof propose>[0]['judge'];
  groups?: ForgeGroups;
  isTTY?: boolean;
  confirm?: () => Promise<boolean>;
  sync?: () => void;
  judgeConfig?: JudgeConfig;
  model?: string;
}

function formatList(
  proposals: Proposal[],
  extra: { skippedSearch: boolean; needsJudge: boolean },
): string {
  const lines: string[] = [];
  if (extra.skippedSearch) lines.push('near-duplicate search was skipped');
  if (extra.needsJudge) lines.push('duplicate detection needs the judge');
  const shown = proposals.slice(0, LIST_CAP);
  for (const p of shown) {
    const target = p.keep && p.drop ? `${p.drop} → ${p.keep}` : (p.note ?? '');
    lines.push(`${p.id}  ${p.kind}  ${target}`);
    for (const e of p.evidence) lines.push(`  ${e}`);
    for (const c of p.commands) lines.push(`  ${c}`);
    if (!p.apply) lines.push('  listed only; approve refused');
  }
  const remaining = proposals.length - shown.length;
  if (remaining > 0) lines.push(`${remaining} more`);
  if (proposals.length === 0) lines.push('no consolidation proposals');
  else {
    const kinds: Proposal['kind'][] = ['merge', 'supersede', 'gap', 'cycle', 'stale'];
    for (const kind of kinds) {
      lines.push(`${kind}: ${proposals.filter((p) => p.kind === kind).length}`);
    }
  }
  return lines.join('\n');
}

async function loadPass(deps: ConsolidateDeps, noJudge: boolean) {
  const notes = await scanVault(deps.vaultRoot);
  const stems = await vaultStems(deps.vaultRoot);
  const live = pairable(notes);
  const pairing = pairingNotes(notes);
  const judged =
    !noJudge && (deps.judgeEnabled ?? (deps.judgeConfig ? judgeEnabled(deps.judgeConfig) : false));
  const search = deps.search ?? ((q: string) => httpSearch(q, deps.httpEndpoint));
  const searched = judged
    ? await searchPairs({ notes: pairing, judged: true, search })
    : { pairs: [], skipped: false };
  const stale = await findStale(live, deps.groups ?? {});
  const built = await propose({
    notes: live,
    searchPairs: searched.pairs,
    titlePairs: titlePairs(notes),
    gaps: supersedeGaps(notes, stems),
    stale,
    judged,
    judge: deps.judge,
  });
  return {
    ...built,
    skippedSearch: searched.skipped,
    needsJudge: !judged || Boolean(built.unjudged),
  };
}

export async function runConsolidate(
  verb: 'list' | 'show' | 'approve',
  opts: { json?: boolean; noJudge?: boolean; id?: string; dryRun?: boolean; yes?: boolean },
  deps: ConsolidateDeps,
): Promise<ConsolidateResult> {
  const pass = await loadPass(deps, Boolean(opts.noJudge));
  if (verb === 'list') {
    if (opts.json) return { code: 0, out: JSON.stringify(pass.proposals) };
    return { code: 0, out: formatList(pass.proposals, pass) };
  }
  const proposal = pass.proposals.find((p) => p.id === opts.id);
  if (!proposal) return { code: 1, out: `no proposal ${opts.id ?? ''}` };
  if (verb === 'show') {
    return { code: 0, out: formatList([proposal], pass) };
  }
  if (!proposal.apply) {
    return { code: 1, out: `refuse: proposal ${proposal.id} is listed only` };
  }
  if (opts.dryRun) {
    const applied = await applyProposal(proposal, { vaultRoot: deps.vaultRoot, dryRun: true });
    const lines = [...proposal.commands, `dry-run: ${applied.commands.join('; ')}`];
    return { code: 0, out: lines.join('\n') };
  }
  const tty = deps.isTTY ?? Boolean(process.stdin.isTTY);
  if (!tty && !opts.yes) {
    return { code: 1, out: 'approve needs a TTY or --yes' };
  }
  if (tty && !opts.yes) {
    const ok = deps.confirm ? await deps.confirm() : false;
    if (!ok) return { code: 1, out: 'approve cancelled' };
  }
  await applyProposal(proposal, { vaultRoot: deps.vaultRoot, dryRun: false });
  return { code: 0, out: `applied ${proposal.id}` };
}

export async function consolidateListCmd(opts: { json?: boolean; judge?: boolean }): Promise<void> {
  const cfg = await readConfig();
  if (!cfg) {
    process.stderr.write('metalmind is not initialized - run `metalmind init` first\n');
    process.exitCode = 1;
    return;
  }
  const res = await runConsolidate(
    'list',
    { json: opts.json, noJudge: opts.judge === false },
    {
      vaultRoot: cfg.vaultPath,
      httpEndpoint: cfg.recall.httpEndpoint,
      groups: cfg.forge.groups,
      judgeEnabled: judgeEnabled(cfg.judge),
      judgeConfig: cfg.judge,
      model: cfg.judge.model,
      judge: async ({ state, questions }) =>
        judgeCall({ state, questions, model: cfg.judge.model }),
    },
  );
  process.stdout.write(`${res.out}\n`);
  if (res.code !== 0) process.exitCode = res.code;
}

export async function consolidateShowCmd(id: string): Promise<void> {
  const cfg = await readConfig();
  if (!cfg) {
    process.stderr.write('metalmind is not initialized - run `metalmind init` first\n');
    process.exitCode = 1;
    return;
  }
  const res = await runConsolidate(
    'show',
    { id },
    {
      vaultRoot: cfg.vaultPath,
      httpEndpoint: cfg.recall.httpEndpoint,
      groups: cfg.forge.groups,
      judgeEnabled: judgeEnabled(cfg.judge),
      judge: async ({ state, questions }) =>
        judgeCall({ state, questions, model: cfg.judge.model }),
    },
  );
  process.stdout.write(`${res.out}\n`);
  if (res.code !== 0) process.exitCode = res.code;
}

export async function consolidateApproveCmd(
  id: string,
  opts: { dryRun?: boolean; yes?: boolean },
): Promise<void> {
  const cfg = await readConfig();
  if (!cfg) {
    process.stderr.write('metalmind is not initialized - run `metalmind init` first\n');
    process.exitCode = 1;
    return;
  }
  const res = await runConsolidate(
    'approve',
    { id, dryRun: opts.dryRun, yes: opts.yes },
    {
      vaultRoot: cfg.vaultPath,
      httpEndpoint: cfg.recall.httpEndpoint,
      groups: cfg.forge.groups,
      judgeEnabled: judgeEnabled(cfg.judge),
      judge: async ({ state, questions }) =>
        judgeCall({ state, questions, model: cfg.judge.model }),
      confirm: async () => {
        const answer = await confirm({ message: `Apply proposal ${id}?` });
        return !isCancel(answer) && answer === true;
      },
    },
  );
  process.stdout.write(`${res.out}\n`);
  if (res.code !== 0) process.exitCode = res.code;
}
