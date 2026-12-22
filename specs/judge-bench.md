# Spec: judge-bench

## Objective

Both benches can report the judged order beside the plain order on the same questions, so the judge's effect on third-party data is one command away.

Success: `--judge` runs on both benches and prints a second table (judged) beside the plain one, plus the answered-check split. A live run of each is recorded in the maintainer vault, not in the repository.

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

## Requirements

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

### Per-question judge trace
WHEN a judged pass finishes THE SYSTEM SHALL write, in the gitignored judged results JSON and never in a tracked file, each question's engine hits in fetch order, the judge score of each hit, which hits were kept, the answered verdict, and which hits are evidence, per repeat when `--repeats` is set.

### Full scored list on the judge result
WHEN `judgeHits` scores a non-empty hit list THE SYSTEM SHALL attach the full scored list on the result without changing the hits, kept count, or tail that recall prints or returns.

### Offline policy simulator
WHERE a judged results file contains the per-question judge trace THE SYSTEM SHALL print, with no network and no judge call, hit@1, hit@3, hit@5, MRR and misses per question type and overall for plain, current, drop-only, fill-always, rerank-only, and a KEEP_AT sweep of current.

### Simulator matches recorded tables
WHEN the simulator replays the ranking rule recorded in a judged results file, or drop-only when that name is absent, THE SYSTEM SHALL match the judged table recorded in that same file, and WHEN it replays plain THE SYSTEM SHALL match the plain table recorded in that same file.

### Fill when the answer is not found
WHEN judged recall keeps at least one hit and the answered verdict is not yes THE SYSTEM SHALL keep those hits in score order and fill the remaining places up to k with the engine hits in engine order, skipping hits already kept.

### Yes keeps the drop-only list
WHEN judged recall keeps at least one hit and the answered verdict is yes THE SYSTEM SHALL return only the kept hits, ordered by score, up to k.

### Nothing kept stays the engine fallback
IF judged recall keeps no hit, THEN THE SYSTEM SHALL return the engine top k, as today.

### Filled hits unmarked
WHEN a hit is filled from the engine rather than kept by the judge THE SYSTEM SHALL return and print it without a judge mark, the same shape as an engine-fallback hit.

### Filled tail names the engine hits
WHEN judged recall prints a list that kept some hits and filled others THE SYSTEM SHALL make the first tail line `judged: N of M kept; the other F shown are the engine's top hits, not judged related`, with N the kept count and F the filled hits shown.

### Ranking rule recorded
WHEN a judged pass finishes THE SYSTEM SHALL write the ranking rule name with the judged results JSON.

### Old judged files compared with drop-only
IF a judged results file has no ranking rule name, THEN THE SYSTEM SHALL treat its recorded judged table as drop-only and SHALL compare that table with the drop-only replay.
