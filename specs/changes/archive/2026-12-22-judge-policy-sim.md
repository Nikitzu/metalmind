---
area: judge-bench
---

# Change: judge-policy-sim

## Why

A judged LongMemEval run records only the final rank, so every candidate ranking policy needs another paid judge pass. Recording the engine hits, scores, kept set, answered verdict and evidence lets those policies be replayed offline.

## Added

### Per-question judge trace
WHEN a judged pass finishes THE SYSTEM SHALL write, in the gitignored judged results JSON and never in a tracked file, each question's engine hits in fetch order, the judge score of each hit, which hits were kept, the answered verdict, and which hits are evidence, per repeat when `--repeats` is set.

### Full scored list on the judge result
WHEN `judgeHits` scores a non-empty hit list THE SYSTEM SHALL attach the full scored list on the result without changing the hits, kept count, or tail that recall prints or returns.

### Offline policy simulator
WHERE a judged results file contains the per-question judge trace THE SYSTEM SHALL print, with no network and no judge call, hit@1, hit@3, hit@5, MRR and misses per question type and overall for plain, current, fill-when-not-yes, fill-always, rerank-only, and a KEEP_AT sweep of current.

### Simulator matches recorded tables
WHEN the simulator replays current and plain on a judged results file THE SYSTEM SHALL match the judged table and the plain table recorded in that same file.

## Clarifications

- Recall behaviour is unchanged in this change: no backfill in `judgeHits`. The simulator is how a later policy is chosen.
- Adversarial judged runs write the same trace shape, grouped by class in the simulator.
- Existing judged files from before this change lack the trace and are refused by the simulator.
