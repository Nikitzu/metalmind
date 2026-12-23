import { failedChecksByPath } from '../checks/note-checks.js';
import { type CodeRefResult, type ForgeGroups, verifyCodeRefs } from '../coderefs/coderefs.js';
import { engineEnv, VAULT_RAG_SERVER_BIN } from '../install/vault-rag.js';
import { extractText, type McpToolResult, StdioMcpClient } from './mcp-client.js';
import { recallAuthHeaders } from './recall-token.js';

export type RecallTier = 'fast' | 'deep' | 'expand';

export type RecallMode = 'hybrid' | 'semantic-only' | 'keyword-only';

export interface RecallOptions {
  vaultPath: string;
  query: string;
  tier: RecallTier;
  k?: number;
  mode?: RecallMode;
  /** When true, log the HTTP-path failure to stderr before falling back. */
  verbose?: boolean;
  compact?: boolean;
  files?: boolean;
  budgetTokens?: number;
  neighbors?: boolean;
  asOf?: string;
  verifyCode?: boolean;
  forgeGroups?: ForgeGroups;
  /** Override the co-hosted HTTP recall endpoint. Defaults to env or config. */
  httpEndpoint?: string | null;
  /** Post-search hook: reorder or drop hits and return a tail line. When set,
   *  it replaces the watcher's low-confidence note. */
  judgeHits?: (hits: Array<Record<string, unknown>>) => Promise<{
    hits: Array<Record<string, unknown>>;
    tail: string;
  }>;
}

export interface RecallResult {
  tool: string;
  text: string;
  raw: McpToolResult;
  hits?: Array<Record<string, unknown>>;
  /** Transport used - 'http' is the fast local path, 'stdio' is the MCP fallback. */
  transport: 'http' | 'stdio';
}

const DEFAULT_HTTP_ENDPOINT = 'http://127.0.0.1:17317';
export const AS_OF_ENGINE_VERSION = '1.2.0';

export function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day
  );
}

function versionAtLeast(got: string, min: string): boolean {
  const parse = (v: string) => v.split('.').map((part) => Number.parseInt(part, 10));
  const a = parse(got);
  const b = parse(min);
  for (let i = 0; i < 3; i += 1) {
    const x = Number.isFinite(a[i]) ? (a[i] as number) : 0;
    const y = Number.isFinite(b[i]) ? (b[i] as number) : 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return true;
}
// Ollama cold-start + embed of the query can exceed 2s on the first call.
// 6s covers a cold local host without starving the stdio fallback on a real
// outage (we still fall through after the timeout).
const HTTP_TIMEOUT_MS = 6_000;

function resolveEndpoint(override?: string | null): string {
  return override || process.env.METALMIND_RECALL_HTTP || DEFAULT_HTTP_ENDPOINT;
}

function vaultRagSpawn(vaultPath: string): {
  command: string;
  args: string[];
  env: Record<string, string>;
} {
  return { command: VAULT_RAG_SERVER_BIN, args: [], env: engineEnv(vaultPath) };
}

async function httpGet(endpoint: string, path: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  try {
    const res = await fetch(`${endpoint}${path}`, {
      method: 'GET',
      headers: { ...(await recallAuthHeaders()) },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

async function assertAsOfEngine(opts: RecallOptions): Promise<void> {
  const endpoint = resolveEndpoint(opts.httpEndpoint);
  let health: { version?: string };
  try {
    health = (await httpGet(endpoint, '/health')) as { version?: string };
  } catch {
    throw new Error(`--as-of needs the HTTP recall path at ${endpoint}`);
  }
  const version = typeof health.version === 'string' ? health.version : '';
  if (!versionAtLeast(version, AS_OF_ENGINE_VERSION)) {
    throw new Error(
      `--as-of needs metamind-vault-rag ${AS_OF_ENGINE_VERSION} or later (engine reports ${version || 'unknown'}); upgrade the engine with metalmind stamp`,
    );
  }
}

async function httpPost(endpoint: string, path: string, body: unknown): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  try {
    const res = await fetch(`${endpoint}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await recallAuthHeaders()) },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

function rawFromText(text: string): McpToolResult {
  return { content: [{ type: 'text', text }] };
}

function confidenceNote(confidence: unknown): string {
  if (confidence !== 'low') return '';
  return '\nlow confidence: nothing in this vault scored like a real match for that query.';
}

function formatHits(hits: Array<Record<string, unknown>>): string {
  return hits.map((h) => JSON.stringify(h, null, 2)).join('\n');
}

const COMPACT_SNIPPET_CHARS = 240;

function lastHeadingSegment(heading: unknown): string {
  if (typeof heading !== 'string' || heading.length === 0) return '';
  const parts = heading.split(' / ');
  return (parts[parts.length - 1] ?? '').trim();
}

function snippet(text: unknown, max = COMPACT_SNIPPET_CHARS): string {
  if (typeof text !== 'string') return '';
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  const trimmed = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${trimmed.trimEnd()}…`;
}

function formatHitsCompact(hits: Array<Record<string, unknown>>, snippetMax?: number): string {
  const max = snippetMax ?? COMPACT_SNIPPET_CHARS;
  return hits
    .map((h, i) => {
      const score = typeof h.score === 'number' ? h.score.toFixed(3) : '-';
      const judged = h.judge as { level?: string } | undefined;
      const mark = judged?.level === 'answers' ? ' ✓' : '';
      const file = typeof h.file === 'string' ? h.file : '(unknown)';
      const head = lastHeadingSegment(h.heading);
      const headPart = head ? ` › ${head}` : '';
      const superseded =
        typeof h.superseded_by === 'string' && h.superseded_by
          ? ` → superseded by [[${h.superseded_by}]]`
          : '';
      const failed = checkFailedMark(h);
      const neighbors = neighborLines(h, Math.floor(max / 2));
      return `${i + 1}. [${score}]${mark} ${file}${headPart}${superseded}${failed}\n   ${snippet(h.text, max)}${neighbors}${codeRefWarnings(h)}`;
    })
    .join('\n');
}

function neighborLines(h: Record<string, unknown>, max: number): string {
  const nt = h.neighbor_text;
  if (typeof nt !== 'object' || nt === null) return '';
  const parts: string[] = [];
  for (const key of ['prev', 'next'] as const) {
    const text = (nt as Record<string, unknown>)[key];
    if (typeof text === 'string' && text) parts.push(`\n   ↳ ${key}: ${snippet(text, max)}`);
  }
  return parts.join('');
}

function formatHitsFiles(hits: Array<Record<string, unknown>>): string {
  return hits
    .map((h, i) => {
      const score = typeof h.score === 'number' ? h.score.toFixed(3) : '-';
      const file = typeof h.file === 'string' ? h.file : '(unknown)';
      const title =
        typeof h.note_title === 'string' && h.note_title
          ? h.note_title
          : firstHeadingSegment(h.heading);
      const superseded =
        typeof h.superseded_by === 'string' && h.superseded_by
          ? ` → superseded by [[${h.superseded_by}]]`
          : '';
      return `${i + 1}. [${score}] ${file}${title ? ` - ${title}` : ''}${superseded}${checkFailedMark(h)}`;
    })
    .join('\n');
}

function firstHeadingSegment(heading: unknown): string {
  if (typeof heading !== 'string' || heading.length === 0) return '';
  const first = (heading.split(' / ')[0] ?? '').trim();
  return first === '(root)' ? '' : first;
}

const BUDGET_SNIPPET_LADDER = [COMPACT_SNIPPET_CHARS, 200, 160, 120, 80];

function formatHitsBudget(hits: Array<Record<string, unknown>>, budgetTokens: number): string {
  const budgetChars = Math.max(1, budgetTokens) * 4;
  const pool = [...hits];
  let best = '';
  while (pool.length > 0) {
    for (const cap of BUDGET_SNIPPET_LADDER) {
      const rendered = formatHitsCompact(pool, cap);
      if (rendered.length <= budgetChars) return rendered;
      best = rendered;
    }
    pool.pop();
  }
  return best;
}

async function annotateTitles(
  hits: Array<Record<string, unknown>>,
  vaultPath: string,
): Promise<void> {
  const { resolveNotePath } = await import('../scribe/scribe.js');
  const { frontmatterString, readNoteFrontmatter } = await import('../scribe/frontmatter.js');
  for (const h of hits) {
    if (typeof h.file !== 'string') continue;
    try {
      const fm = await readNoteFrontmatter(resolveNotePath(h.file, vaultPath));
      const title = frontmatterString(fm, 'title');
      if (title) h.note_title = title;
    } catch {}
  }
}

async function annotateCodeRefs(
  hits: Array<Record<string, unknown>>,
  vaultPath: string,
  groups: ForgeGroups,
): Promise<void> {
  const { resolveNotePath } = await import('../scribe/scribe.js');
  const { frontmatterList, readNoteFrontmatter } = await import('../scribe/frontmatter.js');
  const deadline = Date.now() + 10_000;
  for (const h of hits) {
    if (typeof h.file !== 'string') continue;
    let refs: string[];
    try {
      refs = frontmatterList(await readNoteFrontmatter(resolveNotePath(h.file, vaultPath)), 'code');
    } catch {
      continue;
    }
    if (refs.length === 0) continue;
    h.code_refs = await verifyCodeRefs(refs, groups, { deadline });
  }
}

function checkFailedMark(h: Record<string, unknown>): string {
  if (h.check_failed !== true || typeof h.check_failed_at !== 'string') return '';
  return ` ⚠ check failed ${h.check_failed_at}`;
}

async function annotateFailedChecks(hits: Array<Record<string, unknown>>): Promise<string> {
  const failed = await failedChecksByPath();
  let count = 0;
  for (const h of hits) {
    if (typeof h.file !== 'string') continue;
    const rec = failed.get(h.file);
    if (!rec) continue;
    h.check_failed = true;
    h.check_failed_at = rec.failedAt;
    count += 1;
  }
  if (count === 0) return '';
  return count === 1 ? '1 shown hit has a failed check' : `${count} shown hits have a failed check`;
}

function hitsFromStdioText(text: string): Array<Record<string, unknown>> {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (Array.isArray(parsed)) return parsed as Array<Record<string, unknown>>;
    if (
      parsed &&
      typeof parsed === 'object' &&
      Array.isArray((parsed as { hits?: unknown }).hits)
    ) {
      return (parsed as { hits: Array<Record<string, unknown>> }).hits;
    }
  } catch {
    // stdio fallback often returns `file.md: score` lines
  }
  const hits: Array<Record<string, unknown>> = [];
  for (const match of text.matchAll(/^([^\s:]+\.md):/gm)) {
    if (match[1]) hits.push({ file: match[1] });
  }
  return hits;
}

async function annotateStdioResult(result: RecallResult): Promise<RecallResult> {
  const hits = result.hits ?? hitsFromStdioText(result.text);
  const tail = await annotateFailedChecks(hits);
  if (!tail) return { ...result, hits };
  const marks = hits
    .filter((h) => h.check_failed === true)
    .map((h) => `${h.file}: check failed ${h.check_failed_at}`)
    .join('\n');
  const text = `${result.text}\n${marks}\n${tail}`;
  return { ...result, hits, text, raw: rawFromText(text) };
}

function codeRefWarnings(h: Record<string, unknown>): string {
  if (!Array.isArray(h.code_refs)) return '';
  return (h.code_refs as CodeRefResult[])
    .filter((r) => r.status !== 'ok')
    .map((r) => `\n   ⚠ code ref ${r.status}: ${r.ref}`)
    .join('');
}

async function httpRecall(opts: RecallOptions): Promise<RecallResult | null> {
  const endpoint = resolveEndpoint(opts.httpEndpoint);
  const fmt = (hits: Array<Record<string, unknown>>): string => {
    if (opts.files) return formatHitsFiles(hits);
    if (opts.budgetTokens !== undefined) return formatHitsBudget(hits, opts.budgetTokens);
    if (opts.compact) return formatHitsCompact(hits);
    return formatHits(hits);
  };
  let checkTail = '';
  const annotate = async (hits: Array<Record<string, unknown>>): Promise<void> => {
    if (opts.files) await annotateTitles(hits, opts.vaultPath);
    if (opts.verifyCode) await annotateCodeRefs(hits, opts.vaultPath, opts.forgeGroups ?? {});
    const tail = await annotateFailedChecks(hits);
    checkTail = tail ? `\n${tail}` : '';
  };
  try {
    if (opts.tier === 'expand') {
      const body = (await httpPost(endpoint, '/expand', {
        query: opts.query,
        k: opts.k ?? 5,
      })) as {
        hits: Array<Record<string, unknown>>;
        expansions: unknown[];
      };
      await annotate(body.hits);
      const expandTail = opts.compact
        ? `\n+${body.expansions.length} linked (use --json for full)`
        : `\n---expansions---\n${JSON.stringify(body.expansions, null, 2)}`;
      const text = `${fmt(body.hits)}${expandTail}${checkTail}`;
      return {
        tool: 'http:expand',
        text,
        raw: rawFromText(text),
        hits: body.hits,
        transport: 'http',
      };
    }

    const searchBody: Record<string, unknown> = {
      query: opts.query,
      k: opts.k ?? 5,
      mode: opts.mode ?? 'hybrid',
      neighbors: opts.neighbors ?? false,
    };
    if (opts.asOf) searchBody.as_of = opts.asOf;
    const hits = (await httpPost(endpoint, '/search', searchBody)) as {
      hits: Array<Record<string, unknown>>;
      confidence?: string;
    };
    await annotate(hits.hits);
    let judgedTail = '';
    if (opts.judgeHits) {
      const judged = await opts.judgeHits(hits.hits);
      hits.hits = judged.hits;
      judgedTail = judged.tail ? `\n${judged.tail}` : '';
      const tail = await annotateFailedChecks(hits.hits);
      checkTail = tail ? `\n${tail}` : '';
    }
    const note = opts.judgeHits ? judgedTail : confidenceNote(hits.confidence);
    if (opts.tier === 'fast') {
      const text = `${fmt(hits.hits)}${note}${checkTail}`;
      return {
        tool: 'http:search',
        text,
        raw: rawFromText(text),
        hits: hits.hits,
        transport: 'http',
      };
    }

    // deep tier: search then related_notes on the top hit
    const topFile = (hits.hits[0]?.file as string | undefined) ?? null;
    if (!topFile) {
      const text = `${fmt(hits.hits)}${note}${checkTail}`;
      return {
        tool: 'http:search',
        text,
        raw: rawFromText(text),
        hits: hits.hits,
        transport: 'http',
      };
    }
    const related = await httpPost(endpoint, '/related', { file: topFile });
    const relatedTail = opts.compact
      ? `\n+related to ${topFile} (use --deep --json for full)`
      : `\n---related to ${topFile}---\n${JSON.stringify(related, null, 2)}`;
    const text = `${fmt(hits.hits)}${relatedTail}${note}${checkTail}`;
    return {
      tool: 'http:search+related',
      text,
      raw: rawFromText(text),
      hits: hits.hits,
      transport: 'http',
    };
  } catch (err) {
    if (opts.verbose) {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(
        `recall: HTTP path ${endpoint} failed (${message}); falling back to stdio MCP\n`,
      );
    }
    return null;
  }
}

async function stdioRecall(opts: RecallOptions): Promise<RecallResult> {
  const client = new StdioMcpClient();
  try {
    await client.start(vaultRagSpawn(opts.vaultPath));

    if (opts.tier === 'expand') {
      const raw = await client.callTool('expand_search', { query: opts.query, k: opts.k ?? 5 });
      return {
        tool: 'stdio:expand_search',
        text: extractText(raw),
        raw,
        transport: 'stdio',
      };
    }

    const hits = await client.callTool('search_vault', { query: opts.query, k: opts.k ?? 5 });
    if (opts.tier === 'fast') {
      return { tool: 'stdio:search_vault', text: extractText(hits), raw: hits, transport: 'stdio' };
    }

    const topFile = extractFirstFile(extractText(hits));
    if (!topFile) {
      return { tool: 'stdio:search_vault', text: extractText(hits), raw: hits, transport: 'stdio' };
    }
    const deepRaw = await client.callTool('related_notes', { file: topFile });
    const merged: McpToolResult = {
      content: [
        ...(hits.content ?? []),
        { type: 'text', text: `\n--- related to ${topFile} ---\n` },
        ...(deepRaw.content ?? []),
      ],
    };
    return {
      tool: 'stdio:search_vault+related_notes',
      text: extractText(merged),
      raw: merged,
      transport: 'stdio',
    };
  } finally {
    await client.close();
  }
}

export async function recall(opts: RecallOptions): Promise<RecallResult> {
  // Try the long-running HTTP endpoint co-hosted in the watcher first. Most
  // calls land here (sub-20ms). If the watcher isn't up, or the endpoint is
  // unreachable for any reason, fall back to spawning a per-call MCP server
  // over stdio (the slower but always-available path).
  if (opts.asOf) await assertAsOfEngine(opts);
  const http = await httpRecall(opts);
  if (http) return http;
  if (opts.asOf) {
    throw new Error('--as-of needs the HTTP recall path');
  }
  if (opts.verifyCode) {
    process.stderr.write(
      'recall: --verify-code skipped - fell back to the stdio transport, where code refs are not validated\n',
    );
  }
  return annotateStdioResult(await stdioRecall(opts));
}

export function extractFirstFile(rendered: string): string | null {
  const match = rendered.match(/^([^\s:]+\.md):/m) ?? rendered.match(/^###?\s+([^\s]+\.md)/m);
  return match?.[1] ?? null;
}
