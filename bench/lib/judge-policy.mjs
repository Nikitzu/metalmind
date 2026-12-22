export const KEEP_AT = 1.0;
export const K = 5;
export const KEEP_AT_SWEEP = [0.5, 0.75, 1.25, 1.5, 2];

function engineOrder(record, k) {
  return (record.engine ?? []).slice(0, k);
}

function indexedScores(record) {
  const engine = record.engine ?? [];
  const scores = record.scores ?? [];
  return engine.map((id, i) => ({ id, i, score: typeof scores[i] === 'number' ? scores[i] : 0 }));
}

function keptHits(record, keepAt) {
  return indexedScores(record)
    .filter((s) => s.score >= keepAt)
    .sort((a, b) => b.score - a.score || a.i - b.i);
}

function fillFromEngine(keptIds, engine, k) {
  const out = [...keptIds];
  for (const id of engine) {
    if (out.length >= k) break;
    if (!out.includes(id)) out.push(id);
  }
  return out.slice(0, k);
}

export function applyPolicy(record, policy, opts = {}) {
  const k = opts.k ?? K;
  const keepAt = opts.keepAt ?? KEEP_AT;
  const engine = record.engine ?? [];
  if (policy === 'plain' || record.judged === false || !Array.isArray(record.scores)) {
    return engineOrder(record, k);
  }
  if (policy === 'rerank-only') {
    return indexedScores(record)
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .slice(0, k)
      .map((s) => s.id);
  }
  const kept = keptHits(record, keepAt).map((s) => s.id);
  if (policy === 'fill-always') return fillFromEngine(kept, engine, k);
  const dropOnly = kept.length === 0 ? engineOrder(record, k) : kept.slice(0, k);
  if (policy === 'drop-only') return dropOnly;
  if (policy === 'current') {
    if (record.answered === 'yes' || kept.length === 0) return dropOnly;
    return fillFromEngine(dropOnly, engine, k);
  }
  throw new Error(`unknown policy: ${policy}`);
}

export function rankOf(ids, expected) {
  const want = new Set(expected ?? []);
  for (let i = 0; i < ids.length; i += 1) {
    if (want.has(ids[i])) return i + 1;
  }
  return null;
}

function rateAt(rows, k) {
  if (rows.length === 0) return 0;
  return rows.filter((r) => r.rank !== null && r.rank <= k).length / rows.length;
}

export function summarize(rows) {
  const n = rows.length;
  if (n === 0) {
    return { n: 0, hitAt1: 0, hitAt3: 0, hitAt5: 0, mrr: 0, misses: 0 };
  }
  return {
    n,
    hitAt1: rateAt(rows, 1),
    hitAt3: rateAt(rows, 3),
    hitAt5: rateAt(rows, 5),
    mrr: rows.reduce((acc, r) => acc + (r.rank ? 1 / r.rank : 0), 0) / n,
    misses: rows.filter((r) => r.rank === null).length,
  };
}

function groupKey(record) {
  return record.type ?? record.class ?? 'all';
}

function byGroup(rows) {
  const groups = {};
  for (const row of rows) {
    const key = groupKey(row);
    groups[key] ??= [];
    groups[key].push(row);
  }
  return Object.fromEntries(
    Object.entries(groups)
      .sort()
      .map(([key, rs]) => [key, summarize(rs)]),
  );
}

function answerable(records) {
  return records.filter((r) => r.abstention !== true);
}

function scorePolicy(records, policy, opts) {
  const rows = answerable(records).map((record) => ({
    ...record,
    rank: rankOf(applyPolicy(record, policy, opts), record.expected),
  }));
  return { byType: byGroup(rows), overall: summarize(rows) };
}

export function simulateRun(records, opts = {}) {
  const policies = {
    plain: scorePolicy(records, 'plain', opts),
    current: scorePolicy(records, 'current', opts),
    'drop-only': scorePolicy(records, 'drop-only', opts),
    'fill-always': scorePolicy(records, 'fill-always', opts),
    'rerank-only': scorePolicy(records, 'rerank-only', opts),
  };
  const sweep = {};
  for (const keepAt of KEEP_AT_SWEEP) {
    sweep[String(keepAt)] = scorePolicy(records, 'current', { ...opts, keepAt });
  }
  return { policies, sweep };
}

export function simulatePayload(payload, opts = {}) {
  const runs = payload.judgedRuns;
  if (!Array.isArray(runs) || runs.length === 0) {
    throw new Error('judged results file has no judgedRuns');
  }
  const first = runs[0]?.[0];
  if (!first || !Array.isArray(first.engine) || !Array.isArray(first.expected)) {
    throw new Error(
      'judged results file has no per-question engine hits and evidence; rerun --judge after this change',
    );
  }
  const simulated = runs.map((records) => simulateRun(records, opts));
  return {
    ...simulated[0],
    runs: simulated,
    recordedRule: payload.judge?.rule === 'current' ? 'current' : 'drop-only',
  };
}

function pct(x) {
  return `${(x * 100).toFixed(0)}%`;
}

export function renderTable(title, byType, overall) {
  const lines = [`## ${title}`, ''];
  lines.push('| question type | n | hit@1 | hit@3 | hit@5 | MRR | misses |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const [type, s] of Object.entries(byType)) {
    lines.push(
      `| ${type} | ${s.n} | ${pct(s.hitAt1)} | ${pct(s.hitAt3)} | ${pct(s.hitAt5)} | ${s.mrr.toFixed(2)} | ${s.misses} |`,
    );
  }
  lines.push(
    `| **all answerable** | ${overall.n} | ${pct(overall.hitAt1)} | ${pct(overall.hitAt3)} | ${pct(overall.hitAt5)} | ${overall.mrr.toFixed(2)} | ${overall.misses} |`,
  );
  lines.push('');
  return lines;
}

export function renderSimulation(sim) {
  const lines = ['# Judge policy simulation', ''];
  sim.runs.forEach((run, i) => {
    if (sim.runs.length > 1) {
      lines.push(`# Run ${i + 1}`, '');
    }
    for (const [name, table] of Object.entries(run.policies)) {
      lines.push(...renderTable(name, table.byType, table.overall));
    }
    for (const [keepAt, table] of Object.entries(run.sweep)) {
      lines.push(...renderTable(`current KEEP_AT ${keepAt}`, table.byType, table.overall));
    }
  });
  return `${lines.join('\n')}\n`;
}
