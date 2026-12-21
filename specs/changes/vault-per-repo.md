---
area: vault-per-repo
---

# Change: vault-per-repo

## Why

> Parked on 18 Dec 2026 (user): not needed for plumb, since a team can already share a metalmind vault as a git repository, and Transferz work repositories use tzmem. Kept for the future; not approved to build.

Every metalmind command works on the one vault in `config.vaultPath`; only `sync` takes `--vault`. plumb needs `decide save | check | list` to use a shared team vault for a team repository, while personal repositories keep the personal vault.

## Objective

`decide` works on a vault the caller names, so plumb can point a team repository's decisions at a team vault and leave everything else on the personal one. Nothing else changes: recall, capture, notes and the engine stay on the personal vault.

Success: in a scratch team vault, `decide save --vault <team>` writes `Work/Decisions/<slug>.md` there, `decide check --vault <team>` fails a change against that note, `decide list --vault <team>` lists only team decisions, and the personal vault is untouched.

## Tech Stack

TypeScript CLI in `cli/`. No engine change, no new dependency.

## Commands

- Test: `cd cli && pnpm exec vitest run src/commands/decide src/decide`
- Full: `pnpm test`, `pnpm typecheck`, `pnpm lint`

## Project Structure

- `cli/src/cli.ts`: `--vault <path>` on `decide` (the same flag `sync` has)
- `cli/src/commands/decide.ts`: `vaultRoot` from the flag when given, else `config.vaultPath`; the overlap judge off for a vault other than the configured one
- `docs/commands/decide.md`: the flag and what it does not cover

## Code Style

`decide` already passes `vaultRoot` to every subcommand, and `decide save` writes through `scribeCreate` with that root, so the change is where `vaultRoot` comes from:

```ts
const vaultRoot = flags.vault ? expandTilde(flags.vault) : config.vaultPath;
```

## Testing Strategy

Vitest on `runDecide` with two temp vaults: save, check and list against the named one leave the other unchanged. A missing or non-directory `--vault` fails with a clear message and writes nothing. A scratch-HOME run of the built CLI for the success criterion.

## Boundaries

- Always: default to `config.vaultPath` when `--vault` is absent; refuse a path that is not an existing directory.
- Ask first: a second watcher or index per vault; any change to how recall, capture or notes pick their vault.
- Never: create a vault, `git init` one, or write outside `Work/Decisions/` of the named vault.

## Added

### Decide takes a vault
WHERE `--vault <path>` is given THE SYSTEM SHALL read and write decision notes for `decide save`, `check` and `list` in that vault instead of `config.vaultPath`.

### Default vault unchanged
WHILE `--vault` is absent THE SYSTEM SHALL use `config.vaultPath` as today.

### Missing vault refused
IF the `--vault` path does not exist or is not a directory, THEN THE SYSTEM SHALL exit non-zero with a message naming the path and write nothing.

### No personal overlap check on another vault
WHILE `--vault` names a vault other than `config.vaultPath` THE SYSTEM SHALL skip the engine-backed overlap check on `decide save`, because the engine indexes only the personal vault.

## Clarifications

- Other commands that would need a vault per repo, not in this change:
  - **recall** (`tap`) queries the one engine at `127.0.0.1:17317`, which indexes only `config.vaultPath`. A team vault needs its own index: a second watcher with its own `VAULT_PATH`, `VAULT_COLLECTION` and port, or an index built on CI (the vault note `shared-team-knowledge-base-on-a-git-backed-vault` designs that).
  - **capture keep** and **note create/update** write to `config.vaultPath` through scribe; they would take the same `--vault` once a team vault has its own index for the overlap check.
  - **the engine** keeps one index set per machine today (`fts-vault.db`, `vec-vault.db`, `vault.calibration.json` in `~/.metalmind`).

## Open Questions

1. The plumb decision of 17 Dec says approved decisions go to **tzmem** for the work variant and to metalmind only for personal repositories. Is the team vault a metalmind vault (this change), or should plumb send team decisions to tzmem and keep `decide` personal?
2. Who passes the path: plumb from its `.plumb/rules.yaml` (recommended, so the choice lives with the repository), or a metalmind config mapping of repository to vault?
