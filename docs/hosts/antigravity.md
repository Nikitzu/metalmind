---
title: Antigravity
order: 24
group: Hosts
---

# Antigravity

`metalmind init --host antigravity` stamps the metalmind block into `~/.gemini/AGENTS.md` and copies the skills into `~/.gemini/config/skills/`. Antigravity CLI recalls with the same shell call as Claude Code.

Detection looks for `~/.gemini/antigravity` or `~/.gemini/antigravity-cli`, so a CLI-only install is offered as a host.

```bash
metalmind init --host antigravity
metalmind stamp --host antigravity
```

There is no Antigravity SessionStart hook in this release, and compaction capture stays Claude-only. Recall is not registered as an MCP tool.
