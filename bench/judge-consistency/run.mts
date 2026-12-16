import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { recallAuthHeaders } from '../../cli/src/backends/recall-token.js';
import { readConfig } from '../../cli/src/config.js';
import { type JudgeResult, judge, type Question } from '../../cli/src/judge/client.js';
import { answeredWord, JUDGED_FETCH_K, judgeHits } from '../../cli/src/judge/rerank.js';
import { gateDraft } from '../../cli/src/judge/scribe-gate.js';
import { findOverlappingNotes } from '../../cli/src/scribe/dedup.js';

export function rerankDecision(kept: string[], answered: string): string {
  return JSON.stringify({ top: kept[0] ?? null, kept: [...kept].sort(), answered });
}

export function gateDecision(refuse: string | null, supersedes: string[], lines: string[]): string {
  const verdicts = lines.map((l) => l.replace(/\s*\([^)]*\)\s*$/, '')).sort();
  return JSON.stringify({ refuse, supersedes: [...supersedes].sort(), verdicts });
}

export function flipShare(decisions: string[][]): { flipped: number; inputs: number } {
  const judged = decisions.filter((d) => d.length > 1);
  const flipped = judged.filter((d) => d.some((x) => x !== d[0])).length;
  return { flipped, inputs: judged.length };
}

function selfCheck(): void {
  assert.deepEqual(flipShare([['a', 'a'], ['a', 'b'], ['a']]), { flipped: 1, inputs: 2 });
  assert.deepEqual(flipShare([]), { flipped: 0, inputs: 0 });
  assert.equal(
    gateDecision(null, [], ['extends a.md (0.63, confidence 0.44)']),
    gateDecision(null, [], ['extends a.md (0.59, confidence 0.37)']),
  );
  assert.notEqual(gateDecision(null, [], ['extends a.md (0.6)']), gateDecision(null, [], []));
  assert.equal(rerankDecision(['a', 'b', 'c'], 'yes'), rerankDecision(['a', 'c', 'b'], 'yes'));
  assert.notEqual(rerankDecision(['a', 'b'], 'yes'), rerankDecision(['b', 'a'], 'yes'));
}

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? undefined : argv[i + 1];
};

selfCheck();
if (argv.includes('--self-check')) {
  console.log('self-check ok');
  process.exit(0);
}

const runs = Number(flag('runs') ?? 5);
const drafts = Number(flag('drafts') ?? 10);
const config = await readConfig();
if (!config) throw new Error('no metalmind config');
const endpoint = config.recall.httpEndpoint ?? 'http://127.0.0.1:17317';
const here = new URL('.', import.meta.url).pathname;

const withUid =
  ({ state, questions }: { state: unknown; questions: Record<string, Question> }) =>
  (): Promise<JudgeResult> =>
    judge({
      state: { uid: randomBytes(4).toString('hex'), ...(state as object) },
      questions,
      model: config.judge.model,
    });

async function search(query: string): Promise<Array<Record<string, unknown>>> {
  const res = await fetch(`${endpoint}/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await recallAuthHeaders()) },
    body: JSON.stringify({ query, k: JUDGED_FETCH_K }),
  });
  return ((await res.json()) as { hits?: Array<Record<string, unknown>> }).hits ?? [];
}

const readNote = (file: string) => readFile(join(config.vaultPath, file), 'utf8');

const queries = JSON.parse(
  await readFile(join(here, '../judge-relevance/queries.json'), 'utf8'),
) as Array<{ query: string }>;
const rerank: string[][] = [];
for (const { query } of queries) {
  const hits = await search(query);
  const seen: string[] = [];
  for (let r = 0; r < runs; r++) {
    const out = await judgeHits({
      query,
      hits,
      k: 5,
      readNote,
      judge: (o) => withUid(o)(),
    });
    if (!out.judged) continue;
    const kept = out.kept === 0 ? [] : out.hits.map((h) => h.file);
    const answered = out.answered === undefined ? '-' : answeredWord(out.answered);
    seen.push(rerankDecision(kept, answered));
  }
  rerank.push(seen);
}

const learnings = (await readdir(join(config.vaultPath, 'Learnings')))
  .filter((f) => f.endsWith('.md'))
  .sort()
  .slice(0, drafts);
const gate: string[][] = [];
for (const name of learnings) {
  const file = `Learnings/${name}`;
  const text = await readNote(file);
  const title = /^title:\s*"?(.+?)"?\s*$/m.exec(text)?.[1] ?? name;
  const body = text.replace(/^---\n[\s\S]*?\n---\n?/, '');
  const hits = await findOverlappingNotes({ title, body, httpEndpoint: endpoint, threshold: 0.6 });
  const seen: string[] = [];
  for (let r = 0; r < runs; r++) {
    const out = await gateDraft({
      draft: { title, body },
      exclude: [file],
      search: async () => hits,
      readNote,
      judge: (o) => withUid(o)(),
    });
    if (!out.judged) continue;
    seen.push(gateDecision(out.refuse, out.supersedes, out.lines));
  }
  gate.push(seen);
}

const summary = {
  runs,
  model: config.judge.model,
  rerank: flipShare(rerank),
  gate: flipShare(gate),
};
for (const [name, s] of [
  ['rerank', summary.rerank],
  ['scribe-gate', summary.gate],
] as const) {
  const pct = s.inputs ? ((100 * s.flipped) / s.inputs).toFixed(1) : '-';
  console.log(
    `${name.padEnd(12)} ${s.flipped} of ${s.inputs} inputs changed decision at least once (${pct}%)`,
  );
}
await mkdir(join(here, 'results'), { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
await writeFile(
  join(here, 'results', `consistency-${stamp}.json`),
  `${JSON.stringify({ summary, rerank, gate }, null, 2)}\n`,
);
