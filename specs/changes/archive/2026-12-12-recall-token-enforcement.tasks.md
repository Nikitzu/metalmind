# recall-token-enforcement: tasks

Change: `specs/changes/recall-token-enforcement.md`. The token setting goes into config and every watcher unit, the same way the recall log path does. The CLI switches to the engine's header name.

## Contracts

- Config: `recall.requireToken?: boolean`.
- Unit variable: `VAULT_RECALL_REQUIRE_TOKEN`, `1` when on, `0` otherwise.
- Template placeholder: `{{REQUIRE_TOKEN}}`.
- `InstallWatcherOptions.requireToken?: boolean`. When undefined, `installWatcher` reads it from config, as it does `recallLogPath`.

## Phase 1

- [x] **1. Client sends the engine's header**
  - Covers: Client sends the engine's header
  - Acceptance:
    - `recallAuthHeaders()` returns `{ 'X-Vault-Token': <token> }`.
    - The README names `X-Vault-Token`.
  - Verify: `cd cli && pnpm exec vitest run src/backends && pnpm typecheck && pnpm lint`
  - Files: `cli/src/backends/recall-token.ts`, its test (existing or new `recall-token.test.ts`), `README.md`

- [x] **2. Units carry the setting from config**
  - Covers: Setting survives stamp, Default stays off
  - Acceptance:
    - Both templates carry `VAULT_RECALL_REQUIRE_TOKEN`.
    - A config with `requireToken: true` renders `1`. A missing or false value renders `0`.
    - `installWatcher` without an explicit option reads the config, so `stamp` keeps the setting.
  - Verify: `cd cli && pnpm exec vitest run src/install && pnpm typecheck && pnpm lint`
  - Files: `cli/src/config.ts`, `cli/src/install/watcher.ts`, `cli/src/install/launchd.ts`, `cli/src/install/systemd.ts`, `cli/templates/launchd/com.metalmind.vault-indexer.plist.template`, `cli/templates/systemd/metalmind-vault-indexer.service.template`, `cli/src/install/launchd.test.ts`, `cli/src/install/systemd.test.ts`, `cli/src/install/watcher.test.ts`

- [x] **3. doctor --recall-token on|off**
  - Covers: Enforcement setting, Enforcement off
  - Acceptance:
    - `on` and `off` write config, rewrite the unit with `requireToken` and force a restart. Each prints one success line.
    - With no config yet, it errors the way `--recall-log` does.
    - Available on both `doctor` and `pulse`.
    - The doctor docs and README describe it.
  - Verify: `cd cli && pnpm exec vitest run src/commands/doctor && pnpm typecheck && pnpm lint`
  - Files: `cli/src/commands/doctor.ts`, `cli/src/commands/doctor.test.ts`, `cli/src/cli.ts`, `docs/commands/doctor.md`, `README.md`

Checkpoint: `pnpm test`, `pnpm typecheck` and `pnpm lint` pass at the root. Then a manual check on this Mac with the built CLI:
1. `doctor --recall-token on`; the plist shows `1`.
2. A curl without the token gets 403.
3. `metalmind recall` answers over HTTP.
4. `stamp --no-prompt` keeps `1`.
5. `doctor --recall-token off`; the plist shows `0`.
