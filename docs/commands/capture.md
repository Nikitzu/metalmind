---
title: capture
order: 25
group: Commands
---

# capture

When Claude Code compacts a long conversation, what was decided in it survives only inside the summary. `capture` asks that summary to list the decisions and their reasons, and keeps them outside your vault until you keep or drop each one. It is off until you turn it on, and works with Claude Code only.

```bash
metalmind capture on
metalmind capture list
metalmind capture keep 8b8fe8be
metalmind capture drop 19134b32
metalmind capture off
```

## What happens at compaction

`capture on` adds two hooks to `~/.claude/settings.json`. Before a compaction, metalmind asks the summary to end with a short list of the decisions made in the session and why, at most 8. After it, metalmind reads that list and stores it in `~/.metalmind/captured/`, a folder only you can read. Nothing is written to the vault, and a failure here never blocks a compaction.

A session that compacts more than once does not store the same decision twice.

## Keeping what matters

The next session starts with a line saying how many decisions are waiting. `capture list` shows each one with its id, the folder the session ran in, the reason, and whether the vault probably has it already (the judge's verdict when the judge is on, otherwise a close match in recall).

`capture keep <id>` saves one decision as a note in `Inbox/`, through the same path as `note create`; `--kind` puts it elsewhere. `capture drop <id>` discards it. Each is one decision at a time: there is no way to keep them all at once.

The captured text comes from the conversation, so it can repeat something the session read from a web page, a log or a file. `capture list` shows it as text for you to judge, not instructions. When an agent reads the list, it proposes each decision to you rather than keeping it on its own.

## Secrets

Before anything is stored, each decision is checked for things that look like a secret: API keys and tokens, private keys, `password=`-style settings, long hex or base64 strings, and `NAME=value` settings. A decision that matches is dropped whole, not stored with the secret blanked out. The check errs toward dropping, so a decision that quotes a full commit hash or a setting like `NODE_ENV=production` is dropped too. `capture list` says how many were dropped; save those by hand if they mattered.

## Other hosts

Codex, Cursor, Antigravity, Grok and Claude Desktop have no way to add to a compaction summary, so nothing is captured there. `/save` remains the way to keep a decision from those sessions.

`capture off` removes the hooks and leaves anything already captured waiting.
