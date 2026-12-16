---
area: judge-signals
---

# Change: judge-signals

## Why

Three items from TypeSafe's cookbooks, picked by the user on 16 Dec 2026:

- **Answer noul for recall** (Companion Noul, Line-by-line search). Recall has no direct signal for "these results do not answer the question". The weak-hit check already broke once because it relied on a score scale. Jev can answer "do these results contain an answer to the query?" in the same request that reranks them.
- **One request for every hit** (Parallel questions, Fan-out). Already shipped: rerank has sent all hits in one request by default since `e8c0a65`, and `bench/judge-relevance` compares that with one request per hit. What remains is a fresh measurement on the current Jev model.
- **Self-consistency** (consistency cookbooks). metalmind's Jev judges (rerank, overlap, scribe-gate, decide check, capture) have no reliability number. Asking the same question again and counting flips needs no answer key.

## Objective

Recall says plainly when its results don't answer the query, the recall audit counts those answers per week, and the user has two numbers that need no labelled data: how often each judge flips on a repeat, and what the request shape costs.

Success:
- `tap` prints `answered: yes`, `no` or `unsure` under judged results.
- `doctor --recall-audit` shows an "unanswered" count per week from the judge log.
- `bench/judge-consistency` prints a flip rate per judge.
- `bench/judge-relevance` is re-run with batched and one-per-hit requests, and its latency, tokens and agreement are recorded in the vault.

## Tech Stack

TypeScript CLI in `cli/` (vitest, biome). Jev through the existing `judge()` client; no new dependency. Bench scripts are plain Node like `bench/judge-relevance/run.mjs`.

## Commands

- Test: `cd cli && pnpm exec vitest run src/judge src/commands/recall-audit`
- Full: `pnpm test`, `pnpm typecheck`, `pnpm lint`
- Bench: `node bench/judge-consistency/run.mjs --runs 5`, `node bench/judge-relevance/run.mjs --cli cli/dist/cli.js`

## Project Structure

- `cli/src/judge/rerank.ts`: the answer noul, asked in the same request as the scores
- `cli/src/judge/tap-hook.ts`, `cli/src/judge/log.ts`: print the `answered:` line and log the noul
- `cli/src/commands/recall-audit.ts`: read the judge log for the weekly "unanswered" count
- `bench/judge-consistency/`: new, repeats each judge's request and reports flips
- `bench/judge-relevance/`: re-run only, no code change

## Code Style

The noul joins the existing batched question set; nothing gets its own request:

```ts
questions.answered = {
  type: 'noul',
  instructions: 'Does any excerpt in state.hits contain an answer to state.query?',
  criteria: { true: 'at least one excerpt states the fact, decision or number asked for', false: 'the excerpts are about the subject but none answers it, or are off-topic' },
};
```

## Testing Strategy

- Vitest with a stubbed `judge`: the noul is in the request; above 0.7, below 0.3 and between give the three printed words; one-per-hit mode asks the noul once; an unjudged call prints no `answered:` line; the judge log carries the noul.
- Recall-audit tests on fixture judge-log lines.
- Bench scripts are run by hand against the live API. Their numbers go to the vault, never into the repository (TypeSafe MCA 2.3(f)).

## Boundaries

- Always: one request per recall, as today; with the judge off, or on a failed call, output stays as before.
- Ask first: running a bench against the live API (it costs money); changing rerank's default request shape.
- Never: print, log or commit the TypeSafe key; commit bench numbers to the repository; log query text without `judge.logContent`.

## Added

### Answer noul asked with the rerank
WHEN tap judges recall results THE SYSTEM SHALL ask, in the same request as the relevance scores, whether any result contains an answer to the query.

### Answered line
WHEN the answer noul comes back THE SYSTEM SHALL print `answered: yes` above 0.7, `answered: no` below 0.3, and `answered: unsure` otherwise, under the judged results.

### No answered line when unjudged
IF the judge call fails or the judge is off, THEN THE SYSTEM SHALL print no `answered:` line.

### Answer noul logged
WHEN tap writes a judge-log entry THE SYSTEM SHALL include the answer noul's value.

### Unanswered per week
WHILE the judge log holds tap entries in the audit window THE SYSTEM SHALL add to each week's row the number of judged recalls whose answer noul was below 0.3.

### Consistency bench
WHEN the user runs `bench/judge-consistency/run.mjs --runs N` THE SYSTEM SHALL send each fixed input to each judge N times, each with a fresh unique value in the state so no cache answers a repeat, and print per judge the share of inputs whose decision changed at least once.

### Bench numbers stay local
THE SYSTEM SHALL write consistency bench results only to standard output and an untracked results folder, never to tracked files.

## Clarifications

- Item 4 needs no code: batching has been the default since `e8c0a65`. It reduces to re-running `bench/judge-relevance` (on the user's go, because it costs money) and saving the numbers in the vault.
- Thresholds 0.7 and 0.3 follow TypeSafe's Companion Noul pattern.
- Item 4: only re-run `bench/judge-relevance`; the adversarial bench stays off the judge (user, 16 Dec, recommended answer).
- Consistency bench starts with rerank (the 25 `judge-relevance` queries) and the scribe gate (drafts built from vault notes); overlap, decide check and capture come later (user, 16 Dec).
- 5 repeats per input (user, 16 Dec).
