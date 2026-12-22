---
title: uninstall
order: 20
group: Commands
---

# uninstall

Removes metalmind from this machine and leaves your notes where they are.

```bash
metalmind uninstall
metalmind uninstall --yes
```

It stops the watcher service, strips metalmind's managed blocks from `~/.claude/CLAUDE.md` and the vault's `CLAUDE.md` and `AGENTS.md` (your own text outside the markers stays), removes the SessionStart hook and its settings entry, the MCP registrations, the shell aliases and `~/.metalmind/config.json`. For Grok it deletes `~/.grok/rules/metalmind.md` and the metalmind skill folders, and leaves `~/.grok/config.toml` and `~/.grok/hooks` alone.

It asks whether to also remove the retrieval engine in `~/.metalmind/engine`, Serena, and graphify (which metalmind versions before 0.15.0 installed). On a machine that ran the old Docker stack it also asks about that stack's volumes. `--yes` answers for you: it removes the engine and leaves Serena, graphify and the volumes.

The search index in `~/.metalmind` stays, so a reinstall does not have to embed the vault again. Delete that folder yourself if you want it gone.

The vault itself is never touched. It stays a folder of markdown files that any editor, `grep` and `git` still read.
