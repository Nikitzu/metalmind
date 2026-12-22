---
title: Cookbook
order: 30
group: Going further
---

# Cookbook

Opinionated patterns for using metalmind well. Not a reference manual (the README + `metalmind --help` cover that). Not a getting-started (see [Post-install](post-install.md)). This is "I've installed it, now what does excellent usage look like?"

Three sections in this v0:

1. [Writing a vault note Claude will find](#writing-a-vault-note-claude-will-find)
2. [Recall hygiene](#recall-hygiene)
3. [What lives where](#what-lives-where)

Deferred to v1: *Migrating from mem0 / Letta / Notion / scattered CLAUDE.md*, *Scaling past 10k notes*. Open an issue if you want either sooner.

---

## Writing a vault note Claude will find

A note that recall can find quickly is one that's *aligned* on three axes: title, frontmatter, and graph position. Default to all three.

### Frontmatter discipline (the biggest single lever)

`metalmind note` stamps frontmatter automatically when you pipe a body through it - but the fields you pass on the command line shape how recall treats the note for the rest of its life:

- **`--project <slug>`** - the strongest discoverability signal. Notes with `project: foo` automatically link to `Work/MOCs/foo.md` and surface together. Use a slug, not a label (`metalmind` not `metalmind project`). One project per note.
- **`--tags a,b,c`** - for cross-cutting *themes*, not categories. `caching`, `auth`, `regression-postmortem` are tags. `metalmind` would be a tag if it weren't already the project - don't double-encode. Three focused tags beat ten generic ones.
- **`--kind <plan|learning|work|moc|daily|inbox|memory|personal>`** - the folder. See [What lives where](#what-lives-where). `metalmind note` also writes the same value as `type:`, because Tolaria groups notes by `type:` and Obsidian ignores it.

A frontmatter that looks right:

```yaml
---
project: metalmind
kind: learning
type: learning
tags: [retrieval, caching, regression]
created: 2026-04-21
updated: 2026-04-21
status: active
---
```

A frontmatter that recall struggles with:

```yaml
---
tags: [thing, stuff, todo, important, work, project, metalmind, note]
status: maybe
---
```

Generic tags are noise. No project = no MOC = orphan in the graph.

### Repairing frontmatter

A value with `: ` in it, or one that starts with `@`, has to be quoted. Unquoted, the whole frontmatter stops parsing, and recall, `note list` and `backfill-type` all treat the note as having none. Fix it through `metalmind note` rather than a raw edit:

```bash
metalmind note patch learning:carve-out-prs --frontmatter \
  --find 'title: Carve-out PRs: fork everything' \
  --replace 'title: "Carve-out PRs: fork everything"' --dry-run
```

`--frontmatter` points `--find/--replace` at the frontmatter instead of the body, and it refuses a result that is not valid YAML, dry run included. Notes written before metalmind stamped `type:` get it from `metalmind note backfill-type`, which adds one line per note and skips any note that already has a `type:` or does not parse. Notes older still, with no `kind:` either, get both from their folder with `metalmind note backfill-type --from-folder` (`Archive/Plans/` counts as `Plans/`); notes in folders outside the kind table are listed and left alone.

### Title and first line

The title is the H1. The first sentence is the highest-weighted text the embedder sees. Make both of them carry the topic.

**Strong:**

> **# Cache staleness fingerprints must include every real input**
>
> Cache keys that hash a subset of their inputs eventually serve stale data. The bug won't surface until the omitted input changes.

**Weak:**

> **# notes**
>
> So I was thinking about caching today and...

If a future-you scans the first line of the file, can they tell whether it's the right note? If no, rewrite.

### Wikilinks - plain stems only

Write wikilinks as plain stems: `[[cache-fingerprints]]`, never `[[learning:cache-fingerprints]]` and never `[[Learnings/cache-fingerprints.md]]`.

A `kind:` prefix inside `[[ ]]` is **broken in Obsidian** - there is no `kind:` link resolver, so `[[learning:slug]]` is read as a filename containing an illegal `:` and a click raises `File name cannot contain any of the following characters: \ / :`. Path links rot the moment the file moves. Stem links resolve vault-wide and `note rename` rewrites them cleanly; keep slugs unique so the stem stays unambiguous.

`kind:slug` is a metalmind **CLI argument** form for addressing **existing** notes (`note update learning:foo`, `note patch learning:foo`, `note archive plan:bar`) - it is not wikilink syntax. Note `note create` does **not** take `kind:slug`; it takes a plain title plus `--kind` (`note create "foo" --kind learning`).

```markdown
Reasoning lives in [[silent-fallback-bugs-compound]] -
the same pattern bit us in [[2026-04-30-metalmind-v0-4-0]].
```

### MOC linking - every project's index

`Work/MOCs/<project>.md` is the project's table of contents. `metalmind note` auto-appends a backlink to the relevant MOC when you create a note with `--project`. Two failure modes worth catching:

- **Notes without `project:`** never get MOC linked. They become graph orphans. Recall can still find them via embedding similarity, but the surrounding-context graph won't surface them.
- **Notes with `project:` but no matching MOC file** get a fresh MOC scaffolded the first time. `metalmind note` creates `Work/MOCs/<project>.md` with a stub. Edit it once to give the project an honest "current state" paragraph; that paragraph becomes the most-recalled-from-context note in the project.

### Anti-patterns to avoid

- **Orphan notes.** A note that nothing links to and that doesn't have a project is invisible to graph traversal. Either link it from a MOC, give it a project, or accept that it's a one-off you may never find again.
- **Duplicate notes.** The most expensive failure mode: re-deriving what's already in the vault. **Always recall first** (`metalmind recall "<topic>" --deep`) before writing - if there's a 50%+ overlap with an existing note, `note update` it instead of forking a new one.
- **Inline frontmatter when piping through `metalmind note`.** It stamps frontmatter automatically. If your body starts with a `---` block, you'll end up with two - and the second one wins, silently overriding your fields. Body only when piping.
- **Diary-as-decision.** A daily note (`Daily/YYYY-MM-DD.md`) is a logbook. A learning (`Learnings/<topic>.md`) is a decision. Don't bury reusable insights in a daily - they won't surface in cross-project recall. Promote to a learning when you spot one.
- **Long notes with multiple topics.** One note = one topic. If a single note answers three questions, recall will return it for all three queries with weak-but-not-best scores. Split.

---

## Recall hygiene

### When to use which flag

| Flag | Use when | Cost |
|---|---|---|
| *(none)* | Default. Fast semantic + BM25 hybrid. The right answer 90% of the time. | ~8 ms median |
| `--deep` | One hit looks right but you want adjacent context. Walks backlinks one hop. | One extra round-trip; +1 hop of payload tokens. |
| `--expand` | Researching a topic broadly - you want hits *and* the linked-context graph. | Heavier - every linked note loaded. Use sparingly on large vaults. |
| `--no-judge` | The judge is enabled (`metalmind judge enable`) and you want the raw fused order for one call, e.g. to A/B a query or when offline. | Saves one Jev round-trip. Without a key the judge is off anyway and `unjudged: <reason>` says why. |
| `--list-recent N` | "What was I working on yesterday?" - no query, just the N most-recently-modified notes. | Cheap - pure file-mtime scan. |
| `-k <n>` | Limit hits returned. Default is 10. | Smaller payload. |
| `--json` | Scripted consumers. Tabular by default. | Same retrieval cost. |

**Default rule of thumb:** start with no flag. Escalate to `--deep` if the top hit is right but lacking context. Escalate to `--expand` only when you're researching *broadly*, not when you have a specific question. With the judge on, hits arrive in judged relevance order with off-topic ones dropped and `judged: N of M kept` beneath. When `answered:` is not `yes`, remaining places are filled from the engine order, those hits print without a judge mark, and the tail says `judged: N of M kept; the other F shown are the engine's top hits, not judged related`. `judged: 0 of M answer this` means the vault probably does not hold the answer, so rephrase before trusting the unjudged hits it shows.

### The 2-3 rephrasings rule

The retriever is a single embedding pass over your phrasing. If the vault uses different wording, one query will miss. Rephrase 2-3 times and union the hits before deciding nothing is there.

A good rephrasing ladder:

1. **Literal** - the words you'd use in a slack message. *"why did we reject Auth0?"*
2. **Domain term** - the technical primitive. *"auth provider rejection rationale"*
3. **Acronym ↔ spelled out** - *"OAuth PKCE flow decision"* / *"Proof Key for Code Exchange decision"*
4. **Verb-vs-noun** - sometimes flipping from "saved decision X" to "decision about X" finds the right note.
5. **Negative framing** - *"why we don't use Auth0"* instead of *"why we use X"*.

If three rephrasings still find nothing, you genuinely don't have a note on that topic. Time to write one.

### Reading the recall log to find weak queries

`metalmind doctor --recall-audit` replays the opt-in recall log and tells you which of *your* queries are failing. Turn the log on with `metalmind doctor --recall-log on`. Then a week or two later:

```bash
metalmind doctor --recall-audit --recall-audit-days 14
```

Output shows a row per week, the notes recall found most, and up to 25 failing queries ranked by frequency. Each query is classified as:

- **`ok`** - the engine's confidence was high or medium.
- **`weak`** - confidence was low. Either the query is unusual or the matching note is buried.
- **`unjudged`** - logged by an engine before 1.1.0, or on a vault too small to calibrate.
- **`zero-hit`** - no hits at all. Either you genuinely don't have a note on that topic, or your wording diverges hard from the vault's wording. Worth investigating each.

The recall log is local-only, opt-in, and never leaves your machine. Don't enable it on a vault that contains client secrets.

### When recall fails: triage ladder

1. **Try 2-3 rephrasings** (see above).
2. **Run `--list-recent 20`** - sometimes you remember writing it, you just don't remember the topic words. Recent-list often surfaces the right note.
3. **Check the project MOC** - if the topic is project-scoped, `Work/MOCs/<project>.md` is the curated index.
4. **Check the watcher** - `metalmind doctor --deep`. If the watcher is down, recall falls back to MCP stdio (~570ms) and the index may be stale.
5. **`vault-doctor --fts`** - surfaces the FTS5 row count. If FTS5 is empty, hybrid retrieval has only the semantic side and BM25 hits go missing.

### Save what's not there

If a triage walk concludes "we should have had a note on this and didn't" - that's a `/save` moment. The recall-audit pattern compounds: the more weak-hit queries you turn into notes, the fewer your future weak-hit queries.

---

## What lives where

Folder-by-intent, not by project. Project affiliation is in the `project:` frontmatter field; folders are about *what kind of thing* the note is.

### `Plans/` - implementation plans

**What goes here:** plans for feature work, refactors, migrations. Dated filename (`YYYY-MM-DD-<topic>.md`). Kept flat - no per-project subfolders.

**Anchors:** `kind: plan`. `project: <slug>` for affiliation. `status: active | partially-shipped | archived`.

**Lifecycle:** active while the work is in flight, partially-shipped when most slices ship but residuals remain, archived once it's done. Move archived plans to `Archive/Plans/` via `metalmind note archive plan:<slug>` to keep `Plans/` honest.

**Anti-pattern:** plans that read like meeting notes. A plan should answer *"what are we shipping, in what order, with what done-criteria"*. If it's just a brain-dump, it's a `Work/` note, not a plan.

### `Learnings/` - durable cross-session lessons

**What goes here:** the "I will never again..." file. Reusable engineering insights, language tricks, tooling gotchas, debug postmortems where the lesson generalises. Filename is `kebab-case-of-the-lesson.md`.

**Anchors:** `kind: learning`. `tags: [topic, …]` for cross-cutting themes. `project:` only if the lesson is project-specific (rare - most learnings are general).

**Lifecycle:** evergreen. A learning is a permanent note. Edit it as new evidence arrives; rarely archive.

**The framing test:** *"would this insight apply to a different repo or a different team?"* If yes → learning. If no → it's a `Work/` decision scoped to that project.

### `Work/` - active project notes, decisions, architecture

**What goes here:** project-scoped decisions, architecture notes, design docs, debugging notes that don't generalise into a learning. Free-form filename (`auth-flow-decision.md`).

**Anchors:** `kind: work`. `project: <slug>` (essentially required - work without a project is hard to find).

**Lifecycle:** active while the project is active. Archive when the project ships or sunsets.

### `Work/MOCs/<project>.md` - Map of Content per project

**What goes here:** *one* MOC per project. The "current state" paragraph + a curated linked-list of every note in the project + a Dataview query as a fallback for anything not curated.

**Anchors:** `kind: moc`. `project: <slug>` (matches the filename stem).

**Discipline:** maintained by hand for the *current state* paragraph. The Dataview list at the bottom is auto-populated. Update the current-state paragraph after every shipped milestone - that paragraph is the most-recalled-from-context note in the entire project.

### `Daily/YYYY-MM-DD.md` - journal entries

**What goes here:** time-bound stuff. End-of-day reflections. Open action items via `metalmind daily add`. The "I noticed X today and want to revisit" thread.

**Anchors:** `kind: daily`. Filename is the date.

**Discipline:** `metalmind note` writes daily notes only for today (the date guard refuses non-today writes without explicit `--date`). For tomorrow's daily, use `metalmind daily new --date tomorrow`. For action items, `metalmind daily add "<item>" --date <date>` is the canonical surface - not `metalmind note`.

**The promotion rule:** when a daily entry contains a reusable insight, *promote it* - copy it into a `Learnings/<topic>.md` and reference back. Daily notes age out of recall context faster than learnings; they're a lifelogging surface, not a knowledge base.

### `Inbox/` - transient triage bucket

**What goes here:** captures that need to be triaged but you don't know where they belong yet. Filename is whatever - `random-thought.md`, `2026-05-04-thing.md`.

**Anchors:** `kind: inbox`.

**Discipline:** Inbox files untouched >14 days are a triage prompt - `/save` will surface them. Triage means: move the file to the right folder (via `note rename`) or archive it. Inbox should not be a permanent home for anything.

### `Memory/` - model-managed context

**What goes here:** notes that an agent (typically `/save` or a custom skill) wrote on its own initiative. Migrated content from native Claude Code memory. Rarely written by hand.

**Anchors:** `kind: memory`.

**Discipline:** mostly read-only from the user side. Treat as "things Claude noticed about me/my preferences." Don't promote - let it accumulate; recall will surface it when relevant.

### `Personal/` - non-work

**What goes here:** anything not work-related. Reading notes, life decisions, side-project journals.

**Anchors:** `kind: personal`. No `project:` unless it's a personal project.

**Discipline:** kept separate from work for context-isolation - when you're in a work session and recall surfaces a personal note, that's the wrong shape.

### `Archive/` - shipped or superseded

**What goes here:** notes whose lifecycle is done. Shipped plans. Sunset projects. Old MOCs.

**Anchors:** `status: archived` (set automatically by `note archive` / `note archive`). The original folder structure is preserved under `Archive/Plans/`, `Archive/Work/`, etc.

**Discipline:** archived ≠ deleted. Recall still searches `Archive/` (with rank penalty) - it answers the "why did we decide X in April?" question. Don't mass-delete; future-you will want the trail.

### The decision question

When you're about to write a note, ask:

1. **Is this a decision (durable) or a logbook entry (time-bound)?** Decision → `Plans/` / `Learnings/` / `Work/`. Logbook → `Daily/`.
2. **Is this insight project-specific or generalisable?** Project → `Work/`. Generalisable → `Learnings/`.
3. **Will I or another engineer benefit from this in a year?** If yes → write it well, link it from the MOC, give it real frontmatter. If no → maybe `Inbox/` for triage, or skip writing entirely.

If you can't answer the three questions in 30 seconds, the note isn't ready to write yet. Recall the topic first; the existing note (if any) tells you the shape.

---

## Syncing the vault

`metalmind sync` pulls with rebase, stages everything, checks the change set, commits, pushes, and confirms the remote actually advanced.

```bash
metalmind sync -m "Add speed-alert design note"
metalmind sync --dry-run          # report only, index untouched
metalmind sync --no-push          # commit locally
```

It refuses to commit when the staged changes match a known note-loss pattern:

| Guard | Fires when |
|---|---|
| `unexplained-deletion` | A note is deleted and its content appears nowhere else in the commit. This is the signature of a move whose destination never reached the index. |
| `delete-only` | The commit removes notes and adds nothing. |
| `incomplete-staging` | Entries remain unstaged after `git add -A`, meaning the index disagrees with the filesystem. |

Matching is by blob SHA, not by path, so a move git did not detect as a rename still passes, while a genuine deletion does not.

`--force` overrides the guards. Verify the diff first. These checks exist because a vault lost 19 notes to exactly this failure: an archive move staged its deletions and dropped its additions, and the commit looked entirely healthy.

From an agent, `/sync` and `/save-sync` wrap the same command.

---

## Using the vault from Claude Desktop or the ChatGPT app

These apps have no shell, so they use the `metalmind mcp` tools instead of `recall`.

- **Claude Desktop:** run `metalmind stamp --host claude-desktop` and confirm the install dialog. After a metalmind upgrade, `stamp` (or the automatic re-stamp) offers the new extension once.
- **ChatGPT desktop app:** run `metalmind stamp --host codex --with-mcp`. The app reads the same `~/.codex/config.toml` as Codex CLI.
- **Check it:** `metalmind doctor --deep` reports whether the Desktop extension matches the CLI version and whether the Codex entry starts a server that answers.

In a chat, ask the model to recall before it answers ("check my vault for what we decided about X"). Writes go through the same `note` code as the CLI, and every write tool takes `dry_run`. Claude Desktop asks before running a write. delete_note is marked destructive and moves the note to the vault's `.trash` unless `hard` is set.

---

## Locked decisions and plumb

A decision note says what you decided and where it holds. Lock it, and plumb checks every change in that repo against it.

```yaml
kind: decision
title: Plugins never get a shell
status: locked                  # draft notes are context only
applies: ["plumb", "plumb:internal/hosts/**"]
check: {"regex": "sh -c"}       # or {"command": "no-shell"}
```

- **`applies`** names a repo by the name of its top folder, alone for the whole repo or as `repo:glob` for some paths.
- **`check`** is either a regex matched against added lines, or the name of a command. The command itself lives in `~/.metalmind/config.json` under `decide.commands`, so a note can never make plumb run something you did not list. Exit 0 passes, any other exit is a conflict.
- **No check:** the decision is unknown unless plumb's decisions verifier passes `--judge`, which asks Jev. Unknown keeps the claim open for you; it never passes.
- **Locking** happens in plumb when you save a record as locked, or by editing `status:` yourself. `note create` and the MCP tools write `active`.

plumb drives `decide check`, `decide draft` and `decide save`; you rarely call them by hand. `metalmind decide list --repo <name>` shows what is in force.

---

## See also

- [Architecture](https://github.com/Nikitzu/metalmind/blob/main/docs/architecture.md) - module overview + how the modules share state.
- The [README](https://github.com/Nikitzu/metalmind#readme) - module list + comparison matrix.
- `metalmind --help` - full CLI reference.
- `metalmind note --help` / `metalmind daily --help` - vault-write specifics.

## Intent and metalmind: who owns which knowledge

TanStack Intent lets a package ship `SKILL.md` guidance that travels with it through the registry. The division of labour is clean:

- **Intent supplies the library's procedural knowledge** - how to use *this* package, versioned with it, refreshed whenever you upgrade the dependency.
- **metalmind holds the decisions you authored** - why you chose it, what broke last time, what you decided not to do.

metalmind deliberately does **not** import Intent skills into the vault. Their whole value is that they travel with the package; a vault copy would freeze them at import time and manufacture the exact staleness Intent exists to prevent.

What metalmind does instead is point at them. `metalmind doctor --deep` reports how many Intent skills the dependency graphs of the repos in your groups expose, so you know the guidance is there. To wire it into a repo's agent config, run `intent install` in that repo - that is Intent's job, not metalmind's.
