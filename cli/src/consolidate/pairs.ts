import { recallAuthHeaders } from '../backends/recall-token.js';
import { type LiveNote, samePairKind } from './scan.js';

export const SEARCH_K = 8;
export const QUERY_CHARS = 800;
export const CUT_JUDGED = 0.85;
const DEFAULT_HTTP_ENDPOINT = 'http://127.0.0.1:17317';
const SEARCH_TIMEOUT_MS = 2_500;

export interface SearchHit {
  file: string;
  score: number;
}

export type SearchFn = (query: string) => Promise<SearchHit[] | null>;

export interface Pair {
  a: string;
  b: string;
  score: number;
}

export function noteQuery(note: LiveNote): string {
  return `${note.title}\n${note.body}`.slice(0, QUERY_CHARS).trim();
}

export async function httpSearch(
  query: string,
  httpEndpoint?: string | null,
): Promise<SearchHit[] | null> {
  const endpoint = httpEndpoint || process.env.METALMIND_RECALL_HTTP || DEFAULT_HTTP_ENDPOINT;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${endpoint}/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await recallAuthHeaders()) },
      body: JSON.stringify({ query, k: SEARCH_K, mode: 'semantic-only' }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { hits?: Array<Record<string, unknown>> };
    return (json.hits ?? []).flatMap((h) =>
      typeof h.file === 'string' && typeof h.score === 'number'
        ? [{ file: h.file, score: h.score }]
        : [],
    );
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function canon(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export async function searchPairs(opts: {
  notes: LiveNote[];
  judged: boolean;
  search: SearchFn;
}): Promise<{ pairs: Pair[]; skipped: boolean }> {
  const cut = CUT_JUDGED;
  const byPath = new Map(opts.notes.map((n) => [n.relPath, n]));
  const byKey = new Map<string, Pair>();
  for (const note of opts.notes) {
    const query = noteQuery(note);
    if (!query) continue;
    const hits = await opts.search(query);
    if (hits === null) return { pairs: [], skipped: true };
    for (const hit of hits) {
      if (hit.file === note.relPath) continue;
      const other = byPath.get(hit.file);
      if (!other) continue;
      if (!samePairKind(note, other)) continue;
      if (hit.score < cut) continue;
      const [a, b] = canon(note.relPath, hit.file);
      const key = `${a}|${b}`;
      const prev = byKey.get(key);
      if (!prev || hit.score > prev.score) byKey.set(key, { a, b, score: hit.score });
    }
  }
  return { pairs: [...byKey.values()], skipped: false };
}
