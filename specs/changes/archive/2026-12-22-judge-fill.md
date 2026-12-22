---
area: judge-bench
---

# Change: judge-fill

## Why

A recorded judged LongMemEval pass dropped 177 of 530 evidence hits under KEEP_AT. When the answered check is not yes, those dropped hits often still hold the evidence. The user chose to fill the remaining places up to k from the engine order in that case.

## Added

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

## Modified

### Offline policy simulator
WHERE a judged results file contains the per-question judge trace THE SYSTEM SHALL print, with no network and no judge call, hit@1, hit@3, hit@5, MRR and misses per question type and overall for plain, current, drop-only, fill-always, rerank-only, and a KEEP_AT sweep of current.

### Simulator matches recorded tables
WHEN the simulator replays the ranking rule recorded in a judged results file, or drop-only when that name is absent, THE SYSTEM SHALL match the judged table recorded in that same file, and WHEN it replays plain THE SYSTEM SHALL match the plain table recorded in that same file.

## Clarifications

- A missing answered verdict counts as not yes, the same as no and unsure.
- current is the shipped fill-when-not-yes rule. drop-only is the previous shipped rule: drop under KEEP_AT, order by score, fall back to the engine top k when nothing is kept.
- Filled hits keep the engine score and carry no `judge` field. Kept hits keep `judge: { score, level }`. Compact output marks a kept answering hit with a check and leaves a filled hit unmarked.
- The kept count in `judged: N of M kept` stays the number of hits at or above KEEP_AT. Filling does not raise N. When the printed list was filled, that first tail line continues `; the other F shown are the engine's top hits, not judged related`, with F the number of filled hits shown. The yes and nothing-kept tails stay as they were.
- Living specs are updated when this change is archived. This file is not archived in this work.
