---
title: Roadmap
order: 41
group: Going further
---

# Roadmap

> What's being worked on, what's next, and what isn't planned. Updated at each release.
>
> **Last updated:** 2026-12-22 · **Current release:** v1.6.0

metalmind is maintained by one person. This page exists so that's a known
quantity rather than a guess: you can see what's coming, what's stalled, and
what has been ruled out.

## Shipped since the last update (v1.1.0 to v1.6.0)

- **Grok Build as a host (1.6.0).** `metalmind init --host grok` gives Grok the recall rules and the skills in its own folders, and Antigravity is set up by `init` when only its CLI is installed. See [Grok](hosts/grok.md) and [Antigravity](hosts/antigravity.md).
- **Judged recall keeps a full list when the answer is not found (1.6.0).** The hits the judge kept come first and the rest are filled from the engine's order, marked as not judged. A recorded judged pass on LongMemEval showed that dropping every low-scored hit lost a third of the correct ones.
- **Recall as of a day (1.5.0).** `tap copper --as-of 2026-04-22` answers with what the vault held that day, from `created:` and `superseded_at:`; needs engine 1.2.0. See [recall](commands/recall.md).
- **Consolidation (1.5.0).** `metalmind consolidate` proposes merging notes that say the same thing and points out files that moved, judged, applied one at a time, never deleting. See [consolidate](commands/consolidate.md).
- **Recall says whether it answered (1.4.0).** With the judge on, recall ends with `answered: yes`, `no` or `unsure`, from the same request that reorders the hits, and the recall audit counts unanswered recalls per week. A consistency bench measures how often each judge changes its mind when asked again.
- **Recall health over time (1.3.0).** `doctor --recall-audit` shows one row per week and the notes recall finds most, and judges a weak recall by the engine's calibrated confidence instead of a score cut-off that hybrid scores never reached. See [doctor](commands/doctor.md).
- **Recall protection for shared machines (1.3.0).** `doctor --recall-token on` makes the recall endpoint require the token, and the setting survives `stamp` and upgrades.
- **metalmind removes only what it wrote (1.3.0, 1.3.1).** `init`, `stamp` and uninstall no longer remove agent-team, auto-memory or `teammateMode` settings you set yourself.
- **Installs without Claude Code, and upgrades that roll back (1.2.0).** `init` works with only Codex, only Cursor, or no agent host. An engine upgrade builds beside the working engine and puts it back if any step fails.

## Shipped from v0.25.2 to v1.1.0

- **Compaction capture (1.1.0), off by default.** When Claude Code compacts a conversation, the decisions made in it wait outside the vault until you keep or drop each one with `metalmind capture`. See [capture](commands/capture.md).
- **1.0: the engine comes from PyPI (1.0.0).** metalmind installs `metamind-vault-rag` into its own environment at `~/.metalmind/engine` instead of bundling a copy, and moves existing installs over on upgrade. The cross-encoder `[rerank]` tier is gone, the supported platforms are stated (Apple Silicon and Linux; not Intel Macs or native Windows), agent teams are marked experimental, and every command has a doc page.
- **Decision notes for review tools (0.32.0).** `metalmind decide check | draft | save | list` keeps locked decisions in `Work/Decisions/`. A review tool such as plumb runs `decide check` on every change and fails a claim when the change breaks a locked decision. An agent may draft a decision; only you save one. 0.32.1 made `decide save` refuse any target outside `Work/Decisions/`.
- **Hosts with no shell (0.32.0).** `metalmind mcp` serves recall and vault writes over MCP stdio for Claude Desktop and the ChatGPT desktop app, with a one-click Claude Desktop extension. Claude Code, Codex and Cursor keep recall as a Bash call, with no tool schemas in every session.
- **One set of command names (0.33.0).** metalmind offers the classic names only: `recall`, `save`, `note`, `daily`, `sync`, `group`, `stamp`. `init` no longer asks for a theme.
- **The judge got more careful (0.26.0 to 0.27.0).** It now sees what a reader sees (title, kind, project, dates), and it hints when a new note replaces an older decision. See [judge](commands/judge.md).
- **Notes open typed in Tolaria (0.28.0, 0.30.0).** Notes carry `type:` beside `kind:`, and `note backfill-type` fixes older ones.
- **Upgrades apply themselves (0.29.0).** After `npm install -g metalmind@<new>` the next command re-stamps what the upgrade changed. Before, nothing changed until you ran `stamp`.
- **Removed:** the synod command and skill (0.31.0).

## Track record

108 releases since 2026-04-20. `CHANGELOG.md` carries the reasoning for each
one, not just the diff. Every performance claim traces to a harness in
`bench/` you can run yourself.

## Now

**Judge numbers on data nobody here wrote.** Both third-party benches now take `--judge` (1.5.0). On the adversarial set the judge raised hit@1 from 46% to 61-62% over two runs; the LongMemEval judged run and the `--as-of` measurement are done, and a simulator now replays drop rules on a recorded run with no judge call (`bench/longmemeval/simulate.mjs`). Next is the same replay on the adversarial set before the keep threshold itself is touched.

## Next

- **Session metrics.** An explicit `session end --summary-stdin` step; `/save` currently calls `daily add` directly.
- **Scheduled ingest.** Auto-memory ingest on a timer instead of by hand.
- **Linux desktop parity.** `notify` and `routine install eod` are macOS-only; Linux needs systemd and notify-send adapters.

## Not planned

- **A hosted service.** There is no metalmind backend, and adding one would break the property that makes the tool safe to depend on: nothing to shut down.
- **Recall as an MCP tool in shell hosts.** Recall stays a Bash call in Claude Code, Codex and Cursor. `metalmind mcp` exists only for hosts that cannot run a shell.
- **Wrapping codegraph.** Within-repo code intelligence belongs to [codegraph](https://github.com/colbymchenry/codegraph). metalmind installs alongside it. See v0.15.0.
- **Re-adding a server backend.** The Qdrant + Ollama path was removed in v0.16.0 after the 50k benchmark showed in-process retrieval holds.
- **Morning routines.** The end-of-day routine covers the carry-forward case.

## If this goes unmaintained

The vault is plain markdown in your own directory. Obsidian still opens it,
`grep` still searches it, `git` still versions it. `metalmind uninstall`
removes the tool and never touches your notes. MIT licensed, and the
architecture decisions are written down in `docs/` and `CHANGELOG.md`
specifically so someone else, or a future you, can pick it up.
