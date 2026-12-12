---
area: recall-auth
---

# Change: recall-token-enforcement

## Why

Requiring the recall token is the setting for shared machines: it stops other UNIX accounts from querying the vault over `127.0.0.1:17317`. Today it cannot be turned on in a way that lasts or works. The CLI never writes `VAULT_RECALL_REQUIRE_TOKEN` into the watcher's launchd or systemd file, and `stamp` rewrites those files, so a hand edit is lost on the next upgrade. And when it is on, every CLI recall over HTTP is refused: the CLI sends `X-Metalmind-Token`, while engine 1.x accepts only `X-Vault-Token` (checked 12 Dec 2026 against an enforcing engine: 403 for the CLI's header, 200 for the engine's).

## Objective

On a shared machine, the user turns token enforcement on with one command. It survives `stamp` and upgrades, and recall keeps working on the fast HTTP path.

Success: after `metalmind doctor --recall-token on`, the watcher unit carries `VAULT_RECALL_REQUIRE_TOKEN=1`, a request without the token gets 403, `metalmind recall` still answers over HTTP, and the setting is still in the unit after `metalmind stamp`.

## Tech Stack

TypeScript CLI in `cli/`. No engine change: engine 1.1.0 already enforces when the variable is set. No new dependencies.

## Commands

- Test: `cd cli && pnpm exec vitest run src/install src/backends src/commands/doctor`
- Full: `pnpm test`, `pnpm typecheck`, `pnpm lint`

## Project Structure

- `cli/src/config.ts`: `recall.requireToken` (optional boolean)
- `cli/src/install/watcher.ts`, `launchd.ts`, `systemd.ts`, and the unit templates: write the variable when the config asks for it, the way `recallLogPath` is written today
- `cli/src/commands/doctor.ts`, `cli/src/cli.ts`: `--recall-token on|off`, mirroring `--recall-log`
- `cli/src/backends/recall-token.ts`: send `X-Vault-Token`
- `README.md`, `docs/commands/doctor.md`: the command, and the right header name

## Code Style

Follow `setRecallLog` in `doctor.ts`: write config, rewrite the unit, restart the watcher, one success line.

## Testing Strategy

Vitest:
- Unit rendering with and without the setting, for both platforms, in temp directories.
- The recall client sends the engine's header name.
- `--recall-token on` writes config and rewrites the unit.

Manual check on this Mac, then turned back off:
- Turn the setting on.
- A request without the token gets 403.
- `metalmind recall` answers over HTTP.
- `stamp` keeps the setting.

## Boundaries

- Always: keep enforcement off unless the user turns it on; restart the watcher after changing the unit.
- Ask first: turning enforcement on, on this machine, for anything beyond the manual check.
- Never: print, log or copy the token; change the token file's location or mode.

## Added

### Enforcement setting
WHEN the user runs `doctor --recall-token on` THE SYSTEM SHALL record `recall.requireToken: true` in the config, write `VAULT_RECALL_REQUIRE_TOKEN=1` into the watcher unit, and restart the watcher.

### Enforcement off
WHEN the user runs `doctor --recall-token off` THE SYSTEM SHALL record `recall.requireToken: false`, write `VAULT_RECALL_REQUIRE_TOKEN=0` into the watcher unit, and restart the watcher.

### Setting survives stamp
WHILE `recall.requireToken` is true THE SYSTEM SHALL write `VAULT_RECALL_REQUIRE_TOKEN=1` into every watcher unit it writes, including on `stamp` and upgrades.

### Default stays off
IF the config has no `recall.requireToken`, THEN THE SYSTEM SHALL write `VAULT_RECALL_REQUIRE_TOKEN=0` into the watcher unit.

### Client sends the engine's header
WHEN the CLI calls the recall endpoint THE SYSTEM SHALL send the token file's contents in the `X-Vault-Token` header.

## Clarifications

- The user decided on 12 Dec 2026, through the coordinator, to fix this risk. The Windows and clean-macOS risks stay open.
- Off is written as `VAULT_RECALL_REQUIRE_TOKEN=0` rather than left out, the way the unit always carries `VAULT_RECALL_LOG_PATH` (empty when off). The engine enforces only on `1`.
