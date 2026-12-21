# Spec: as-of-recall

## Objective

A caller asks what the vault held on a calendar day. Hits from notes that did not yet exist that day are absent. A note superseded after that day ranks as current. A note superseded on or before that day ranks as superseded and still names its successor. Recall without `--as-of` is unchanged.

Success:

- `metalmind tap copper "<q>" --as-of 2026-04-22` (and the classic `metalmind recall` alias) returns the as-of ranking over HTTP.
- A request with no `as_of` field ranks exactly as today, on old and new engines.
- LongMemEval `--scale 3000 --as-of` raises hit@1 on `knowledge-update` and on `temporal-reasoning` against the plain hybrid baseline, without a live judged run in the spec task.

## Commands

- CLI tests: `cd cli && pnpm test`
- Engine tests: `uv run pytest` in the engine tree that implements `as_of`
- Lint: `pnpm biome check`
- Fixture: `node --max-old-space-size=8192 bench/longmemeval/build-fixture.mjs`
- Plain baseline: `node bench/longmemeval/run.mjs --scale 3000`
- As-of measurement: `node bench/longmemeval/run.mjs --scale 3000 --as-of`
- Spec check: `node /Users/mikitazhuikou/.claude/plugins/cache/mzyx/mzyx-skills/0.17.0/skills/spec-driven-development/scripts/validate.mjs specs/changes/as-of-recall.md`

## Project Structure

- `cli/src/cli.ts`, `cli/src/commands/tap.ts`, `cli/src/backends/recall.ts`: `--as-of <YYYY-MM-DD>` on `tap copper` and `recall`; send `as_of` on `POST /search`
- Engine `search.py`, `http_server.py`: optional `as_of`; filter and re-rank; leave the no-`as_of` path alone
- Engine tests for existence, supersede-at-T, missing dates, future T, chain of three, omitted field
- `bench/longmemeval/build-fixture.mjs`: stamp `created:` / `updated:` from the session date; keep `question_date` on each question
- `bench/longmemeval/run.mjs`: `--as-of` sends each question's date as `as_of`
- `docs/commands/recall.md`: the flag

## Code Style

One optional HTTP field, same shape as `neighbors`. Omitted means today:

```json
{ "query": "how we version the API", "k": 5, "mode": "hybrid", "as_of": "2026-04-22" }
```

CLI flag matches other recall options: `--as-of <date>`.

## Testing Strategy

- Engine pytest: created after T dropped; created on T kept; supersede after T ranks as current and carries no as-of penalty; supersede on or before T gets `SUPERSEDE_PENALTY` and `superseded_by`; missing `created` keeps the note; missing supersede time uses the fallbacks in Clarifications; T in the future matches a T of today for a vault whose dates are all ≤ today; chain A→B→C at three dates; request with no `as_of` matches the current supersede ranking; invalid `as_of` is HTTP 400.
- CLI vitest: `--as-of` forwarded on `/search`; bad date exits non-zero and sends nothing; `--as-of` with stdio fallback or `--expand` exits non-zero; engine older than the as-of release refuses `--as-of`.
- Bench: fixture notes carry `created:`; questions carry `question_date`; `--as-of` is the only new runner flag required for the measurement. No live judged run in the spec task.

## Boundaries

- Always: omit `as_of` unless the caller passed `--as-of`; keep superseded notes visible (downweight, never hide) as `specs/temporal-supersedes.md` requires; compare dates as `YYYY-MM-DD` only; derive validity from existing frontmatter.
- Ask first: adding `valid_from` / `valid_to`; putting `as_of` on `/expand`, `/related`, stdio MCP, or the `metalmind mcp` recall tool; a live LongMemEval `--judge` run (costs money).
- Never: reconstruct a note body from git history; hide a superseded note; register recall as an MCP tool on shell hosts; treat `updated:` as the existence date.

## Requirements

### As-of flag
WHEN the user runs `metalmind tap copper "<q>" --as-of <date>` or `metalmind recall "<q>" --as-of <date>` with `<date>` matching `YYYY-MM-DD` THE SYSTEM SHALL send that date as `as_of` on `POST /search` and print the hits the engine returns.

### Classic and Scadrial aliases
THE SYSTEM SHALL accept `--as-of` on both `tap copper` and `recall`.

### Invalid as-of date
IF `--as-of` is missing a value or the value is not a real calendar day in `YYYY-MM-DD`, THEN THE SYSTEM SHALL exit non-zero, name the expected form, and send no search request.

### HTTP as_of field
WHERE `POST /search` includes `as_of` as `YYYY-MM-DD` THE SYSTEM SHALL rank as of that calendar day, inclusive.

### Omitted as_of
IF `POST /search` has no `as_of` field, THEN THE SYSTEM SHALL rank exactly as it does without this change, including the current supersede penalty and `superseded_by` payload.

### Invalid as_of on the engine
IF `as_of` is present and is not a real calendar day in `YYYY-MM-DD`, THEN THE SYSTEM SHALL return HTTP 400 and no hits.

### Old engine ignores unknown field
WHEN an engine that does not implement `as_of` receives `as_of` on `POST /search` THE SYSTEM SHALL ignore the unknown field and rank as of now.

### New CLI refuses old engine
IF the user passed `--as-of` and `GET /health` reports an engine version older than the release that implements `as_of`, THEN THE SYSTEM SHALL exit non-zero naming the engine upgrade and shall not print current-time hits as if they were as-of.

### Old CLI on new engine
WHEN a CLI that never sends `as_of` calls a new engine THE SYSTEM SHALL rank as of now.

### Existence from created
WHEN `as_of` is T and a note's existence date is after T THE SYSTEM SHALL leave every hit from that note out of the result.

### Existence date
THE SYSTEM SHALL take a note's existence date from frontmatter `created:` when it is `YYYY-MM-DD`, otherwise from a `YYYY-MM-DD` substring of the filename stem, otherwise treat existence as unknown.

### Unknown existence kept
IF a note's existence date is unknown, THEN THE SYSTEM SHALL keep its hits when ranking as of T.

### Updated is not existence
THE SYSTEM SHALL NOT use frontmatter `updated:` as the existence date.

### Current body
WHEN ranking as of T THE SYSTEM SHALL use the note's current file text.

### Supersede time
THE SYSTEM SHALL take a note's supersede time from frontmatter `superseded_at:` when it is `YYYY-MM-DD`, otherwise from the successor's existence date when `superseded_by` resolves to a note, otherwise treat the supersede time as unknown.

### Superseded after T is current
WHEN `as_of` is T and a note's supersede time is after T THE SYSTEM SHALL rank that note as current at T, apply no supersede penalty, and omit `superseded_by` from its hits.

### Superseded on or before T
WHEN `as_of` is T and a note's supersede time is on or before T THE SYSTEM SHALL multiply its score by `SUPERSEDE_PENALTY` and include `superseded_by` when the frontmatter names a successor.

### Unknown supersede time in the past
IF a note is superseded today, its supersede time is unknown, and T is before today, THEN THE SYSTEM SHALL rank that note as current at T.

### Unknown supersede time today or later
IF a note is superseded today, its supersede time is unknown, and T is today or later, THEN THE SYSTEM SHALL rank that note as superseded at T.

### Chain of three
WHEN notes A, B and C form `A.superseded_by = B` and `B.superseded_by = C` THE SYSTEM SHALL judge each note's supersede state at T from that note's own supersede time, leave out any of the three whose existence date is after T, and keep each `superseded_by` pointer one hop.

### Future as-of date
WHEN `--as-of` names a calendar day after today THE SYSTEM SHALL accept it and rank with that T.

### As-of needs HTTP
IF `--as-of` is set and the HTTP recall path is unavailable, THEN THE SYSTEM SHALL exit non-zero and shall not fall back to stdio MCP.

### As-of refuses expand
IF `--as-of` and `--expand` are both set, THEN THE SYSTEM SHALL exit non-zero and send no request.

### Deep search uses as-of
WHEN `--as-of` and `--deep` are both set THE SYSTEM SHALL apply as-of to the search hits and leave `related_notes` as of now.

### Judge sees as-of hits
WHEN the judge is on and `--as-of` is set THE SYSTEM SHALL judge the hits the engine returned for that T.

### Overfetch after date filter
WHEN `as_of` drops hits from notes that did not exist at T THE SYSTEM SHALL still return up to `k` hits from notes that did exist, by fetching more candidates before the date filter.

### Fixture session dates
WHEN `bench/longmemeval/build-fixture.mjs` writes a session note THE SYSTEM SHALL stamp frontmatter `created:` and `updated:` with that session's calendar day as `YYYY-MM-DD`.

### Fixture question date
WHEN `bench/longmemeval/build-fixture.mjs` writes `questions.json` THE SYSTEM SHALL store each question's `question_date` as `YYYY-MM-DD`.

### Bench as-of flag
WHEN `bench/longmemeval/run.mjs --as-of` runs a question THE SYSTEM SHALL send that question's `question_date` as `as_of` on `/search`.

### Bench without as-of
WHILE `--as-of` is absent THE SYSTEM SHALL run `bench/longmemeval/run.mjs` as it does without this change.

### Plain as-of success
WHEN the `--scale 3000 --as-of` run finishes THE SYSTEM SHALL count success against the plain baseline only if hit@1 on `knowledge-update` and hit@1 on `temporal-reasoning` are both strictly higher than the same-scale run without `--as-of`, and hit@1 on each of the other four answerable categories is within two questions of that run.

### Judged as-of comparison
WHERE a judged LongMemEval baseline at `--scale 3000` exists THE SYSTEM SHALL compare a later `--scale 3000 --judge --as-of` run to that baseline on `knowledge-update` and `temporal-reasoning` hit@1, and shall not treat a drop on those two categories as success.
