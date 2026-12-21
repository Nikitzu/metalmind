---
title: consolidate
order: 26
group: Commands
---

# consolidate

A vault grows notes that say the same thing, or a decision that was replaced without a supersede link. `consolidate` lists those candidates with the evidence for each. Nothing is written until you approve one proposal.

```bash
metalmind consolidate
metalmind consolidate show a1b2c3d4
metalmind consolidate approve a1b2c3d4 --dry-run
metalmind consolidate approve a1b2c3d4 --yes
```

## What it lists

The pass reads live notes (not `Daily/` or `Archive/`) and looks for:

- two notes with the same title
- near-duplicate pairs from recall search
- supersede links that are one-sided, dangling, or cyclic
- notes whose `code:` refs are missing, or that cite a file under a forge-registered checkout that is gone

A cited path counts only when it names a registered repository (repo-name prefix, or an absolute path under exactly one registered root) and that checkout exists locally. Personal paths, shell commands, elided paths, and bare relatives are ignored. Each stale note is one proposal, with at most five evidence lines.

`--no-judge` skips the optional judge. Without the judge, a pair with different `updated` dates is a supersede proposal; the same date is a merge.

The list prints merge and supersede before stale, at most 25 proposals, then a count per kind.

Stale notes, cycles, and dangling successors are listed only. Approve refuses those ids. Old Inbox notes stay on `doctor`.

## What approve does

- **merge:** appends the donor's unique `##` sections and `Merged from [[donor]].` to the keeper, then marks the donor superseded by the keeper.
- **supersede:** `note supersede <old> <new>`.
- **one-way gap:** stamps the missing side of the supersede link.

It never deletes, never archives, and never runs `sync`. Undo a merge with `note patch`; undo a supersede by patching the frontmatter.

`--dry-run` prints the commands and writes nothing. On a TTY, `approve` asks you to confirm. Off a TTY, `approve` needs `--yes`.
