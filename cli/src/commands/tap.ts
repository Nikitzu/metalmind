import { log } from '@clack/prompts';
import { isCalendarDay, type RecallMode, type RecallTier, recall } from '../backends/recall.js';
import { listRecentNotes } from '../backends/vault-browse.js';
import { readConfig } from '../config.js';
import { judgeEnabled } from '../judge/client.js';
import { JUDGED_FETCH_K } from '../judge/rerank.js';
import { makeTapJudgeHook } from '../judge/tap-hook.js';

export interface TapOptions {
  deep?: boolean;
  expand?: boolean;
  semanticOnly?: boolean;
  keywordOnly?: boolean;
  k?: number;
  json?: boolean;
  compact?: boolean;
  files?: boolean;
  budget?: number;
  neighbors?: boolean;
  asOf?: string;
  verbose?: boolean;
  listRecent?: number;
  verifyCode?: boolean;
  noJudge?: boolean;
}

function resolveMode(opts: TapOptions): RecallMode {
  if (opts.semanticOnly) return 'semantic-only';
  if (opts.keywordOnly) return 'keyword-only';
  return 'hybrid';
}

function resolveTier(opts: TapOptions, defaultTier: RecallTier): RecallTier {
  if (opts.expand) return 'expand';
  if (opts.deep) return 'deep';
  return defaultTier;
}

export async function tap(query: string | undefined, opts: TapOptions = {}): Promise<void> {
  const config = await readConfig();
  if (!config) {
    log.error('No metalmind config. Run `metalmind init` first.');
    process.exitCode = 1;
    return;
  }

  if (opts.listRecent !== undefined) {
    const notes = await listRecentNotes(config.vaultPath, opts.listRecent);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(notes, null, 2)}\n`);
      return;
    }
    for (const n of notes) {
      const iso = new Date(n.modifiedMs).toISOString().slice(0, 10);
      process.stdout.write(`\n${iso}  ${n.relPath}\n  ${n.title}\n`);
      if (n.excerpt) process.stdout.write(`  ${n.excerpt}\n`);
    }
    return;
  }

  if (opts.semanticOnly && opts.keywordOnly) {
    log.error('--semantic-only and --keyword-only are mutually exclusive.');
    process.exitCode = 1;
    return;
  }

  if (opts.budget !== undefined && (!Number.isInteger(opts.budget) || opts.budget <= 0)) {
    log.error('--budget takes a positive integer token count.');
    process.exitCode = 1;
    return;
  }

  if (!query?.trim()) {
    log.error('Usage: metalmind tap copper "<query>"  |  metalmind tap copper --list-recent N');
    process.exitCode = 1;
    return;
  }

  if (opts.asOf !== undefined) {
    if (!isCalendarDay(opts.asOf)) {
      log.error('--as-of takes a calendar day as YYYY-MM-DD.');
      process.exitCode = 1;
      return;
    }
    if (opts.expand) {
      log.error('--as-of cannot be combined with --expand.');
      process.exitCode = 1;
      return;
    }
  }

  const tier = resolveTier(opts, config.recall.defaultTier);
  const showMeta = opts.verbose ?? config.verbose;
  const judged = judgeEnabled(config.judge) && !opts.noJudge && tier !== 'expand';
  const k = opts.k ?? 5;
  const judgeHook = judged ? makeTapJudgeHook(config, query, k) : undefined;

  try {
    const result = await recall({
      vaultPath: config.vaultPath,
      query,
      tier,
      k: judged ? Math.max(k, JUDGED_FETCH_K) : opts.k,
      judgeHits: judgeHook,
      mode: resolveMode(opts),
      verbose: showMeta,
      compact: opts.compact,
      files: opts.files,
      budgetTokens: opts.budget,
      neighbors: opts.neighbors,
      asOf: opts.asOf,
      verifyCode: opts.verifyCode,
      forgeGroups: config.forge.groups,
      httpEndpoint: config.recall.httpEndpoint,
    });
    if (opts.json) {
      process.stdout.write(
        `${JSON.stringify({ tier, query, judged, text: result.text, hits: result.hits, raw: result.raw }, null, 2)}\n`,
      );
      return;
    }
    if (showMeta) log.info(`${tier} (${query.length} chars)`);
    if (
      opts.neighbors &&
      result.transport === 'http' &&
      result.hits &&
      result.hits.length > 0 &&
      !result.hits.some((h) => h.neighbor_text)
    ) {
      log.info(
        'no neighbor context returned - hits are single-chunk notes, or the watcher predates --neighbors (restart it after updating)',
      );
    }
    if (opts.neighbors && result.transport === 'stdio') {
      log.info('--neighbors needs the HTTP recall path; stdio fallback returned plain hits.');
    }
    process.stdout.write(`${result.text}\n`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error(`tap failed: ${message}`);
    process.exitCode = 1;
  }
}
