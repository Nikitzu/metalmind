---
area: recall-health
---

# Change: recall-health

## Why

`doctor --recall-audit` shows one window of recall queries, so the user cannot tell whether recall is getting better or worse over weeks, or which notes recall actually serves. It also judges "weak" wrongly: it compares the log's `top_score` with 0.3, but in hybrid mode (the default) that score is the fused RRF score, which sits around 0.016 to 0.1. Every hybrid query that returns anything is counted weak. The engine already computes a calibrated confidence band per query (`result_confidence`, high, medium or low); the log just does not record it.

## Objective

The user runs one local command and sees, over the last weeks: how many queries came back with nothing or only weak hits, week by week; which queries keep missing; and which notes recall finds most. Everything is read from the local recall log. Nothing is sent anywhere.

Success: on a log spanning several weeks, the audit prints one row per week with zero-hit and weak counts, a top-found-notes list, and the repeated misses; a hybrid query with a high-confidence answer is not counted weak.

## Tech Stack

TypeScript CLI in `cli/` (commander, vitest, biome). Engine change in the separate `metamind-vault-rag` repository (Python, published to PyPI), released before the CLI bumps its engine pin. No new dependencies in either.

## Commands

- Build: `cd cli && pnpm build`
- Test: `cd cli && pnpm exec vitest run src/commands/doctor`
- Full: `pnpm test`, `pnpm typecheck`, `pnpm lint`
- Engine: `cd metamind-vault-rag && uv run pytest tests/test_recall_log.py`

## Project Structure

- `metamind-vault-rag/metamind_vault_rag/recall_log.py`: `record` takes and writes `confidence`
- `metamind-vault-rag/metamind_vault_rag/http_server.py`: passes the band it already computes to `record`
- `cli/src/commands/doctor.ts`: classification, weekly rows, top found notes (the audit grows past one screen of code, so it moves to `cli/src/commands/recall-audit.ts`)
- `cli/src/install/vault-rag.ts`: engine pin bump
- `docs/commands/doctor.md`, `docs/cookbook.md`: the audit's new output; the cookbook's stale "set METALMIND_RECALL_LOG_PATH in your shell rc" becomes `doctor --recall-log on`

## Code Style

Pure functions over parsed log lines, printing kept separate, as `parseRecallLog` and `classifyEntry` already are:

```ts
type Verdict = 'zero-hit' | 'weak' | 'ok' | 'unjudged';
export function classifyEntry(e: RecallLogEntry): Verdict {
  if (e.hit_count === 0) return 'zero-hit';
  if (e.confidence === undefined || e.confidence === null) return 'unjudged';
  return e.confidence === 'low' ? 'weak' : 'ok';
}
export function weeklyRows(entries: RecallLogEntry[], now: Date, weeks: number): WeekRow[];
```

## Testing Strategy

Vitest on the pure functions with hand-written NDJSON fixtures: old lines without `confidence`, new lines with each band, zero-hit lines, malformed lines, entries spread over weeks including empty weeks. One test runs the audit against a temp log through `METALMIND_RECALL_LOG_PATH` and checks the printed rows. Engine: pytest that `record` writes `confidence` and still swallows write errors. Never touches the real `~/.metalmind`.

## Boundaries

- Always: read only the local log file; keep the audit working on log lines written by older engines.
- Ask first: bumping the engine pin and releasing `metamind-vault-rag`; changing what the log records beyond `confidence`; adding log rotation.
- Never: send queries, counts or note names anywhere; turn the log on without the user running `--recall-log on`; print the log path's contents unasked beyond the audit's own summary.

## Added

### Log records confidence
WHEN the engine answers a search while the recall log is on THE SYSTEM SHALL write that query's confidence band (`high`, `medium`, `low`, or null on an uncalibrated vault) as `confidence` in the log line.

### Weak means low confidence
IF a log line with at least one hit carries a confidence band, THEN THE SYSTEM SHALL count it weak exactly when the band is `low`.

### Unjudged lines
IF a log line with at least one hit carries no confidence band, THEN THE SYSTEM SHALL count it as unjudged rather than weak or ok.

### Zero-hit lines
IF a log line has no hits, THEN THE SYSTEM SHALL count it as zero-hit whatever its confidence.

### Weekly trend
WHEN the user runs `doctor --recall-audit` THE SYSTEM SHALL print one row per week of the window, oldest first, with that week's query count and its zero-hit, weak and unjudged counts, including weeks with no queries.

### Repeated misses
WHEN the user runs `doctor --recall-audit` THE SYSTEM SHALL list zero-hit and weak queries grouped by their trimmed, lowercased text, most frequent first, at most 25.

### Top found notes
WHEN the user runs `doctor --recall-audit` THE SYSTEM SHALL list the 10 notes that appear most often in logged results across the window, each with its count.

### Audit stays local
THE SYSTEM SHALL build the audit from the local recall log alone, with no network request.

### Malformed lines skipped
IF a log line cannot be parsed or has no valid timestamp, THEN THE SYSTEM SHALL skip it and report how many lines were skipped.

## Clarifications

- Data source is the existing NDJSON log; no second store. (Coordinator: cheap and local.)
- "Weak" follows the engine's calibrated band, not a score floor, because hybrid scores are RRF ranks and carry no magnitude (`calibration.py`: fused scores separate answerable from unanswerable at AUC 0.549).
- The recall log was off on this machine; the user turned it on on 12 Dec 2026 so history builds before this ships. Lines from the current engine carry no band and count as unjudged.
- Window: keep `--recall-audit-days`, default changes from 7 to 56 (user, 12 Dec).
- Notes never found in the window: left out (user, 12 Dec).
- `--json` output: left out until something consumes it (user, 12 Dec).
