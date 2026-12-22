# Spec: grok-host

## Objective

Users of Antigravity CLI and of Grok Build get the same recall-first rules and skills as Codex and Cursor, without registering recall as MCP and without a Grok SessionStart hook. Success is: init with Antigravity writes `~/.gemini/AGENTS.md` and the skills; init with Grok only writes `~/.grok/rules/metalmind.md` and `~/.grok/skills/`; init with Grok and Claude writes the Claude files and tells the person that Grok reads those.

Out of scope: Grok or Antigravity SessionStart hooks, compaction capture on any host except Claude, registering recall as MCP by default, writing `~/.grok/config.toml` or `~/.grok/hooks`.

## Commands

- Test: `mmpnpm --dir cli test`
- One file: `mmpnpm --dir cli exec vitest run <file>`
- Lint: `mmpnpm exec biome check cli/src`
- Typecheck: `mmpnpm --dir cli exec tsc --noEmit`
- Spec: `node /Users/mikitazhuikou/.claude/plugins/cache/mzyx/mzyx-skills/0.17.0/skills/spec-driven-development/scripts/validate.mjs specs/changes/grok-host.md`

## Project Structure

- `cli/src/install/hosts.ts` → detection, including Grok and both Antigravity folders
- `cli/src/install/host-prompt.ts` → host labels and order
- `cli/src/commands/init.ts`, `cli/src/cli.ts` → `--host` parsers
- `cli/src/config.ts` → host enum
- `cli/src/install/wizard.ts`, `cli/src/commands/stamp.ts` → per-host writes
- `cli/src/install/antigravity/` → existing Antigravity stamp
- `cli/src/install/grok/` → Grok rules, skills, install and uninstall
- `cli/src/commands/doctor.ts`, `cli/src/commands/uninstall.ts`
- `docs/hosts/grok.md`, `docs/hosts/antigravity.md`

## Code Style

Host install functions take a directory override so tests never touch the real home. Output uses `@clack/prompts` `log.*`.

```ts
export function grokReadsClaudeFiles(hosts: MetalmindHost[]): boolean {
  return hosts.includes('grok') && hosts.includes('claude');
}
```

## Testing Strategy

- vitest with a temp HOME or an explicit directory override on every install, detect, doctor and uninstall test
- Detection, parsers, init/stamp writes, the Claude double-load rule in both directions, uninstall of named Grok files only
- Existing Claude, Codex, Cursor and Antigravity stamp tests stay green

## Boundaries

- Always: temp HOME or dir overrides; keep recall as a shell command; capture stays Claude-only
- Ask first: SessionStart hooks for Grok or Antigravity; MCP registration by default
- Never: write the real `~/.grok`, `~/.gemini`, `~/.claude`, `~/.codex`, `~/Knowledge` or `~/.metalmind` from tests; touch `~/.grok/config.toml` or `~/.grok/hooks`

## Requirements

### Antigravity init writes stamp files
WHEN the user runs `metalmind init` with host antigravity THE SYSTEM SHALL write the same `~/.gemini/AGENTS.md` block and `~/.gemini/config/skills` trees that `metalmind stamp --host antigravity` writes.

### Antigravity CLI detection
WHEN `~/.gemini/antigravity` or `~/.gemini/antigravity-cli` exists THE SYSTEM SHALL detect host antigravity.

### Antigravity doctor
WHERE host antigravity is in the saved hosts THE SYSTEM SHALL report on `metalmind doctor --deep` whether the Antigravity rules block and recall skill are present.

### Grok host id
THE SYSTEM SHALL accept host id `grok` in config, detection, the host prompt, `init --host`, `stamp --host`, and `--host all`.

### Grok detection
WHEN `~/.grok` exists, or `GROK_HOME` names an existing directory, THE SYSTEM SHALL detect host grok.

### Grok rules and skills
WHEN grok is a chosen host and claude is not THE SYSTEM SHALL write the managed rules block to `~/.grok/rules/metalmind.md` and copy the Codex and Antigravity skill set, including `metalmind-recall` and `metalmind-cli`, under `~/.grok/skills/`.

### Grok skips files when Claude is a host
WHEN grok and claude are both chosen hosts THE SYSTEM SHALL not write the Grok rules file or Grok skills, and SHALL print `Grok reads metalmind from Claude Code's files`.

### Grok files after Claude is no longer a host
WHEN grok stays a chosen host and claude is not THE SYSTEM SHALL write the Grok rules file and skills on stamp.

### Grok uninstall
WHEN `metalmind uninstall` runs THE SYSTEM SHALL remove `~/.grok/rules/metalmind.md` and the metalmind skill folders under `~/.grok/skills/` by name, and SHALL leave `~/.grok/config.toml`, `~/.grok/hooks` and every other path under `~/.grok` untouched.

### No Grok SessionStart hook
THE SYSTEM SHALL not install a SessionStart hook for Grok.

### Capture stays Claude-only
THE SYSTEM SHALL keep compaction capture on the Claude host only.

### Recall is not MCP by default
THE SYSTEM SHALL not register recall as an MCP tool for Grok or Antigravity by default.
