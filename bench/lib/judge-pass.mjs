import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function spread(values) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (nums.length === 0) return null;
  return { min: Math.min(...nums), max: Math.max(...nums) };
}

export function recordJudgeTrace(engineIds, judged, expected) {
  const expectedIds = Array.isArray(expected) ? expected : [expected];
  const scored = Array.isArray(judged.scored) ? judged.scored : null;
  return {
    engine: engineIds,
    scores: scored ? scored.map((s) => s.score) : null,
    kept: scored ? scored.flatMap((s, i) => (s.kept ? [engineIds[i]] : [])) : [],
    expected: expectedIds,
    evidence: engineIds.filter((id) => expectedIds.includes(id)),
  };
}

export function answeredSplit(records) {
  const out = {};
  for (const r of records) {
    const group = r.hasEvidence ? 'evidence' : 'no-evidence';
    out[group] ??= { yes: 0, no: 0, unsure: 0, none: 0 };
    out[group][r.answered ?? 'none'] += 1;
  }
  return out;
}

export function commitOf(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
  } catch {
    return 'unknown';
  }
}

async function configuredJudgeModel() {
  try {
    const raw = JSON.parse(await readFile(join(homedir(), '.metalmind', 'config.json'), 'utf8'));
    if (typeof raw?.judge?.model === 'string' && raw.judge.model) return raw.judge.model;
  } catch {
    // Missing or unreadable config: fall through to the shipped default id.
  }
  return 'jev-1.13.0';
}

export async function makeJudge() {
  let rerank;
  let client;
  try {
    rerank = await import('../../cli/src/judge/rerank.ts');
    client = await import('../../cli/src/judge/client.ts');
  } catch (err) {
    throw new Error(
      `--judge loads the CLI's TypeScript judge; run with: pnpm --dir cli exec tsx ../bench/<bench>/run.mjs --judge (${err.message})`,
    );
  }
  const model = await configuredJudgeModel();
  const off = process.env.METALMIND_JUDGE === '0';
  return {
    fetchK: rerank.JUDGED_FETCH_K,
    model,
    off,
    async run(query, hits, readNote) {
      const plain = { hits: hits.slice(0, 5), judged: false, answered: null, scored: null };
      if (off) return plain;
      try {
        const r = await rerank.judgeHits({
          query,
          hits,
          k: 5,
          readNote,
          judge: ({ state, questions }) => client.judge({ state, questions, model }),
        });
        return {
          hits: r.judged ? r.hits : hits.slice(0, 5),
          judged: r.judged,
          answered: r.answered === undefined ? null : rerank.answeredWord(r.answered),
          scored: r.judged ? (r.scored ?? null) : null,
        };
      } catch {
        return plain;
      }
    },
  };
}

if (process.argv.includes('--self-check')) {
  assert.deepEqual(spread([0.4, 0.5, undefined]), { min: 0.4, max: 0.5 });
  assert.equal(spread([]), null);
  assert.deepEqual(
    answeredSplit([
      { hasEvidence: true, answered: 'yes' },
      { hasEvidence: false, answered: 'no' },
      { hasEvidence: true, answered: null },
    ]),
    {
      evidence: { yes: 1, no: 0, unsure: 0, none: 1 },
      'no-evidence': { yes: 0, no: 1, unsure: 0, none: 0 },
    },
  );
  console.log('self-check ok');
}
