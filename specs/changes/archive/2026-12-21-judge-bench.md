---
area: judge-bench
---

# Change: judge-bench

## Why

The judge has only been measured on the maintainer vault (`bench/judge-relevance`, 25 queries). The two benches built on data nobody here wrote, `bench/longmemeval` (500 third-party questions) and `bench/adversarial-v0` (93 hostile queries), call the engine directly and never reach the judge. The roadmap's Now item asks for these numbers. They also give the baseline a later `--as-of` change is measured against, on LongMemEval's knowledge-update and temporal-reasoning categories.

## Objective

Both benches can report the judged order beside the plain order on the same questions, so the judge's effect on third-party data is one command away.

Success: `--judge` runs on both benches and prints a second table (judged) beside the plain one, plus the answered-check split. A live run of each is recorded in the maintainer vault, not in the repository.

## Tech Stack

The existing Node bench scripts; the judge comes from `cli/src/judge` (`judgeHits`, `judge`), loaded only under `--judge`. No new dependency.

## Commands

- Plumbing check, no API: `pnpm --dir cli exec tsx ../bench/adversarial-v0/run.mjs --judge --limit 3` with `METALMIND_JUDGE=0` prints an "unjudged" note and still prints the plain table
- Live: `pnpm --dir cli exec tsx ../bench/longmemeval/run.mjs --scale 3000 --reuse-index --judge`, `pnpm --dir cli exec tsx ../bench/adversarial-v0/run.mjs --judge`

## Project Structure

- `bench/longmemeval/run.mjs`, `bench/adversarial-v0/run.mjs`: `--judge` flag, a judged pass and its table
- `bench/longmemeval/README.md`, `bench/adversarial-v0/README.md`: the flag, how to run it, its cost, and where the numbers go

## Code Style

Fetch `JUDGED_FETCH_K` hits once per question from the engine, as `judge-consistency` does, then:

```js
const { judgeHits } = await import('../../cli/src/judge/rerank.ts');
const judged = await judgeHits({ query, hits, k: 5, readNote, judge: ({ state, questions }) => judge({ state, questions, model }) });
```

`readNote` reads from the bench's own vault (the LongMemEval fixture vault, or the maintainer vault for adversarial), never from `config.vaultPath` for the fixture.

## Testing Strategy

The plumbing check above runs without the API and must print both tables. No unit tests for bench scripts, as with the other benches. The live runs cost money and run only on the user's go.

## Boundaries

- Always: print the plain table unchanged, so earlier results stay comparable; say how many questions went unjudged.
- Ask first: every live run (LongMemEval with `--judge` is about 500 TypeSafe requests, adversarial with `--repeats 2` about 186).
- Never: commit judged numbers to the repository (TypeSafe MCA 2.3(f)); print the TypeSafe key.

## Added

### Judged pass on request
WHERE `--judge` is given THE SYSTEM SHALL, for each question, judge the engine's top 10 hits with the CLI's rerank judge and score the judged top 5 with the same metrics as the plain pass.

### Run metadata recorded
WHEN a judged pass finishes THE SYSTEM SHALL write, with its results, the judge model id, the run date and the metalmind commit it ran from.

### Repeated judged passes
WHERE `--repeats N` is given with `--judge` THE SYSTEM SHALL run the judged pass N times on the same hits and report each run's metrics and the spread (lowest to highest) per metric.

### Plain pass unchanged
WHILE `--judge` is absent THE SYSTEM SHALL run and report exactly as before.

### Unjudged questions counted
IF the judge call fails for a question, THEN THE SYSTEM SHALL score that question with the plain order in the judged table and report how many questions went unjudged.

### Answered split
WHEN the judged pass finishes THE SYSTEM SHALL report how often the answered check said yes, no and unsure, split by questions that have evidence and questions that do not (LongMemEval abstention questions; adversarial negation-and-absence queries).

## Clarifications

- Chosen by the user on 21 Dec 2026 as the first of three research ideas ("as recommended"), before `--as-of` and the consolidation listing.
- BEAM and STATE-Bench are out of scope (user, 21 Dec).
- Variance: the consistency bench showed the judge changes weak-match decisions on repeats, so the adversarial live run uses `--repeats 2` (about 186 requests) and reports both runs; LongMemEval runs once, and its result states that a single run can move by a few questions per category (coordinator review, 21 Dec).
- Run metadata (model id, date, commit) makes judged numbers comparable with the later `--as-of` run (coordinator review, 21 Dec).
