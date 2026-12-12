# recall-health: tasks

Change: `specs/changes/recall-health.md`. The engine writes its existing confidence band into each recall log line. The CLI audit judges by that band and adds weekly rows and top found notes. The engine ships first; the CLI reads old and new lines alike, so the CLI tasks don't wait for the engine release.

## Contracts

Log line (engine writes it, CLI reads it). The `confidence` field is new, and absent on lines from engine 1.0.0:

```json
{"ts":"2026-12-12T10:55:43Z","query":"...","mode":"hybrid","rerank":false,"k":10,
 "hit_count":10,"top_files":["Learnings/x.md"],"top_score":0.03,"confidence":"high"}
```

`confidence` is `"high" | "medium" | "low" | null` (null means an uncalibrated vault).

CLI, in `cli/src/commands/recall-audit.ts`:

```ts
export type Verdict = 'zero-hit' | 'weak' | 'ok' | 'unjudged';
export interface RecallLogEntry { ts: string; query: string; hit_count: number; top_files: string[]; top_score: number | null; confidence?: 'high' | 'medium' | 'low' | null }
export function parseRecallLog(text: string, sinceMs: number): { entries: RecallLogEntry[]; skipped: number };
export function classifyEntry(e: RecallLogEntry): Verdict;
export interface WeekRow { start: string; queries: number; zero: number; weak: number; unjudged: number }
export function weeklyRows(entries: RecallLogEntry[], nowMs: number, days: number): WeekRow[];
export function topFoundNotes(entries: RecallLogEntry[], limit: number): { file: string; count: number }[];
export async function runRecallAudit(opts: { days?: number }): Promise<void>;
```

Weeks are 7-day buckets counted back from now. The oldest bucket may be shorter when `days` is not a multiple of 7.

## Phase 1: engine

- [x] **1. Engine logs the confidence band**
  - Covers: Log records confidence
  - Acceptance:
    - With `VAULT_RECALL_LOG_PATH` set, a `/search` writes `confidence` equal to the band in its response.
    - An uncalibrated vault writes `null`.
    - A write error is still swallowed.
    - Version is 1.1.0, with a CHANGELOG entry.
  - Verify: `cd ~/Documents/metamind-vault-rag && uv run pytest tests/test_recall_log.py tests/test_confidence_exposure.py -q`
  - Files: `metamind_vault_rag/recall_log.py`, `metamind_vault_rag/http_server.py`, `tests/test_recall_log.py`, `tests/test_confidence_exposure.py`, `pyproject.toml` (the repo has no CHANGELOG)

Checkpoint: the engine tests pass and the PR is merged. Releasing 1.1.0 to PyPI waits for the user's yes (an "Ask first" item).

## Phase 2: CLI audit

- [x] **2. Judge by the band, from one module**
  - Covers: Weak means low confidence, Unjudged lines, Zero-hit lines, Malformed lines skipped, Repeated misses, Audit stays local
  - Acceptance:
    - The audit moves from `doctor.ts` to `recall-audit.ts`; `doctor` calls it.
    - A line with `confidence: "low"` is weak; "high" or "medium" is ok.
    - A line with no band, or a null one, and at least one hit is unjudged.
    - A zero-hit line is zero-hit whatever its band.
    - Malformed lines and lines with a bad `ts` are skipped, and the count is printed.
    - Repeated misses group zero-hit and weak queries only, never unjudged ones; at most 25.
    - `--recall-audit-days` defaults to 56 (help text in both places in `cli.ts`).
    - `ZERO_HIT_SCORE_FLOOR` is removed, with no leftover references.
    - The module imports nothing from network modules.
  - Verify: `cd ~/Documents/metalmind/cli && pnpm exec vitest run src/commands/recall-audit src/commands/doctor && pnpm typecheck && pnpm lint`
  - Files: `cli/src/commands/recall-audit.ts`, `cli/src/commands/recall-audit.test.ts`, `cli/src/commands/doctor.ts`, `cli/src/cli.ts`

- [x] **3. Weekly rows and top found notes**
  - Covers: Weekly trend, Top found notes
  - Acceptance:
    - The audit prints one row per 7-day bucket, oldest first, including empty weeks as 0.
    - Then it prints the 10 most frequent `top_files` with counts. A file appearing twice in one query's results counts once for that query.
    - An empty window prints the existing "no entries" line, with no rows.
    - A test runs `runRecallAudit` on a temp log via `METALMIND_RECALL_LOG_PATH` and checks the printed rows.
    - The docs show the new output. The cookbook's shell-rc instruction becomes `metalmind doctor --recall-log on`.
  - Verify: `cd ~/Documents/metalmind/cli && pnpm exec vitest run src/commands/recall-audit && pnpm typecheck && pnpm lint`
  - Files: `cli/src/commands/recall-audit.ts`, `cli/src/commands/recall-audit.test.ts`, `docs/commands/doctor.md`, `docs/cookbook.md`

Checkpoint: `pnpm test`, `pnpm typecheck` and `pnpm lint` pass at the repo root, and `metalmind doctor --recall-audit` on the real log (built CLI) prints rows with today's queries as unjudged.

## Phase 3: pin

- [x] **4. CLI installs engine 1.1.0**
  - Covers: Log records confidence
  - Acceptance:
    - `ENGINE.version` is 1.1.0.
    - After `metalmind stamp` on this machine, a fresh query's log line carries `confidence`.
    - The audit counts it as ok or weak, not unjudged.
  - Verify: `cd ~/Documents/metalmind/cli && pnpm build && node dist/index.js stamp --no-prompt && metalmind tap copper "recall health check" --compact >/dev/null && tail -1 ~/.metalmind/recall-log.ndjson && node dist/index.js doctor --recall-audit`
  - Files: `cli/src/install/vault-rag.ts`, `CHANGELOG.md`

Checkpoint: blocked until 1.1.0 is on PyPI (`pip index versions metamind-vault-rag` lists it).
