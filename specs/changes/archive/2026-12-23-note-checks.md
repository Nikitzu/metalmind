---
area: note-checks
---

# Change: note-checks

## Why

Many notes are claims about a repository that stop being true without anyone noticing. A note can carry a command that succeeds while the claim is still true. A person runs those commands on request. A failed check is shown wherever that note is recalled, until the check passes again or the note is fixed.

Running a command found in a note is running whatever the note's author wrote. Checks therefore run only when a person asks by name, after seeing every command, and never from recall, hooks, stamp, init, sync, or the Python engine.

## Objective

A person can stamp a command and a working directory on a note, run those commands with `metalmind doctor --checks`, and see failed checks on later recall. Success is: nothing runs without an explicit ask; a changed command is asked about again; recall never executes a check; vault notes are not rewritten by a run.

Out of scope: running checks on a schedule, marking notes stale in the vault, the Python engine, other tools.

## Tech Stack

- TypeScript CLI (`cli/`): commander, @clack/prompts, vitest, Biome, Node >= 20
- No new dependency
- No Python change

## Commands

- Test: `mmpnpm --dir cli test`
- One file: `mmpnpm --dir cli exec vitest run <file>`
- Lint: `mmpnpm exec biome check cli/src`
- Typecheck: `mmpnpm --dir cli exec tsc --noEmit`
- Spec: `node /Users/mikitazhuikou/.claude/plugins/cache/mzyx/mzyx-skills/0.17.0/skills/spec-driven-development/scripts/validate.mjs specs/changes/note-checks.md`

## Project Structure

- `cli/src/scribe/scribe.ts`, `cli/src/commands/scribe.ts`, `cli/src/cli.ts` → stamp and clear `verify` and `verify_cwd`
- `cli/src/checks/note-checks.ts` → collect checks, hash, state file, run one command
- `cli/src/commands/doctor.ts` → `doctor --checks`
- `cli/src/backends/recall.ts` → read state and mark failed hits on both transports
- `docs/commands/doctor.md`, `docs/commands/note.md`, `docs/note-checks.md`, `CHANGELOG.md`

## Code Style

Small helpers, result objects, output through `@clack/prompts` `log.*` except recall's existing stdout path.

```ts
export function checkHash(command: string, cwd: string): string {
  return createHash('sha256').update(`${command}\0${cwd}`).digest('hex');
}
```

## Testing Strategy

Vitest. Every test uses a temp HOME and a temp vault. Commands in tests run only with cwd inside a temp directory. Doctor tests inject TTY, confirm, and the clock. Recall tests write a temp state file and never spawn a check.

## Boundaries

- Always: temp home and temp vault; print every check before any run; kill the process group on timeout; leave notes unchanged
- Ask first: running checks from any path other than `doctor --checks`; storing full command output
- Never: run a check from recall, a hook, stamp, init, sync, or the Python engine; guess a working directory; write the real `~/Knowledge` or `~/.metalmind` from tests

## Added

### Verify fields
THE SYSTEM SHALL read an optional string `verify` (the command) and an optional string `verify_cwd` (the working directory) from note frontmatter.

### Scribe stamps verify
WHEN `scribe create`, `scribe update`, or `scribe patch` is invoked with `--verify` or `--verify-cwd` THE SYSTEM SHALL set those frontmatter fields, and an empty value SHALL clear the field.

### Checks run only from doctor
WHEN a person runs `metalmind doctor --checks` THE SYSTEM SHALL consider vault notes that carry `verify`. THE SYSTEM SHALL NOT run a note check from recall, a hook, stamp, init, sync, or the Python engine.

### Print before run
WHEN `doctor --checks` starts THE SYSTEM SHALL print every check it would run, each with note path, command, and working directory, before any command runs.

### Terminal asks per note
WHILE stdin is a terminal THE SYSTEM SHALL ask once per note whether to run its check, defaulting to no.

### Non-terminal needs yes
WHILE stdin is not a terminal THE SYSTEM SHALL run no check unless `--yes` is given, and SHALL say that nothing ran.

### First approval in a terminal
THE SYSTEM SHALL treat the first approval of a command and directory as valid only when it was given in a terminal. WHILE stdin is not a terminal, `--yes` SHALL run only checks whose stored approval hash matches the current command and directory. IF a check was never approved, or changed since, THEN THE SYSTEM SHALL list it, SHALL NOT run it, and SHALL report `needs approval in a terminal`.

### Terminal yes does not skip
WHILE stdin is a terminal THE SYSTEM SHALL still ask for a check that has no matching approval, even when `--yes` is given.

### Unresolvable directory
IF a note has `verify` and `verify_cwd` is missing, empty, or does not resolve to an existing directory, THEN THE SYSTEM SHALL report the check as cannot run and SHALL NOT run it in a guessed place.

### Relative directory
WHEN `verify_cwd` is a relative path THE SYSTEM SHALL resolve it against the vault root, and SHALL treat a missing result as cannot run.

### Time limit
WHEN a check runs THE SYSTEM SHALL apply a 60 second time limit, kill the process group on timeout, give the process no input, and run it in the resolved working directory.

### Output excerpt
WHEN a check finishes THE SYSTEM SHALL store at most a short excerpt of its output in the local state file, and SHALL NOT write the result into the note.

### Local state only
THE SYSTEM SHALL keep check results and remembered approvals in a local state file under the metalmind home, and SHALL NOT modify any vault note by running checks.

### Changed check re-asks
IF the hash of a note's command and working directory differs from the hash stored at the last approval, THEN THE SYSTEM SHALL ask again in a terminal, and SHALL NOT treat a remembered approval or `--yes` as covering the new command.

### Remembered approval
WHILE stdin is a terminal and the stored approval hash matches the current command and directory THE SYSTEM SHALL run that check without asking again.

### Summary and exit
WHEN `doctor --checks` finishes THE SYSTEM SHALL print counts of passed, failed, could not run, skipped by the person, and needs approval in a terminal, and SHALL exit 0 when no check that ran has failed and 1 when a check that ran has failed.

### Recall marks failed checks
WHEN recall prints a hit whose note has a failed check on record THE SYSTEM SHALL mark the hit in printed output and in the JSON shape with the date it failed, and the tail SHALL say how many shown hits have a failed check.

### Recall leaves other notes alone
WHEN a hit's note was never checked, or was checked and passed, THE SYSTEM SHALL print that hit exactly as it does today.

### Recall never runs checks
THE SYSTEM SHALL mark failed checks by reading the local state file only, and SHALL NOT execute a check during recall.

### Both transports
THE SYSTEM SHALL attach the same failed-check fields on the HTTP path and the stdio fallback.

## Clarifications

- Field names are `verify` and `verify_cwd`. Decision notes already store a structured `check:` object (`regex` or a named command in config). A string `check:` on every note would collide with that reader. Existing optional fields use short names (`code`) or snake_case (`superseded_by`).
- A relative `verify_cwd` resolves against the vault root. An absolute path is used as given. Anything that is not an existing directory is cannot run.
- Approval memory is a SHA-256 of the command, a NUL, and the resolved working directory, stored per vault-relative note path in `~/.metalmind/note-checks.json`.
- In a terminal, a matching remembered approval skips the prompt. A changed hash asks again, default no.
- Outside a terminal, `--yes` runs only checks whose hash matches an approval given earlier in a terminal. A never-approved or changed check is listed as `needs approval in a terminal` and is not run.
- In a terminal, `--yes` does not skip the question for a check with no matching approval. A matching remembered approval is not asked again.
- Exit code: 1 only when a check that ran has failed. Could not run, skipped, and needs approval do not by themselves fail the process.
- `doctor --checks` is a dedicated mode, like `--recall-audit`. It does not also run the install checks.
- Default timeout is 60 seconds. Tests inject a shorter limit.
- Recall JSON fields are `check_failed: true` and `check_failed_at: YYYY-MM-DD`. Passing or never-checked hits omit both fields.
- Stdio recall parses hit files from the fallback text, reads the same state file, and appends the same marks and tail.

## Open Questions

None.
