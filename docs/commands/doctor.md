---
title: doctor
order: 18
group: Commands
---

# doctor

Checks that metalmind can run here: the platform, Claude Code, Python, uv and git, and the config it was installed with. It prints one line per check, says what to run when one fails, and exits non-zero.

```bash
metalmind doctor
metalmind doctor --deep
```

`--deep` also checks the running install: that the watcher service is up, that the recall endpoint answers, the managed blocks stamped into each host, and the vault's supersede chains and code references.

## Note checks

```bash
metalmind doctor --checks
metalmind doctor --checks --yes
```

`--checks` lists every note that carries a `verify` command, then runs those commands only after you ask. The first approval of a command must happen in a terminal. Outside a terminal, `--yes` runs only checks already approved there; anything else is listed as needing approval in a terminal. In a terminal, `--yes` does not skip the question for a check with no matching approval. See [note checks](../note-checks.md) for the safety rules.

## Is recall failing you?

```bash
metalmind doctor --recall-audit
metalmind doctor --recall-audit --recall-audit-days 30
```

Replays the recall log for the last 56 days (or the days you give) and prints:

- one row per week: queries, zero-hit, weak and unjudged counts, oldest first, so you can see whether recall is getting better. With the judge on, each row also counts the judged recalls whose `answered:` line said no.
- the 10 notes recall found most
- the queries that found nothing or only weak hits, most repeated first. Those are the notes worth writing next.

A query is weak when the engine's confidence for it is low. Confidence is measured against your own vault (engine 1.1.0 and later). Queries logged by an older engine, or on a vault too small to calibrate, show as unjudged.

The recall log is off by default, because it keeps your queries word for word, like shell history. It never leaves your machine. Turn it on or off with:

```bash
metalmind doctor --recall-log on
metalmind doctor --recall-log off
```

The setting survives `stamp` and upgrades.

## On a shared machine

The recall endpoint listens on `127.0.0.1`, which every account on the machine can reach. The watcher writes a token to `~/.metalmind/recall-token`, readable only by you, and the CLI sends it with every recall. Require it, so other accounts can no longer query your vault:

```bash
metalmind doctor --recall-token on
metalmind doctor --recall-token off
```

It is off by default: on a single-user machine anything running as you can read the vault directly anyway. The setting survives `stamp` and upgrades. Scripts that call the endpoint must send the token file's contents in the `X-Vault-Token` header.
