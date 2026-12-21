---
area: consolidation
---

# Change: consolidation

## Why

A vault grows duplicates and stale notes: two notes saying the same thing, a decision replaced without a supersede link, a note whose facts the code no longer matches. Recall then returns the old and the new side by side. This change adds a consolidation pass that lists candidates and proposes what to do (merge into one, mark superseded), with the evidence for each. Stale notes whose cited files or code refs are gone are listed with evidence and left for the person to edit. A person approves each proposal. Only then does metalmind act through its own commands (`note supersede`, `note update`). It never deletes, never archives, and never writes without that approval.

## Objective

The vault owner runs one read-only command, sees a short list of consolidation proposals with evidence, approves one at a time, and metalmind applies that proposal with existing note commands. Recall then stops serving two current notes for the same fact.

Success:
- `metalmind consolidate` prints proposals and writes nothing.
- `metalmind consolidate approve <id> --dry-run` prints the exact `note` commands and the dry-run of each, and writes nothing.
- `metalmind consolidate approve <id>` runs those commands only after the person confirms.
- No proposal deletes or archives a note. Sync stays a separate user command.

## Tech Stack

TypeScript CLI in `cli/` (commander, vitest, biome). Engine stays the installed `metamind-vault-rag` on loopback HTTP `127.0.0.1:17317`. Judge stays the existing `cli/src/judge` client. No new dependency. No engine HTTP change.

## Commands

- List: `metalmind consolidate`
- List as JSON: `metalmind consolidate --json`
- List without the judge: `metalmind consolidate --no-judge`
- Show one proposal: `metalmind consolidate show <id>`
- Dry-run one approval: `metalmind consolidate approve <id> --dry-run`
- Approve one proposal: `metalmind consolidate approve <id>`
- Test: `mmpnpm --dir cli exec vitest run src/consolidate src/commands/consolidate.test.ts`
- Full: `mmpnpm --dir cli test`, `mmpnpm --dir cli exec tsc --noEmit`, `mmpnpm exec biome check cli/src`
- Validate this spec: `node /Users/mikitazhuikou/.claude/plugins/cache/mzyx/mzyx-skills/0.17.0/skills/spec-driven-development/scripts/validate.mjs specs/changes/consolidation.md`

## Project Structure

- `cli/src/consolidate/scan.ts`: walk live notes, titles, wikilinks, dates, supersede map
- `cli/src/consolidate/pairs.ts`: near-duplicate pairs from `POST /search` `semantic-only`
- `cli/src/consolidate/stale.ts`: missing `code:` refs and cited files that no longer exist
- `cli/src/consolidate/propose.ts`: turn evidence into merge / supersede proposals and stale / gap listings
- `cli/src/consolidate/apply.ts`: dry-run and apply through existing scribe functions
- `cli/src/commands/consolidate.ts`: CLI listing, show, approve
- `cli/src/cli.ts`: register `consolidate`
- `cli/src/consolidate/*.test.ts`, `cli/src/commands/consolidate.test.ts`: temp vaults, stubbed search and judge
- `docs/commands/consolidate.md`: the command page

Reuse, do not copy: `findOverlappingNotes` search shape in `cli/src/scribe/dedup.ts`, `coverageQuestions` in `cli/src/judge/overlap.ts`, `noteContext` in `cli/src/judge/context.ts`, `checkSupersedeIntegrity` walk in `cli/src/commands/doctor.ts`, `verifyCodeRefs` in `cli/src/coderefs/coderefs.ts`, `scribeUpdate` / `scribeSupersede` in `cli/src/scribe/scribe.ts`.

## Code Style

Pure functions over note records; I/O at the command edge. A proposal is a plain object:

```ts
type ProposalKind = 'merge' | 'supersede' | 'gap' | 'stale' | 'cycle';

interface Proposal {
  id: string; // first 8 hex of sha256 of kind + sorted paths
  kind: ProposalKind;
  keep?: string;
  drop?: string;
  note?: string;
  evidence: string[];
  commands: string[];
  apply: boolean;
}
```

Printed commands go through `command()` so classic and Scadrial installs see their own names.

## Testing Strategy

Vitest, temp vault, stubbed `fetch` for `/search`, stubbed `judge`. Never the real vault, never a live key, never `~/.metalmind`.

- Scan skips `Archive/`, `Daily/`, dot dirs, `status: superseded`, `status: archived`.
- Pairing also leaves out MOCs (`Work/MOCs/` and `kind: moc`), `Personal/`, and the vault's own `CLAUDE.md` and `AGENTS.md`.
- Title match pairs two live notes with the same normalized title only when they are the same kind.
- Search pairing drops the self hit, keeps cosine ≥ 0.85, pairs only notes of the same kind, and stores one pair for A→B and B→A.
- Engine down: listing still prints judged title pairs when the judge is on, plus supersede-gap and stale findings, and says near-duplicate search was skipped.
- Supersede gaps: dangling `superseded_by`, one-way `supersedes`, cycle (listed, no apply).
- Stale: `code:` ref `missing` is listed with the ref as evidence; `unresolvable-repo` is evidence only; a cited path is listed only when it names a forge-registered repository (repo-name prefix, or an absolute path under exactly one registered checkout), that checkout exists locally, and the file is absent. Personal paths, shell commands, elided paths, bare relatives, and repositories that are not checked out are ignored. One stale proposal per note, at most five evidence lines plus a remainder count. None of these propose archive.
- Judge off or unavailable: listing has only gap, cycle, and stale findings, and says duplicate detection needs the judge. Judge on: covered pair → merge; supersedes noul ≥ 0.7 → supersede; coverage < 0.5 → drop the pair. Dates alone never make a merge or supersede proposal.
- `consolidate` and `approve --dry-run` write nothing. `approve` without confirm on a non-TTY refuses. Apply calls update, then supersede for merge, and never `scribeDelete` or `scribeArchive`.
- Listing does not call sync.
- Inbox notes older than 14 days are not proposed.

## Boundaries

- Always: list before write; one approval per proposal; dry-run parity with the scribe verbs; skip Daily and Archive; treat a missing engine as a skipped search, not a crash; treat a missing judge as no duplicate proposals.
- Ask first: a new engine endpoint that dumps embeddings; raising the judge pair cap; scanning Daily notes; auto-approving a batch; adding archive proposals.
- Never: delete a note (`note delete` or `--hard`); archive a note; write on list or show; run `sync`; register this as an MCP tool; send note text anywhere except the existing judge when it is on.

## Added

### List is read only
WHEN the user runs `metalmind consolidate` THE SYSTEM SHALL print consolidation proposals with evidence and write nothing to the vault.

### Scan live notes
WHEN a consolidation pass runs THE SYSTEM SHALL read markdown notes under the vault except `Archive/`, `Daily/`, and names that start with `.`.

### Skip settled notes
WHEN a consolidation pass pairs notes THE SYSTEM SHALL skip notes whose `status` is `superseded` or `archived`.

### Skip notes that are not duplicates
WHEN a consolidation pass pairs notes THE SYSTEM SHALL leave out MOCs (`Work/MOCs/` and notes whose frontmatter `kind` is `moc`), `Personal/`, `Daily/`, `Archive/`, and the vault's own `CLAUDE.md` and `AGENTS.md`.

### Same kind pairs
WHEN a consolidation pass pairs two notes THE SYSTEM SHALL keep the pair only when both notes are the same kind.

### Title pairs
WHEN two live notes of the same kind share a normalized title THE SYSTEM SHALL treat them as a candidate pair and record the shared title as evidence.

### Near-duplicate search
WHEN a consolidation pass looks for near-duplicates THE SYSTEM SHALL `POST /search` once per pairing note with `mode: semantic-only`, `k: 8`, and a query of the note title plus the first 800 characters of the body, then keep hits that name a different pairing note of the same kind.

### Pair score with judge
WHERE the judge is enabled and `--no-judge` is absent THE SYSTEM SHALL keep a search pair when the hit score is at least 0.85, then ask the judge before proposing.

### Canonical pairs
WHEN the same two notes appear as a pair twice THE SYSTEM SHALL keep one pair.

### Wikilink evidence
WHEN a candidate pair already exists THE SYSTEM SHALL add a wikilink between the two notes to that pair's evidence when one is present.

### Date picks the survivor
WHEN a merge or supersede proposal needs a survivor THE SYSTEM SHALL keep the note with the later `updated` date, then the later `created` date, then the note with more vault backlinks.

### Supersede gaps
WHEN a live note has a dangling `superseded_by`, a one-way `supersedes`, `status: superseded` with no successor stem, or a cycle THE SYSTEM SHALL list that gap with the doctor supersede-integrity evidence.

### Missing code refs
WHEN a live note's `code:` ref resolves to `missing` THE SYSTEM SHALL list that note as stale and name the ref as evidence.

### Unresolvable code refs
IF a `code:` ref is `unresolvable-repo`, THEN THE SYSTEM SHALL record that ref as evidence and SHALL NOT treat that ref alone as a stale finding.

### Cited files gone
WHEN a live note cites a file path THE SYSTEM SHALL treat it as stale only when the path names a forge-registered repository (a repo-name prefix, or an absolute path under exactly one registered root), that repository is checked out locally, and the file is absent from it. The system SHALL ignore every other cited string, including personal paths, shell commands, elided paths, bare relative paths, and repositories that are not checked out.

### One stale proposal per note
WHEN a live note has one or more stale findings THE SYSTEM SHALL emit at most one stale proposal for that note, with at most five evidence lines and a count of the rest.

### Stale listed only
IF a finding is stale, THEN THE SYSTEM SHALL list it and refuse `approve` for that id.

### Judge coverage on a pair
WHERE the judge runs on a candidate pair THE SYSTEM SHALL ask the existing coverage score and the existing supersedes noul, with the older note as the draft and the newer note as the candidate, in one request.

### Judge drops weak pairs
IF the judge coverage score is below 0.5, THEN THE SYSTEM SHALL drop that pair.

### Judge merge
IF the judge coverage score is at least 1.5 and confidence is at least 0.6, THEN THE SYSTEM SHALL propose merge of the pair.

### Judge supersede
IF the judge supersedes noul is at least 0.7 and the pair is not a merge, THEN THE SYSTEM SHALL propose that the older note be superseded by the newer note.

### Judge required for duplicates
IF the judge is off, `--no-judge` is passed, or the judge call is unjudged, THEN THE SYSTEM SHALL list only gap, cycle, and stale findings and SHALL say in one line that duplicate detection needs the judge.

### No date fallback
THE SYSTEM SHALL propose merge or supersede only from a successful judge verdict, and SHALL NOT turn differing `updated` dates into a supersede proposal.

### Proposal identity
THE SYSTEM SHALL give each proposal a stable id derived from its kind and note paths.

### Show one proposal
WHEN the user runs `metalmind consolidate show <id>` THE SYSTEM SHALL print that proposal's notes, evidence, and planned commands, and write nothing.

### Approve dry run
WHEN the user runs `metalmind consolidate approve <id> --dry-run` THE SYSTEM SHALL print each planned command and the dry-run result of the matching scribe verb, and write nothing.

### Approve writes after confirm
WHEN the user runs `metalmind consolidate approve <id>` and confirms THE SYSTEM SHALL run the planned scribe verbs for that proposal and write only through those verbs.

### Non-TTY approve refused
IF `approve` runs without a TTY and without `--yes`, THEN THE SYSTEM SHALL refuse and write nothing.

### Merge apply
WHEN a merge proposal is approved THE SYSTEM SHALL append to the survivor, with `note update`, each `##` section the donor has and the survivor lacks plus a line `Merged from [[donor-stem]].`, then `note supersede` the donor by the survivor.

### Merge with no unique section
IF a merge donor has no `##` section the survivor lacks, THEN THE SYSTEM SHALL append only the `Merged from [[donor-stem]].` line before supersede.

### Supersede apply
WHEN a supersede proposal is approved THE SYSTEM SHALL run `note supersede <old> <new>`.

### No archive proposals
THE SYSTEM SHALL propose and apply merge and supersede only, and SHALL NOT propose archive.

### Gap apply
WHEN a one-way supersede gap is approved THE SYSTEM SHALL run `note supersede` so both sides of the link are stamped.

### Cycle listed only
IF a supersede gap is a cycle, THEN THE SYSTEM SHALL list it and refuse `approve` for that id.

### Dangling successor listed only
IF a supersede gap is a dangling successor, THEN THE SYSTEM SHALL list it and refuse `approve` for that id.

### Never delete
THE SYSTEM SHALL apply consolidation only with `note update` and `note supersede`.

### Never sync
WHEN consolidate lists, shows, or approves THE SYSTEM SHALL leave vault git sync to the user's normal `metalmind sync`.

### Engine down
IF `POST /search` fails, THEN THE SYSTEM SHALL skip near-duplicate search pairing, still run title pairing when the judge is on, still list supersede gaps and stale findings, and say that search was skipped.

### Judge optional for listing
THE SYSTEM SHALL complete a listing when the judge is disabled, has no key, or is turned off with `--no-judge` or `METALMIND_JUDGE=0`, and that listing SHALL contain no merge or supersede proposals.

### Judge pair cap
WHERE the judge runs THE SYSTEM SHALL judge at most 40 pairs, highest search score first, and SHALL NOT propose the remaining pairs from dates.

### Inbox age stays with doctor
THE SYSTEM SHALL NOT propose an Inbox note because it is older than 14 days.

### List cap
WHEN listing THE SYSTEM SHALL print at most 25 proposals, with merge and supersede before stale, strongest evidence first within a kind, print the remaining count, and print a count per kind.

## Clarifications

- Area is new: there is no living `specs/consolidation.md`. This change carries the six core sections and `## Added` only.
- Engine HTTP today is `GET /health`, `/auth/status`, `/rerank/status`, `/index/status` and `POST /search`, `/expand`, `/related`, `/reindex`. There is no embeddings dump. Near-duplicates use `POST /search` with `semantic-only`, whose hit `score` is cosine in `[-1, 1]`. `k` is capped at 20 in the engine. `POST /related` returns wikilinks, which the CLI can read from the files, so a pass does not call `/related` or `/expand`.
- Existing overlap search (`findOverlappingNotes`) already queries `/search` with `semantic-only` and 800 characters. Consolidation keeps a judged candidate only at cosine 0.85 or higher.
- Existing judge questions in `cli/src/judge/overlap.ts` already ask coverage (`distinct` / `overlaps` / `covered`) and a supersedes noul. Consolidation asks those two questions per pair. A home-made same-fact question is out: tzmem measured that a new question missed real duplicates.
- Command names: classic `note` is what `init` offers; `scribe` still resolves. Printed lines use `command()`.
- Daily notes stay out: they are episodic, dated, and `scribe supersede` already refuses two non-today dailies.
- Age alone (doctor's 90-day stale list) is not a proposal. A learning can stay true for years.
- First version proposes and applies supersede and merge only. No archive proposals: there is no unarchive verb (coordinator, 21 Dec 2026).
- Merge appends the donor's unique `##` sections plus `Merged from [[donor]].` to the keeper, then supersedes the donor by the keeper (coordinator, 21 Dec 2026). The donor stays in place; recall downweights it.
- Survivor rule uses dates first because a replaced decision is usually the newer note. Backlinks break a same-day tie.
- Stale notes (missing `code:` refs, cited files gone) are listed with evidence. Approve is refused; the person edits with `note patch` or `note update`.
- Dangling successor and cycle gaps are listed; approve is refused.
- One-way supersede gaps can be approved: `note supersede` stamps both sides.
- The judge is required for merge and supersede. A pass without it still lists gap, cycle, and stale findings, and says duplicate detection needs the judge. Unjudged pairing proposed related notes, not duplicates (925 proposals, 2 real).
- Cost on a vault of about 830 notes: at most one `POST /search` per pairing note when the judge is on (Daily, Archive, Personal, MOCs, `CLAUDE.md`, and `AGENTS.md` skipped). Zero engine calls for titles, wikilinks, dates, supersede gaps, and cited-file checks. Judge: 0 calls when off; when on, at most 40 requests, one pair each. Code-ref checks stay local `rg`/`grep`, same as doctor.
- `tzmem recall` for the stale-note wording failed in the spec session (`unable to open database file`). The stale-note idea is taken from the task and from vault notes `Work/jev-as-the-judge-metalmind-tzmem-and-oberth-on-both-engines.md` (a note citing a file that no longer exists) and `Work/tzmem-and-metalmind-tools-to-learn-from-nov-2026.md` (Evidence files). metalmind already checks `code:` refs; this pass adds cited file paths in the body.
- Measurement is out of scope for the build. After a pass on the maintainer vault, the coordinator or the user labels a sample of 40 proposals `correct`, `wrong-kind`, or `wrong`. Precision is `correct / labelled`. The bar is 0.7 (coordinator, 21 Dec 2026). Report merge and supersede separately. A later pass can compare judge-on with judge-off on the same sample. No labelled numbers go into the repository.
- Old Inbox notes stay with doctor; consolidate does not propose them (coordinator, 21 Dec 2026).
- Tests listed under Testing Strategy are the ones to write. The labelled-sample measurement is a manual step, not a CI gate.
- Merge and supersede come only from judged pairs. Dates still pick the survivor after the judge has named the kind. A pair past the 40-pair cap is left unproposed.
- Same kind uses frontmatter `kind` when present, otherwise the note's folder (`Learnings/` is learning, `Work/` is work, and so on).
