---
title: Note checks
order: 28
group: Going further
---

# Note checks

A note can record a claim about a repository: tests run with `pnpm test`, a migration refuses to start without a lock timeout. The claim can go stale while the note stays in the vault.

A check is a command stored on the note. While the claim is still true, the command succeeds. When you ask, metalmind runs the checks. A note whose check fails is marked wherever recall shows it, until the check passes again or you fix the note.

## Putting a check on a note

```yaml
verify: pnpm test
verify_cwd: /Users/you/src/app
```

`verify` is the command. `verify_cwd` is the directory it runs in. A relative directory is resolved from the vault root. If the directory is missing, doctor reports that the check cannot run. It never guesses another place.

`scribe create`, `update`, and `patch` can set or clear both fields. Decision notes already use a different `check:` field for review rules, so note checks use `verify`.

## Running checks

Checks run only when you type `metalmind doctor --checks`. Recall, stamp, init, sync, hooks, and the watcher never run them.

Before anything runs, doctor prints every check: the note path, the command, and the working directory.

In a terminal it then asks once per note, and the default is no. If you already approved that same command and directory, it does not ask again. If the command or directory changed, it asks again. `--yes` in a terminal does not skip that question for a check that has no matching approval.

The first approval of any command must come from a person at a terminal. Outside a terminal, `--yes` runs only checks whose command and directory match an approval given earlier in a terminal. A check that was never approved, or that changed since, is listed, not run, and reported as `needs approval in a terminal`. Without `--yes`, nothing runs, and doctor says so.

Each check has 60 seconds, gets no input, and runs in the directory the note names. A timeout kills the process group. Results live in `~/.metalmind/note-checks.json`. The note itself is not rewritten. Only a short excerpt of the output is kept.

Doctor exits 0 when no check that ran has failed. It exits 1 when a check that ran has failed. A check that could not run, that you skipped, or that needs approval in a terminal, does not by itself fail the command. The summary counts those separately.

## What recall shows

Recall never runs a check. It only reads the local result file. A hit whose last check failed is marked with the date it failed, and the tail says how many shown hits have a failed check. A note that was never checked, or whose last check passed, prints as it always has.
