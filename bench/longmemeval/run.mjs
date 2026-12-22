#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertBuildUnderTest } from '../lib/build-guard.mjs';
import {
  answeredSplit,
  commitOf,
  makeJudge,
  recordJudgeTrace,
  spread,
} from '../lib/judge-pass.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CACHE = join(homedir(), '.cache', 'metalmind-bench', 'longmemeval');
const RESULTS_DIR = join(HERE, 'results');
const COLLECTION = 'metalmind_bench_longmemeval';
const MANIFEST_PATH = join(homedir(), '.metalmind', `${COLLECTION}.bench-manifest.json`);

function collectionFiles() {
  const dir = join(homedir(), '.metalmind');
  return ['fts', 'vec'].flatMap((prefix) =>
    ['', '-shm', '-wal'].map((suffix) => join(dir, `${prefix}-${COLLECTION}.db${suffix}`)),
  );
}
const K = Number(process.env.METALMIND_BENCH_K ?? 5);

function parseArgs(argv) {
  const args = {
    port: 17600,
    oracle: false,
    limit: 0,
    scale: 0,
    indexHours: 12,
    rerank: false,
    anyBuild: false,
    keepIndex: false,
    reuseIndex: false,
    judge: false,
    repeats: 1,
    asOf: false,
  };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--oracle') args.oracle = true;
    else if (argv[i] === '--keep-index') args.keepIndex = true;
    else if (argv[i] === '--reuse-index') args.reuseIndex = true;
    else if (argv[i] === '--port') args.port = Number(argv[++i]);
    else if (argv[i] === '--limit') args.limit = Number(argv[++i]);
    else if (argv[i] === '--scale') args.scale = Number(argv[++i]);
    else if (argv[i] === '--index-hours') args.indexHours = Number(argv[++i]);
    else if (argv[i] === '--rerank') args.rerank = true;
    else if (argv[i] === '--any-build') args.anyBuild = true;
    else if (argv[i] === '--judge') args.judge = true;
    else if (argv[i] === '--repeats') args.repeats = Math.max(1, Number(argv[++i]));
    else if (argv[i] === '--as-of') args.asOf = true;
  }
  if (args.reuseIndex) args.keepIndex = true;
  return args;
}

const teardowns = [];
function registerTeardown(fn) {
  teardowns.push(fn);
}
async function runTeardowns() {
  while (teardowns.length > 0) {
    const fn = teardowns.pop();
    await fn().catch(() => undefined);
  }
}

function runOnce(cmd, env, cwd, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, [], { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${cmd} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout.on('data', () => undefined);
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited ${code}: ${stderr.slice(-1000)}`));
    });
    child.on('error', reject);
  });
}

async function waitForHttp(endpoint, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${endpoint}/health`);
      if (res.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

export function searchBody(question, { k, rerank, asOf }) {
  const body = { query: question.query, k, rerank };
  if (asOf) {
    if (!question.question_date) {
      throw new Error(`--as-of needs question_date on ${question.id ?? 'a question'}`);
    }
    body.as_of = question.question_date;
  }
  return body;
}

async function searchOnce(endpoint, question, rerank = false, k = K, asOf = false) {
  const t0 = performance.now();
  const res = await fetch(`${endpoint}/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(searchBody(question, { k, rerank, asOf })),
  });
  const json = await res.json();
  return { hits: json.hits ?? [], elapsedMs: performance.now() - t0 };
}

function basenameOfHit(hit) {
  if (hit.file) return String(hit.file).split('/').pop();
  return null;
}

function hitRank(hits, expected) {
  for (let i = 0; i < hits.length; i += 1) {
    const b = basenameOfHit(hits[i]);
    if (b && expected.includes(b)) return i + 1;
  }
  return null;
}

function ndcgAt(hits, expected, k) {
  const seen = new Set();
  let dcg = 0;
  for (let i = 0; i < Math.min(hits.length, k); i += 1) {
    const b = basenameOfHit(hits[i]);
    if (b && expected.includes(b) && !seen.has(b)) {
      seen.add(b);
      dcg += 1 / Math.log2(i + 2);
    }
  }
  let idcg = 0;
  for (let i = 0; i < Math.min(expected.length, k); i += 1) idcg += 1 / Math.log2(i + 2);
  return idcg === 0 ? 0 : dcg / idcg;
}

function meanReciprocalRank(ranks) {
  if (ranks.length === 0) return 0;
  return ranks.reduce((acc, r) => acc + (r ? 1 / r : 0), 0) / ranks.length;
}

function percentile(sortedAsc, p) {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(sortedAsc.length - 1, Math.floor((p / 100) * sortedAsc.length));
  return sortedAsc[idx];
}

function rateAt(perQ, k) {
  const n = perQ.length;
  if (n === 0) return 0;
  return perQ.filter((r) => r.rank !== null && r.rank <= k).length / n;
}

function summarizeAnswerable(perQ) {
  const lat = perQ.map((r) => r.latencyMs).sort((a, b) => a - b);
  return {
    n: perQ.length,
    hitAt1: rateAt(perQ, 1),
    hitAt3: rateAt(perQ, 3),
    hitAt5: rateAt(perQ, 5),
    mrr: meanReciprocalRank(perQ.map((r) => r.rank)),
    ndcgAt5: perQ.length === 0 ? 0 : perQ.reduce((a, r) => a + r.ndcg, 0) / perQ.length,
    misses: perQ.filter((r) => r.rank === null).length,
    p50ms: percentile(lat, 50),
    p95ms: percentile(lat, 95),
  };
}

function signalValues(records, field) {
  return records.map((r) => (typeof r[field] === 'number' ? r[field] : 0)).sort((a, b) => a - b);
}

function scoreAbstention(answerable, abstention, field = 'topScore') {
  const answerableTops = signalValues(answerable, field);
  const abstentionTops = signalValues(abstention, field);

  let auc = 0;
  if (answerableTops.length > 0 && abstentionTops.length > 0) {
    let better = 0;
    for (const a of answerableTops) {
      for (const b of abstentionTops) {
        if (a > b) better += 1;
        else if (a === b) better += 0.5;
      }
    }
    auc = better / (answerableTops.length * abstentionTops.length);
  }

  return {
    n: abstention.length,
    auc,
    answerableTopP05: percentile(answerableTops, 5),
    answerableTopP50: percentile(answerableTops, 50),
    abstentionTopP50: percentile(abstentionTops, 50),
    abstentionTopP95: percentile(abstentionTops, 95),
  };
}

const SIGNALS = [
  ['fused (RRF)', 'topScore'],
  ['semantic cosine, top hit', 'semTop'],
  ['semantic cosine, best of top-5', 'semMax'],
  ['BM25, top hit', 'kwTop'],
  ['BM25, best of top-5', 'kwMax'],
];

function compareSignals(answerable, abstention) {
  return SIGNALS.map(([label, field]) => ({
    label,
    field,
    ...scoreAbstention(answerable, abstention, field),
  }));
}

function bestOf(hits, field) {
  const vals = hits.map((h) => h[field]).filter((v) => typeof v === 'number');
  return vals.length === 0 ? null : Math.max(...vals);
}

function pct(x) {
  return `${(x * 100).toFixed(0)}%`;
}

function renderTable(lines, byType, overall, heading) {
  if (heading) {
    lines.push(`## ${heading}`);
    lines.push('');
  }
  lines.push('| question type | n | hit@1 | hit@3 | hit@5 | MRR | NDCG@5 | misses |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const [type, s] of Object.entries(byType)) {
    lines.push(
      `| ${type} | ${s.n} | ${pct(s.hitAt1)} | ${pct(s.hitAt3)} | ${pct(s.hitAt5)} | ${s.mrr.toFixed(2)} | ${s.ndcgAt5.toFixed(2)} | ${s.misses} |`,
    );
  }
  lines.push(
    `| **all answerable** | ${overall.n} | ${pct(overall.hitAt1)} | ${pct(overall.hitAt3)} | ${pct(overall.hitAt5)} | ${overall.mrr.toFixed(2)} | ${overall.ndcgAt5.toFixed(2)} | ${overall.misses} |`,
  );
  lines.push('');
}

function renderSignals(lines, signals, rerankAbstention) {
  lines.push('## Confidence signals (which score knows it does not know)');
  lines.push('');
  lines.push(
    'Same 500 questions, same ranking. Only the score a caller would threshold on ' +
      'changes. Fusion ranks by position and discards magnitude, so the question is ' +
      'whether a raw retriever score separates answerable from unanswerable ' +
      'better than the fused score does.',
  );
  lines.push('');
  lines.push('| signal | AUC | answerable p50 | unanswerable p50 |');
  lines.push('|---|---|---|---|');
  for (const s of signals) {
    lines.push(
      `| ${s.label} | ${s.auc.toFixed(3)} | ${s.answerableTopP50.toFixed(4)} | ${s.abstentionTopP50.toFixed(4)} |`,
    );
  }
  if (rerankAbstention) {
    lines.push(
      `| cross-encoder (reference) | ${rerankAbstention.auc.toFixed(3)} | ${rerankAbstention.answerableTopP50.toFixed(4)} | ${rerankAbstention.abstentionTopP50.toFixed(4)} |`,
    );
  }
  lines.push('');
}

function renderMd({ meta, byType, overall, abstention, signals, rerankResults }) {
  const lines = [];
  lines.push('# LongMemEval results');
  lines.push('');
  lines.push(`- date: ${meta.timestamp}`);
  lines.push(`- fixture: ${meta.fixture} (${meta.sessions} sessions, ${meta.questions} questions)`);
  lines.push(`- haystack: ${meta.scale}`);
  lines.push(
    `- index time: ${meta.reusedIndex ? 'reused from an earlier run' : `${meta.indexElapsedSec.toFixed(1)}s`}`,
  );
  lines.push('');
  renderTable(lines, byType, overall, rerankResults ? 'Hybrid (no rerank)' : null);
  if (rerankResults) {
    renderTable(
      lines,
      rerankResults.summaryByType,
      rerankResults.overall,
      'Hybrid + cross-encoder rerank',
    );
    lines.push(
      `Rerank score separation: AUC ${rerankResults.abstention.auc.toFixed(3)} ` +
        `(answerable top p50 ${rerankResults.abstention.answerableTopP50.toFixed(4)} vs ` +
        `abstention ${rerankResults.abstention.abstentionTopP50.toFixed(4)}).`,
    );
    lines.push('');
  }
  lines.push('## Abstention (negative control)');
  lines.push('');
  lines.push(
    `${abstention.n} questions with no correct evidence in the corpus. AUC is the ` +
      'probability that a random answerable question outscores a random unanswerable one: ' +
      '0.5 is no signal, 1.0 is perfect separation. Threshold-accuracy is not reported ' +
      'because the classes are heavily imbalanced, so "always answerable" already scores 94%.',
  );
  lines.push('');
  lines.push('| metric | value |');
  lines.push('|---|---|');
  lines.push(`| **AUC** | **${abstention.auc.toFixed(3)}** |`);
  lines.push(`| answerable top-score p05 | ${abstention.answerableTopP05.toFixed(4)} |`);
  lines.push(`| answerable top-score p50 | ${abstention.answerableTopP50.toFixed(4)} |`);
  lines.push(`| abstention top-score p50 | ${abstention.abstentionTopP50.toFixed(4)} |`);
  lines.push(`| abstention top-score p95 | ${abstention.abstentionTopP95.toFixed(4)} |`);
  lines.push('');
  renderSignals(lines, signals, rerankResults?.abstention ?? null);
  lines.push(
    `- latency p50/p95 (answerable): ${overall.p50ms.toFixed(0)} / ${overall.p95ms.toFixed(0)} ms`,
  );
  return `${lines.join('\n')}\n`;
}

async function main() {
  const args = parseArgs(process.argv);
  const notesDir = join(CACHE, args.oracle ? 'notes-oracle' : 'notes');
  const questionsPath = join(CACHE, args.oracle ? 'questions-oracle.json' : 'questions.json');
  let questions = JSON.parse(await readFile(questionsPath, 'utf8'));
  if (args.limit > 0) questions = questions.slice(0, args.limit);

  const allNotes = (await readdir(notesDir)).filter((f) => f.endsWith('.md'));
  const evidence = new Set(questions.flatMap((q) => q.expected));
  let noteFiles = allNotes;
  if (args.scale > 0 && args.scale < allNotes.length) {
    const fillers = allNotes.filter((f) => !evidence.has(f)).sort();
    const keep = Math.max(0, args.scale - evidence.size);
    noteFiles = [...evidence, ...fillers.slice(0, keep)];
  }
  process.stdout.write(
    `${noteFiles.length} sessions (${evidence.size} evidence, ${noteFiles.length - evidence.size} distractors) of ${allNotes.length} total, ${questions.length} questions\n`,
  );

  const fingerprint = createHash('sha1')
    .update([...noteFiles].sort().join('\n'))
    .digest('hex');

  const tmpRoot = await mkdtemp(join(tmpdir(), 'metalmind-bench-longmemeval-'));
  const vault = join(tmpRoot, 'vault');
  await mkdir(vault, { recursive: true });
  registerTeardown(() => rm(tmpRoot, { recursive: true, force: true }));
  if (!args.keepIndex) {
    registerTeardown(() =>
      Promise.all([
        ...collectionFiles().map((f) => rm(f, { force: true })),
        rm(MANIFEST_PATH, { force: true }),
      ]),
    );
  }
  for (const f of noteFiles) {
    await copyFile(join(notesDir, f), join(vault, f));
  }

  const env = {
    ...process.env,
    VAULT_PATH: vault,
    VAULT_COLLECTION: COLLECTION,
    VAULT_HTTP_PORT: String(args.port),
  };

  let indexElapsedSec = 0;
  if (args.reuseIndex) {
    const manifest = await readFile(MANIFEST_PATH, 'utf8')
      .then(JSON.parse)
      .catch(() => null);
    if (!manifest) {
      throw new Error(
        `--reuse-index found no kept index at ${MANIFEST_PATH}. Run once with --keep-index first.`,
      );
    }
    if (manifest.fingerprint !== fingerprint) {
      throw new Error(
        `--reuse-index: kept index covers a different session set (${manifest.sessions} sessions, ` +
          `fingerprint ${manifest.fingerprint.slice(0, 12)}) than this run wants (${noteFiles.length} ` +
          `sessions, ${fingerprint.slice(0, 12)}). Rerun with the same --scale, or reindex.`,
      );
    }
    process.stdout.write(
      `reusing index from ${manifest.timestamp} (${manifest.sessions} sessions)\n`,
    );
  } else {
    process.stdout.write('indexing…\n');
    const indexStart = performance.now();
    await runOnce('metamind-vault-rag-indexer', env, tmpRoot, args.indexHours * 60 * 60_000);
    indexElapsedSec = (performance.now() - indexStart) / 1000;
    process.stdout.write(`indexed in ${indexElapsedSec.toFixed(1)}s\n`);
    if (args.keepIndex) {
      await writeFile(
        MANIFEST_PATH,
        `${JSON.stringify({ fingerprint, sessions: noteFiles.length, timestamp: new Date().toISOString() }, null, 2)}\n`,
      );
      process.stdout.write(`kept index; rerun with --reuse-index to skip indexing\n`);
    }
  }

  const watcher = spawn('metamind-vault-rag-watcher', [], {
    env,
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  registerTeardown(async () => {
    if (!watcher.killed) watcher.kill('SIGTERM');
  });
  const endpoint = `http://127.0.0.1:${args.port}`;
  if (!(await waitForHttp(endpoint, 60_000))) {
    throw new Error(`watcher HTTP did not come up on ${endpoint}`);
  }

  await assertBuildUnderTest(endpoint, { allowAny: args.anyBuild });

  if (args.rerank) {
    const res = await fetch(`${endpoint}/rerank/status`).catch(() => null);
    const available = res?.ok ? (await res.json()).available === true : false;
    if (!available) {
      throw new Error(
        'the [rerank] extra is not installed in the watcher venv. Without it the rerank pass ' +
          'silently returns embedder ordering and the column would mirror hybrid. Install with ' +
          "`uv tool install --force --reinstall 'metamind-vault-rag[rerank]'` and rerun.",
      );
    }
    process.stdout.write('rerank=engaged (cross-encoder loadable)\n');
  }

  const answerable = [];
  const abstentionQ = [];
  const answerableRr = [];
  const abstentionRr = [];
  const judge = args.judge ? await makeJudge() : null;
  const judgedRuns = Array.from({ length: judge ? args.repeats : 0 }, () => []);
  let done = 0;
  for (const q of questions) {
    const judgedFetch = judge
      ? await searchOnce(endpoint, q, false, judge.fetchK, args.asOf)
      : null;
    if (judge) {
      for (const run of judgedRuns) {
        const j = await judge.run(q.query, judgedFetch.hits, (file) =>
          readFile(join(vault, file), 'utf8'),
        );
        run.push({
          id: q.id,
          type: q.type,
          abstention: q.abstention,
          hasEvidence: !q.abstention,
          rank: q.abstention ? null : hitRank(j.hits, q.expected),
          ndcg: q.abstention ? 0 : ndcgAt(j.hits, q.expected, K),
          judged: j.judged,
          answered: j.answered,
          ...recordJudgeTrace(
            judgedFetch.hits.map((h) => basenameOfHit(h)),
            j,
            q.expected,
          ),
        });
      }
    }
    for (const rerank of args.rerank ? [false, true] : [false]) {
      const { hits, elapsedMs } =
        judge && !rerank
          ? { hits: judgedFetch.hits.slice(0, K), elapsedMs: judgedFetch.elapsedMs }
          : await searchOnce(endpoint, q, rerank, K, args.asOf);
      const record = {
        id: q.id,
        type: q.type,
        rank: q.abstention ? null : hitRank(hits, q.expected),
        ndcg: q.abstention ? 0 : ndcgAt(hits, q.expected, K),
        topScore: typeof hits[0]?.score === 'number' ? hits[0].score : null,
        semTop: typeof hits[0]?.sem_score === 'number' ? hits[0].sem_score : null,
        kwTop: typeof hits[0]?.kw_score === 'number' ? hits[0].kw_score : null,
        semMax: bestOf(hits, 'sem_score'),
        kwMax: bestOf(hits, 'kw_score'),
        latencyMs: elapsedMs,
      };
      const bucket = rerank
        ? q.abstention
          ? abstentionRr
          : answerableRr
        : q.abstention
          ? abstentionQ
          : answerable;
      bucket.push(record);
    }
    done += 1;
    if (done % 25 === 0) process.stdout.write(`${done}/${questions.length}\n`);
  }

  await runTeardowns();

  function byTypeSummary(records) {
    const groups = {};
    for (const r of records) {
      groups[r.type] ??= [];
      groups[r.type].push(r);
    }
    return Object.fromEntries(
      Object.entries(groups)
        .sort()
        .map(([t, rs]) => [t, summarizeAnswerable(rs)]),
    );
  }
  const summaryByType = byTypeSummary(answerable);
  const overall = summarizeAnswerable(answerable);
  const abstention = scoreAbstention(answerable, abstentionQ);
  const signals = compareSignals(answerable, abstentionQ);
  const rerankResults = args.rerank
    ? {
        summaryByType: byTypeSummary(answerableRr),
        overall: summarizeAnswerable(answerableRr),
        abstention: scoreAbstention(answerableRr, abstentionRr),
      }
    : null;

  const meta = {
    timestamp: new Date().toISOString(),
    fixture: args.oracle ? 'oracle (no distractors - smoke only)' : 'longmemeval_s_cleaned',
    scale: args.scale > 0 ? `${noteFiles.length} of ${allNotes.length} sessions` : 'full haystack',
    sessions: noteFiles.length,
    questions: questions.length,
    indexElapsedSec,
    reusedIndex: args.reuseIndex,
  };
  const outDir = judge ? join(RESULTS_DIR, 'judged') : RESULTS_DIR;
  await mkdir(outDir, { recursive: true });
  const stamp = meta.timestamp.replace(/[:.]/g, '-');
  let md = renderMd({ meta, byType: summaryByType, overall, abstention, signals, rerankResults });
  const judgedSummaries = judgedRuns.map((run) => ({
    byType: byTypeSummary(run.filter((r) => !r.abstention)),
    overall: summarizeAnswerable(run.filter((r) => !r.abstention)),
    unjudged: run.filter((r) => !r.judged).length,
    answered: answeredSplit(run),
  }));
  if (judge) {
    const jl = ['', '## Judged', '', `- judge model: ${judge.model}`, `- date: ${meta.timestamp}`];
    jl.push(`- metalmind commit: ${commitOf(HERE)}`);
    if (judge.off) jl.push('- unjudged: judge switched off');
    jl.push(`- repeats: ${judgedRuns.length}`, '');
    judgedSummaries.forEach((s, i) => {
      renderTable(jl, s.byType, s.overall, `Judged run ${i + 1} (${s.unjudged} unjudged)`);
      jl.push('', `Answered check, run ${i + 1}:`);
      for (const [group, c] of Object.entries(s.answered)) {
        jl.push(`- ${group}: yes ${c.yes}, no ${c.no}, unsure ${c.unsure}, none ${c.none}`);
      }
      jl.push('');
    });
    if (judgedSummaries.length > 1) {
      jl.push('Spread across judged runs (lowest to highest):');
      for (const m of ['hitAt1', 'hitAt3', 'hitAt5', 'mrr', 'ndcgAt5']) {
        const s = spread(judgedSummaries.map((x) => x.overall[m]));
        jl.push(`- ${m}: ${s ? `${s.min.toFixed(3)} to ${s.max.toFixed(3)}` : '-'}`);
      }
    } else {
      jl.push(
        'One judged run: a single run can move by a few questions per category (see bench/judge-consistency).',
      );
    }
    md += `${jl.join('\n')}\n`;
  }
  const payload = {
    meta,
    summaryByType,
    overall,
    abstention,
    signals,
    rerankResults,
    answerable,
    abstentionQ,
    answerableRr,
    abstentionRr,
  };
  if (judge) {
    payload.judge = {
      model: judge.model,
      date: meta.timestamp,
      commit: commitOf(HERE),
      repeats: judgedRuns.length,
      keepAt: 1.0,
      k: K,
      rule: 'current',
    };
    payload.judgedRuns = judgedRuns;
    payload.judgedSummaries = judgedSummaries;
  }
  await writeFile(
    join(outDir, `longmemeval-${stamp}.json`),
    `${JSON.stringify(payload, null, 2)}\n`,
  );
  await writeFile(join(outDir, `longmemeval-${stamp}.md`), md);
  process.stdout.write(`\n${md}`);
  process.stdout.write(`wrote ${join(outDir, `longmemeval-${stamp}.md`)}\n`);
}

const isMain =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch(async (err) => {
    process.stderr.write(`run failed: ${err.stack ?? err}\n`);
    await runTeardowns();
    process.exit(1);
  });
}

export { parseArgs };
