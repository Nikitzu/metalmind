---
title: Install
order: 1
group: Start
---

# Install

metalmind runs on macOS and Linux (WSL2 works). It needs Python, `uv`, `git` and at least one supported host: Claude Code, Codex CLI, Cursor, Antigravity or Grok Build.

```bash
npm install -g metalmind
metalmind init
```

## What init does

`metalmind init` checks the prerequisites, creates the vault (`~/Knowledge` unless you pass `--vault-path`), installs the search engines with `uv`, starts the watcher that keeps the index fresh, and stamps instructions into each host you pick.

It asks which hosts to set up. Skip the question with `--host`:

```bash
metalmind init --host claude
metalmind init --host codex
metalmind init --host all
```

## Start small

`--core` installs the memory surface only: recall, notes, the stamped instructions and uninstall. Run `metalmind init` again later for the rest; nothing is lost.

```bash
metalmind init --core
```

## Check the install

```bash
metalmind doctor
```

`--deep` also probes the watcher, the recall endpoint and the vault.

## Remove it

`metalmind uninstall` stops the watcher, restores your previous settings and removes every block metalmind wrote. It never touches your notes.

```bash
metalmind uninstall
```
