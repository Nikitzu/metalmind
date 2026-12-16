import { existsSync, readFileSync } from 'node:fs';
import { log } from '@clack/prompts';
import { command } from '../flavor.js';
import { RECALL_LOG_PATH } from '../install/vault-rag.js';
import { type JudgeLogEntry, readJudgeLog } from '../judge/log.js';
import { ANSWERED_NO } from '../judge/rerank.js';

export type Verdict = 'zero-hit' | 'weak' | 'ok' | 'unjudged';

export interface RecallLogEntry {
  ts: string;
  query: string;
  hit_count: number;
  top_files: string[];
  top_score: number | null;
  confidence?: 'high' | 'medium' | 'low' | null;
}

export interface Miss {
  query: string;
  count: number;
  zeroHit: boolean;
}

export interface WeekRow {
  start: string;
  queries: number;
  zero: number;
  weak: number;
  unjudged: number;
}

const MAX_MISSES = 25;
const TOP_NOTES = 10;
const DAY_MS = 86400 * 1000;
const WEEK_MS = 7 * DAY_MS;

export function parseRecallLog(
  text: string,
  sinceMs: number,
): { entries: RecallLogEntry[]; skipped: number } {
  const entries: RecallLogEntry[] = [];
  let skipped = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as RecallLogEntry;
      const t = Date.parse(e.ts);
      if (!Number.isFinite(t)) skipped += 1;
      else if (t >= sinceMs) entries.push(e);
    } catch {
      skipped += 1;
    }
  }
  return { entries, skipped };
}

export function classifyEntry(e: RecallLogEntry): Verdict {
  if (e.hit_count === 0) return 'zero-hit';
  if (e.confidence === undefined || e.confidence === null) return 'unjudged';
  return e.confidence === 'low' ? 'weak' : 'ok';
}

export function repeatedMisses(entries: RecallLogEntry[]): Miss[] {
  const groups = new Map<string, Miss>();
  for (const e of entries) {
    const verdict = classifyEntry(e);
    if (verdict !== 'zero-hit' && verdict !== 'weak') continue;
    const key = e.query.trim().toLowerCase();
    const g = groups.get(key);
    if (g) {
      g.count += 1;
      if (verdict === 'zero-hit') g.zeroHit = true;
    } else {
      groups.set(key, { query: e.query, count: 1, zeroHit: verdict === 'zero-hit' });
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, MAX_MISSES);
}

export function weeklyRows(entries: RecallLogEntry[], nowMs: number, days: number): WeekRow[] {
  const n = Math.ceil(days / 7);
  const windowStart = nowMs - days * DAY_MS;
  const rows: WeekRow[] = Array.from({ length: n }, (_, i) => ({
    start: new Date(Math.max(nowMs - (n - i) * WEEK_MS, windowStart)).toISOString().slice(0, 10),
    queries: 0,
    zero: 0,
    weak: 0,
    unjudged: 0,
  }));
  for (const e of entries) {
    const weeksBack = Math.max(0, Math.floor((nowMs - Date.parse(e.ts)) / WEEK_MS));
    const row = rows[n - 1 - weeksBack];
    if (!row) continue;
    row.queries += 1;
    const verdict = classifyEntry(e);
    if (verdict === 'zero-hit') row.zero += 1;
    else if (verdict === 'weak') row.weak += 1;
    else if (verdict === 'unjudged') row.unjudged += 1;
  }
  return rows;
}

export function weeklyUnanswered(
  entries: JudgeLogEntry[],
  nowMs: number,
  days: number,
): number[] | null {
  const n = Math.ceil(days / 7);
  const counts = new Array<number>(n).fill(0);
  let seen = false;
  for (const e of entries) {
    const t = Date.parse(e.ts);
    const noul = e.answers.find((a) => a.id === 'answered')?.noul;
    if (e.command !== 'tap' || noul === undefined || t < nowMs - days * DAY_MS) continue;
    const i = n - 1 - Math.max(0, Math.floor((nowMs - t) / WEEK_MS));
    if (i < 0) continue;
    seen = true;
    if (noul < ANSWERED_NO) counts[i] = (counts[i] ?? 0) + 1;
  }
  return seen ? counts : null;
}

export function topFoundNotes(
  entries: RecallLogEntry[],
  limit: number,
): { file: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const e of entries) {
    for (const file of new Set(e.top_files)) {
      if (file) counts.set(file, (counts.get(file) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([file, count]) => ({ file, count }))
    .sort((a, b) => b.count - a.count || a.file.localeCompare(b.file))
    .slice(0, limit);
}

export async function runRecallAudit(opts: { days?: number }): Promise<void> {
  const path = process.env.METALMIND_RECALL_LOG_PATH ?? RECALL_LOG_PATH;
  const days = opts.days ?? 56;
  const sinceMs = Date.now() - days * 86400 * 1000;

  log.step(`Recall audit (last ${days} day(s))`);
  if (!existsSync(path)) {
    log.warn(`No recall log at ${path}.`);
    log.info(
      [
        'Recall logging is off by default: the log captures queries verbatim, like shell',
        `history, and never leaves this machine. Turn it on with \`${command('pulse')} --recall-log on\`,`,
        'run a few queries, then re-run this audit.',
      ].join('\n'),
    );
    return;
  }

  const { entries, skipped } = parseRecallLog(readFileSync(path, 'utf8'), sinceMs);
  if (skipped > 0) log.warn(`Skipped ${skipped} unreadable line(s) in ${path}.`);
  if (entries.length === 0) {
    log.info(`Log exists at ${path} but no entries within the window.`);
    return;
  }

  const counts: Record<Verdict, number> = { 'zero-hit': 0, weak: 0, ok: 0, unjudged: 0 };
  for (const e of entries) counts[classifyEntry(e)] += 1;
  log.success(
    `${entries.length} queries scanned · ok=${counts.ok} · weak=${counts.weak} · zero=${counts['zero-hit']} · unjudged=${counts.unjudged}`,
  );
  if (counts.unjudged > 0) {
    log.info(
      'Unjudged: logged by an engine without confidence bands, or on an uncalibrated vault.',
    );
  }

  log.step('By week (oldest first)');
  const nowMs = Date.now();
  const unanswered = weeklyUnanswered(await readJudgeLog(), nowMs, days);
  weeklyRows(entries, nowMs, days).forEach((r, i) => {
    const extra = unanswered ? `  unanswered ${unanswered[i]}` : '';
    log.info(
      `${r.start}  queries ${r.queries}  zero ${r.zero}  weak ${r.weak}  unjudged ${r.unjudged}${extra}`,
    );
  });

  const top = topFoundNotes(entries, TOP_NOTES);
  if (top.length > 0) {
    log.step('Notes recall found most');
    for (const t of top) log.info(`${t.count}× ${t.file}`);
  }

  const misses = repeatedMisses(entries);
  if (misses.length === 0) {
    log.success('No weak or zero-hit queries in the window.');
    return;
  }
  log.step('Candidates for /save (queries that returned little)');
  for (const m of misses) {
    const tag = m.zeroHit ? '0-hit' : 'weak ';
    const times = m.count > 1 ? ` (${m.count}×)` : '';
    log.info(`[${tag}]${times} ${m.query}`);
  }
  log.info('');
  log.info(
    'Workflow: open the relevant note in your vault, refine it, then `/save` to surface a future query.',
  );
}
