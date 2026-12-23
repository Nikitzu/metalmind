---
title: recall
order: 10
group: Commands
---

# recall

Searches the vault and prints the best matching notes.

```bash
metalmind recall "how we version the API"
```

## Useful options

- `--deep` adds notes related to the top hit.
- `--expand` returns hits with their linked context in one call.
- `--as-of <YYYY-MM-DD>` ranks as of that calendar day. Needs the HTTP recall path and engine 1.2.0 or later. Cannot be combined with `--expand`.
- `--files` lists paths and titles only, the cheapest first look.
- `--budget <tokens>` caps the output; snippets shrink before hits drop.
- `-k <n>` limits the results to the top `n`.
- `--list-recent <n>` lists the most recently changed notes, no query needed.
- `--json` prints structured output.
- A hit whose note check last failed is marked with the date it failed. Recall does not run the check. See [note checks](../note-checks.md).

## How it is fast

The watcher serves recall over loopback HTTP on `127.0.0.1:17317`, usually in a few milliseconds, with a stdio fallback. Requests from a web page are always refused.
