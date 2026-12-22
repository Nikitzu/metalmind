---
title: judge
order: 17
group: Commands
---

# judge

The Jev judge is optional and off until you turn it on. With a TypeSafe key, it reorders recall hits by relevance and drops off-topic ones, and it refuses a note write that an existing note already covers, naming that note so you update it instead. When the answered check is not yes, recall fills the remaining places from the engine order; a filled hit prints without a judge mark. metalmind works the same without it.

## Turn it on

```bash
metalmind judge enable
```

`metalmind judge disable` turns it off again. `metalmind judge status` shows whether it is on, where the key comes from, and the model.

## The key

The judge needs your own TypeSafe API key. metalmind looks for it in this order and uses the first one it finds:

1. the `TYPESAFE_API_KEY` environment variable
2. on macOS, the Keychain item `typesafe-api-key`
3. the `pass` entry `typesafe-api-key`

metalmind never writes the key to its config.

## Did recall answer the question?

Under judged recall results, one more line says whether any hit actually answers the query: `answered: yes`, `answered: no` or `answered: unsure`. Jev answers it in the same request that reorders the hits, so it costs nothing extra. `no` usually means the vault has no note on the question yet, which makes it a good moment to write one. When that line is not `yes`, kept hits stay first with their judge marks, any remaining places are filled from the engine order without those marks, and the tail says `judged: N of M kept; the other F shown are the engine's top hits, not judged related`.

## Without a key or a network

Nothing breaks. Recall returns hits in the plain order with one line, `unjudged: no-key` (or `offline`, `timeout`), and note writes go through without the overlap check. Set `METALMIND_JUDGE=0` to skip the judge for one shell.

## See how it decides

```bash
metalmind judge report
```

Refusals, overrides, the share of hits kept, and latency, from the judge's own log at `~/.metalmind/judge-log.jsonl`. The log holds no note content unless you turn that on.
