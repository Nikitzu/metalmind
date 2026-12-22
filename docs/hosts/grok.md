---
title: Grok Build
order: 23
group: Hosts
---

# Grok Build

`metalmind init --host grok` writes the recall rules to `~/.grok/rules/metalmind.md` and copies the metalmind skills into `~/.grok/skills/`. Grok recalls with the same shell call as Claude Code. There is no SessionStart hook: Grok does not pass that hook's text to the model, so the rules file is what teaches recall.

If Claude Code is also a chosen host, metalmind does not write the Grok files. Grok already reads Claude Code's `~/.claude/CLAUDE.md` and `~/.claude/skills`. Init and stamp print `Grok reads metalmind from Claude Code's files`. If you later stamp Grok without Claude, metalmind writes the Grok files then.

```bash
metalmind init --host grok
metalmind stamp --host grok
```

Compaction capture stays Claude-only. Recall is not registered as an MCP tool.
