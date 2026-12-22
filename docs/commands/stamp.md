---
title: stamp
order: 19
group: Commands
---

# stamp

Brings an install back in line with the metalmind version you have: rewrites the managed blocks in each host's files, the rules, agents and commands, the SessionStart hook, the shell aliases, the retrieval engine and the watcher service. Content outside metalmind's markers is left alone.

```bash
metalmind stamp
metalmind stamp --host claude
```

You rarely need to run it yourself. After an upgrade, the next metalmind command re-stamps whatever the new version changed and says so in one line.

| Flag | What it does |
|---|---|
| `--host <host>` | Stamp only these hosts: `claude`, `codex`, `cursor`, `antigravity`, `grok`, `claude-desktop`, `both` or `all` |
| `--no-prompt` | Reuse the hosts chosen last time, without asking |
| `--with-mcp` | Also register `metalmind mcp` in Codex (off by default) |
| `--skip-watcher` | Leave the engine and the watcher service as they are |

When a step fails, `stamp` reports it and carries on with the rest.

A new retrieval engine is built beside the working one and only swapped in once it is ready. After the swap, `stamp` restarts the watcher and waits up to two minutes for the new engine to answer a recall; if it does not, the previous engine is put back and keeps serving, and `stamp` names the step that failed. When no watcher was answering before the upgrade, there is nothing to compare against, so that recall check is skipped and a broken engine shows up only at the next recall. In the rare case that the previous engine cannot be put back either, `stamp` says so and gives the command that recovers: `rm -rf ~/.metalmind/engine && metalmind stamp`.
