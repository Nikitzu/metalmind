import { createHash } from 'node:crypto';
import { command } from '../flavor.js';
import type { Answer, Question } from '../judge/client.js';
import { noteContext } from '../judge/context.js';
import {
  coverageQuestions,
  REFUSE_AT,
  REFUSE_CONFIDENCE,
  SUPERSEDES_AT,
} from '../judge/overlap.js';
import type { Pair } from './pairs.js';
import { backlinkCounts, type Gap, type LiveNote, pickSurvivor } from './scan.js';
import type { StaleFinding } from './stale.js';

export const JUDGE_PAIR_CAP = 40;
export const LIST_CAP = 25;
const EXTENDS_AT = 0.5;

export type ProposalKind = 'merge' | 'supersede' | 'gap' | 'stale' | 'cycle';

export interface Proposal {
  id: string;
  kind: ProposalKind;
  keep?: string;
  drop?: string;
  note?: string;
  evidence: string[];
  commands: string[];
  apply: boolean;
}

export type JudgeFn = (opts: {
  state: unknown;
  questions: Record<string, Question>;
}) => Promise<{ answers: Record<string, Answer> | null; unjudged?: string }>;

export function proposalId(kind: string, paths: string[]): string {
  const key = `${kind}|${[...paths].sort().join('|')}`;
  return createHash('sha256').update(key).digest('hex').slice(0, 8);
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function unjudgedKind(keep: LiveNote, drop: LiveNote): 'merge' | 'supersede' {
  return (keep.updated ?? '') !== (drop.updated ?? '') ? 'supersede' : 'merge';
}

function mergeCommands(keep: string, drop: string): string[] {
  return [command(`scribe update ${keep}`), command(`scribe supersede ${drop} ${keep}`)];
}

function supersedeCommands(drop: string, keep: string): string[] {
  return [command(`scribe supersede ${drop} ${keep}`)];
}

export async function propose(opts: {
  notes: LiveNote[];
  searchPairs: Pair[];
  titlePairs: Array<{ a: LiveNote; b: LiveNote; title: string }>;
  gaps: Gap[];
  stale: StaleFinding[];
  judged: boolean;
  judge?: JudgeFn;
}): Promise<{ proposals: Proposal[]; unjudged?: string }> {
  const byPath = new Map(opts.notes.map((n) => [n.relPath, n]));
  const links = backlinkCounts(opts.notes);
  const candidates = new Map<
    string,
    { a: LiveNote; b: LiveNote; score: number; evidence: string[] }
  >();

  for (const p of opts.titlePairs) {
    const key = pairKey(p.a.relPath, p.b.relPath);
    candidates.set(key, {
      a: p.a,
      b: p.b,
      score: 1,
      evidence: [`shared title: ${p.title}`],
    });
  }
  for (const p of opts.searchPairs) {
    const a = byPath.get(p.a);
    const b = byPath.get(p.b);
    if (!a || !b) continue;
    const key = pairKey(p.a, p.b);
    const prev = candidates.get(key);
    const evidence = [...(prev?.evidence ?? []), `cosine ${p.score.toFixed(2)}`];
    candidates.set(key, { a, b, score: Math.max(prev?.score ?? 0, p.score), evidence });
  }

  for (const c of candidates.values()) {
    if (c.a.links.includes(c.b.stem) || c.b.links.includes(c.a.stem)) {
      c.evidence.push('wikilink between the notes');
    }
  }

  const ranked = [...candidates.values()].sort((x, y) => y.score - x.score);
  const proposals: Proposal[] = [];
  let unjudged: string | undefined;
  let judgedCount = 0;

  for (const c of ranked) {
    const keep = pickSurvivor(c.a, c.b, links);
    const drop = keep.relPath === c.a.relPath ? c.b : c.a;
    let kind: 'merge' | 'supersede' | null = unjudgedKind(keep, drop);

    if (opts.judged && opts.judge) {
      if (judgedCount >= JUDGE_PAIR_CAP) {
        kind = unjudgedKind(keep, drop);
      } else {
        judgedCount += 1;
        const older = (drop.updated ?? '') <= (keep.updated ?? '') ? drop : keep;
        const newer = older.relPath === drop.relPath ? keep : drop;
        const candidatesCtx = [{ ...noteContext(newer.raw, newer.relPath), file: newer.relPath }];
        const draft = noteContext(older.raw, older.relPath);
        const res = await opts.judge({
          state: { draft, candidates: candidatesCtx },
          questions: coverageQuestions(candidatesCtx),
        });
        if (!res.answers) {
          unjudged = res.unjudged ?? 'offline';
          kind = unjudgedKind(keep, drop);
        } else {
          const cov = res.answers.c0;
          const nou = res.answers.s0;
          const score = cov && cov.type === 'score' ? cov.score : 0;
          const confidence = cov && cov.type === 'score' ? cov.confidence : 0;
          const noul = nou && nou.type === 'noul' ? nou.noul : 0;
          if (score < EXTENDS_AT) continue;
          if (score >= REFUSE_AT && confidence >= REFUSE_CONFIDENCE) kind = 'merge';
          else if (noul >= SUPERSEDES_AT) kind = 'supersede';
          else continue;
        }
      }
    }

    if (!kind) continue;
    const paths = [keep.relPath, drop.relPath];
    proposals.push({
      id: proposalId(kind, paths),
      kind,
      keep: keep.relPath,
      drop: drop.relPath,
      evidence: c.evidence,
      commands:
        kind === 'merge'
          ? mergeCommands(keep.relPath, drop.relPath)
          : supersedeCommands(drop.relPath, keep.relPath),
      apply: true,
    });
  }

  for (const g of opts.gaps) {
    if (g.kind === 'one-way' && g.other) {
      proposals.push({
        id: proposalId('gap', [g.note, g.other]),
        kind: 'gap',
        keep: g.note,
        drop: g.other,
        evidence: g.evidence,
        commands: supersedeCommands(g.other, g.note),
        apply: true,
      });
    } else if (g.kind === 'cycle') {
      proposals.push({
        id: proposalId('cycle', [g.note]),
        kind: 'cycle',
        note: g.note,
        evidence: g.evidence,
        commands: [],
        apply: false,
      });
    } else {
      proposals.push({
        id: proposalId('gap', [g.note, g.kind]),
        kind: 'gap',
        note: g.note,
        evidence: g.evidence,
        commands: [],
        apply: false,
      });
    }
  }

  for (const s of opts.stale) {
    proposals.push({
      id: proposalId('stale', [s.note]),
      kind: 'stale',
      note: s.note,
      evidence: s.evidence,
      commands: [],
      apply: false,
    });
  }

  const kindRank: Record<ProposalKind, number> = {
    merge: 0,
    supersede: 1,
    gap: 2,
    cycle: 3,
    stale: 4,
  };
  proposals.sort((a, b) => {
    const rank = kindRank[a.kind] - kindRank[b.kind];
    if (rank !== 0) return rank;
    return b.evidence.length - a.evidence.length;
  });
  return { proposals, unjudged };
}
