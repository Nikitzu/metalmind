---
title: note
order: 12
group: Commands
---

# note

Creates and edits vault notes so agents never write raw files. It stamps front matter, picks the folder and links the project's map of content. Bodies come from stdin, and every change supports `--dry-run`.

```bash
echo "Why we chose sqlite-vec" | metalmind note create "Vector store choice" --kind work
echo "Benchmarks added" | metalmind note update work:vector-store-choice
metalmind note show work:vector-store-choice
```

## Verbs

- `create` makes a note; `update` appends to one.
- `patch` replaces one `##` section, or one block with `--find` and `--replace`.
- `supersede <old> <new>` marks a note replaced; recall ranks the old one lower and points to the new one.
- `archive` moves a note to `Archive/`; `delete` moves it to the trash.
- `rename` renames a note and rewrites every link to it.
- `list` and `show` read notes.

## Checks

A note can carry a command that succeeds while the note is still true:

```bash
echo "Tests run with pnpm test" | metalmind note create "How tests run" --kind work --verify "pnpm test" --verify-cwd /path/to/repo
metalmind note update work:how-tests-run --verify "pnpm test" --verify-cwd /path/to/repo
metalmind note patch work:how-tests-run --verify "" --verify-cwd ""
```

`--verify` is the command. `--verify-cwd` is the directory it runs in. An empty value clears the field. Running the checks is a separate step: `metalmind doctor --checks`.
