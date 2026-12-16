# judge-signals: tasks

Change: `specs/changes/judge-signals.md`. The answer noul rides in the existing rerank request; the audit reads it from the judge log; a tsx bench repeats rerank and scribe-gate requests with a uid in the state.

## Contracts

- Question id `answered`, type noul, in the rerank request (batched: same request; each mode: one extra request with all hits).
- `JudgedHits.answered?: number`; `answeredWord(n)`: `yes` above 0.7, `no` below 0.3, else `unsure`.
- Judge log: the noul lands as answer id `answered` through the existing `entryFromResult`.

## Phase 1

- [x] **1. Answer noul and answered line**
  - Covers: Answer noul asked with the rerank, Answered line, No answered line when unjudged, Answer noul logged
  - Acceptance: request carries `answered`; the three words at the thresholds; no line when unjudged; tap log entry has `{id: 'answered', noul}`.
  - Verify: `cd cli && pnpm exec vitest run src/judge && pnpm typecheck && pnpm lint`
  - Files: `cli/src/judge/rerank.ts`, `cli/src/judge/rerank.test.ts`, `cli/src/judge/tap-hook.ts`

- [x] **2. Unanswered per week**
  - Covers: Unanswered per week
  - Acceptance: week rows gain `unanswered N` when the judge log has tap entries with an `answered` noul in the window; nothing changes without them.
  - Verify: `cd cli && pnpm exec vitest run src/commands/recall-audit && pnpm typecheck && pnpm lint`
  - Files: `cli/src/commands/recall-audit.ts`, `cli/src/commands/recall-audit.test.ts`

Checkpoint: `pnpm test`, `pnpm typecheck`, `pnpm lint` at the root.

## Phase 2

- [x] **3. Consistency bench**
  - Covers: Consistency bench, Bench numbers stay local
  - Acceptance: `pnpm --dir cli exec tsx ../bench/judge-consistency/run.mts --runs 5` repeats each rerank query and each scribe-gate draft with a fresh uid, prints the share of inputs that flipped per judge, writes JSON only under the gitignored `bench/judge-consistency/results/`. Its flip arithmetic has an assert self-check.
  - Verify: `pnpm --dir cli exec tsx ../bench/judge-consistency/run.mts --self-check`; the live run only on the user's go.
  - Files: `bench/judge-consistency/run.mts`, `bench/judge-consistency/README.md`, `.gitignore`
