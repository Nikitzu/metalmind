import { log } from '@clack/prompts';
import { Command, Option } from 'commander';
import pkg from '../package.json' with { type: 'json' };
import { atiumAddCmd, atiumNewCmd } from './commands/atium.js';
import {
  captureDropCmd,
  captureHookCmd,
  captureKeepCmd,
  captureListCmd,
  captureSwitchCmd,
} from './commands/capture.js';
import {
  consolidateApproveCmd,
  consolidateListCmd,
  consolidateShowCmd,
} from './commands/consolidate.js';
import { decideCmd } from './commands/decide.js';
import { doctor } from './commands/doctor.js';
import { flareBanner, flareDialog, flareSticky } from './commands/flare.js';
import {
  forgeAdd,
  forgeCaptureSpec,
  forgeCreate,
  forgeDelete,
  forgeList,
  forgeQuery,
  forgeRemove,
  forgeSpecList,
  forgeSpecRemove,
} from './commands/forge.js';
import { indexRebuildCmd, indexStatusCmd } from './commands/index-cmd.js';
import { ingestAutoMemoryCmd } from './commands/ingest.js';
import { init } from './commands/init.js';
import { burnIron } from './commands/iron.js';
import {
  judgeReportCmd,
  judgeReviewCmd,
  judgeSetEnabledCmd,
  judgeStatusCmd,
} from './commands/judge.js';
import { mcpCmd } from './commands/mcp.js';
import { releaseCheck } from './commands/release-check.js';
import { aluminumWipe, burnZinc, renameSymbol, toggleVerbose } from './commands/remaining-burns.js';
import { routineInstallEodCmd, routineRemoveEodCmd } from './commands/routine.js';
import {
  scribeArchiveCmd,
  scribeBackfillTypeCmd,
  scribeCreateCmd,
  scribeDeleteCmd,
  scribeListCmd,
  scribePatchCmd,
  scribeRenameCmd,
  scribeShowCmd,
  scribeSupersedeCmd,
  scribeUpdateCmd,
} from './commands/scribe.js';
import { stamp } from './commands/stamp.js';
import { type StoreOptions, store } from './commands/store.js';
import { type SyncCmdOptions, syncCmd } from './commands/sync.js';
import { type TapOptions, tap } from './commands/tap.js';
import { uninstall } from './commands/uninstall.js';
import { shapeHelp } from './flavor.js';
import { runAutoStamp } from './install/auto-stamp.js';
import { parseHostFlag } from './install/hosts.js';
import { runPendingRepairs } from './install/repair.js';

const program = new Command();
shapeHelp(program);

program
  .name('metalmind')
  .description(
    'Unified CLI for a markdown vault (Obsidian-compatible), code graph, and cross-repo intelligence.',
  )
  .version(pkg.version);

program
  .command('init')
  .description('Interactive setup wizard (accepts flags for scripted installs)')
  .option('-y, --yes', 'Accept every default (non-interactive)')
  .option('--vault-path <path>', 'Vault path (default ~/Knowledge)')
  .addOption(new Option('--flavor <flavor>').hideHelp())
  .option('--serena', 'Install Serena')
  .option('--no-serena', 'Skip Serena install')
  .option('--teams', 'Enable agent teams (experimental)')
  .option('--no-teams', 'Disable agent teams')
  .option('--memory-routing <mode>', '"vault-only" or "both"')
  .option('--eod-hook', 'Include end-of-day hook in /save (default: prompt)')
  .option('--no-eod-hook', 'Skip end-of-day hook in /save')
  .option('--notifications', 'Enable macOS flare/notify commands in /save (default: prompt)')
  .option('--no-notifications', 'Disable macOS flare/notify commands in /save')
  .option('--judge', 'Enable Jev judgments (TypeSafe key required; default: prompt)')
  .option('--no-judge', 'Leave Jev judgments off')
  .option(
    '--capture',
    'Capture decisions when Claude Code compacts a conversation (default: prompt)',
  )
  .option('--no-capture', 'Leave compaction capture off')
  .option('--git', 'Track the vault in git (init + .gitignore + initial commit)')
  .option('--no-git', 'Skip vault git tracking')
  .option('--auto-install-uv', 'Auto-install uv via the official Astral installer if missing')
  .option('--no-auto-install-uv', 'Never run the uv installer; bail if uv missing')
  .option(
    '--core',
    'Memory surface only: recall, scribe, the stamped block, and uninstall. Skips Serena, subagents, and team commands.',
  )
  .option(
    '--full',
    'Full library non-interactively. On an existing install the recorded profile is kept unless --core or --full says otherwise.',
  )
  .option('--skip-watcher', 'Skip watcher plist/service install (CI / test harness only)')
  .option(
    '--host <host>',
    '"claude" | "codex" | "cursor" | "antigravity" | "grok" | "claude-desktop" | "both" | "all" - bypass the host multi-select prompt',
  )
  .option(
    '--with-mcp',
    'Register `metalmind mcp` as a stdio MCP server in Codex and Cursor (opt-in; off by default)',
  )
  .action((cmdOpts) => init(cmdOpts));
type DoctorCliOpts = {
  deep?: boolean;
  recallAudit?: boolean;
  recallAuditDays?: number;
  recallLog?: 'on' | 'off';
  recallToken?: 'on' | 'off';
  checks?: boolean;
  yes?: boolean;
};
const recallLogOption = () =>
  new Option(
    '--recall-log <state>',
    'Log recall queries locally for --recall-audit (verbatim, like shell history)',
  ).choices(['on', 'off']);
const recallTokenOption = () =>
  new Option(
    '--recall-token <state>',
    'Require the recall token, so other accounts on a shared machine cannot query your vault',
  ).choices(['on', 'off']);

program
  .command('doctor')
  .description('Diagnose installation state (classic alias for `pulse`)')
  .option('--deep', 'Also probe live services (watcher, recall endpoint, stamps, vault integrity)')
  .option(
    '--recall-audit',
    'Replay the recall log; surface zero-hit and weak queries as /save candidates',
  )
  .option('--recall-audit-days <n>', 'Window for --recall-audit (default 56)', (v) => Number(v))
  .option('--checks', 'Run note verify commands after listing them')
  .option(
    '--yes',
    'Outside a terminal, run only checks already approved in a terminal. In a terminal, --yes does not skip the question for a check with no matching approval',
  )
  .addOption(recallLogOption())
  .addOption(recallTokenOption())
  .action((cmdOpts: DoctorCliOpts) => doctor('doctor', cmdOpts));
program
  .command('pulse')
  .description('Pulse-check the install - prereqs, config, MCP state (Seeker)')
  .option('--deep', 'Also probe live services (watcher, recall endpoint, stamps, vault integrity)')
  .option(
    '--recall-audit',
    'Replay the recall log; surface zero-hit and weak queries as /save candidates',
  )
  .option('--recall-audit-days <n>', 'Window for --recall-audit (default 56)', (v) => Number(v))
  .option('--checks', 'Run note verify commands after listing them')
  .option(
    '--yes',
    'Outside a terminal, run only checks already approved in a terminal. In a terminal, --yes does not skip the question for a check with no matching approval',
  )
  .addOption(recallLogOption())
  .addOption(recallTokenOption())
  .action((cmdOpts: DoctorCliOpts) => doctor('pulse', cmdOpts));
program
  .command('uninstall')
  .description('Reversible teardown')
  .option(
    '-y, --yes',
    'Non-interactive: accept defaults (keeps volumes, uninstalls vault-rag, leaves Serena)',
  )
  .option(
    '--purge',
    'Also remove Docker volumes left by the pre-v0.16.0 Qdrant + Ollama stack. Only takes effect with --yes or after prompt.',
  )
  .action((cmdOpts: { yes?: boolean; purge?: boolean }) => uninstall(cmdOpts));

function attachStoreFlags<T extends Command>(cmd: T): T {
  return cmd
    .option('-t, --title <title>', 'Override inferred title')
    .option('--tag <tag...>', 'Frontmatter tag (repeatable)')
    .option('-p, --project <project>', 'Frontmatter project') as T;
}

const indexCmd = program
  .command('index')
  .description('Vault index: what format it was built in, and rebuilding it');
indexCmd
  .command('status')
  .description('Show the index format, counts, and confidence bands')
  .action(indexStatusCmd);
indexCmd
  .command('rebuild')
  .description('Rebuild the vault index from scratch, then recalibrate')
  .action(indexRebuildCmd);

const judgeCmd = program
  .command('judge')
  .description(
    'Jev judgments (TypeSafe): overlap refusal on note writes, relevance order on recall',
  );
judgeCmd.command('status').description('Enabled, key source, model').action(judgeStatusCmd);
judgeCmd
  .command('report')
  .description(
    'Refusals, overrides, kept ratio, score and confidence histograms, latency, tokens from ~/.metalmind/judge-log.jsonl',
  )
  .option('--days <n>', 'Window in days (default 7)', (v) => Number.parseInt(v, 10))
  .action((cmdOpts: { days?: number }) => judgeReportCmd(cmdOpts));
judgeCmd
  .command('review')
  .description(
    'Label recent judge decisions right or wrong; report turns labels into precision per band',
  )
  .option('--limit <n>', 'How many unlabelled entries to walk (default 20)', (v) =>
    Number.parseInt(v, 10),
  )
  .action((cmdOpts: { limit?: number }) => judgeReviewCmd(cmdOpts));
judgeCmd
  .command('enable')
  .description('Turn judgments on')
  .action(() => judgeSetEnabledCmd(true));
judgeCmd
  .command('disable')
  .description('Turn judgments off')
  .action(() => judgeSetEnabledCmd(false));

const storeCmd = program
  .command('store')
  .description('Feruchemy - deposit state. Currently: `store copper <insight>` → vault.')
  .addHelpText('after', '\nExample: metalmind store copper "auth rewrite decision"');
attachStoreFlags(
  storeCmd
    .command('copper <insight>')
    .description('Store an insight in your coppermind (your vault)'),
).action((insight: string, cmdOpts: { title?: string; tag?: string[]; project?: string }) => {
  const opts: StoreOptions = {
    title: cmdOpts.title,
    tags: cmdOpts.tag,
    project: cmdOpts.project,
  };
  return store(insight, opts);
});

attachStoreFlags(
  program.command('save <insight>').description('Classic alias: save an insight to the vault'),
).action((insight: string, cmdOpts: { title?: string; tag?: string[]; project?: string }) => {
  const opts: StoreOptions = {
    title: cmdOpts.title,
    tags: cmdOpts.tag,
    project: cmdOpts.project,
  };
  return store(insight, opts);
});

function attachTapFlags<T extends Command>(cmd: T): T {
  return cmd
    .option('--deep', 'Search + related_notes on top hit')
    .option('--expand', 'expand_search: hits + linked context in one call')
    .option('--rerank', 'Alias: judged order (kept for muscle memory)')
    .option('--no-judge', 'Skip Jev reranking for this call')
    .option(
      '--semantic-only',
      'Vector search only, skip BM25 (HTTP path; stdio fallback stays hybrid)',
    )
    .option(
      '--keyword-only',
      'BM25 keyword search only, skip vectors (HTTP path; stdio fallback stays hybrid)',
    )
    .option('-k, --k <n>', 'Limit results to top N', (v) => Number.parseInt(v, 10))
    .option('--json', 'Emit structured JSON (tier, query, text, raw)')
    .option(
      '--compact',
      'Lean per-hit render (drop prev_score, snippet text); full note via note show',
    )
    .option('--files', 'Paths and titles only, zero snippets - cheapest first call')
    .option(
      '--budget <tokens>',
      'Cap total output at ~N tokens (chars/4); snippets shrink before hits drop. Implies compact render',
      (v) => Number.parseInt(v, 10),
    )
    .option(
      '--neighbors',
      'Include prev/next chunks of each hit for surrounding context (HTTP path only)',
    )
    .option('--as-of <date>', 'Rank as of this calendar day (YYYY-MM-DD; HTTP path only)')
    .option('--verbose', 'Include metadata line (overrides config.verbose)')
    .option(
      '--verify-code',
      'Validate code: frontmatter refs on hits and flag stale ones (needs repos registered in a group; HTTP path only)',
    )
    .option('--list-recent <n>', 'List the N most-recently-modified notes (no query needed)', (v) =>
      Number.parseInt(v, 10),
    ) as T;
}

type TapCliOpts = {
  deep?: boolean;
  expand?: boolean;
  rerank?: boolean;
  semanticOnly?: boolean;
  keywordOnly?: boolean;
  k?: number;
  json?: boolean;
  compact?: boolean;
  files?: boolean;
  budget?: number;
  neighbors?: boolean;
  asOf?: string;
  verbose?: boolean;
  listRecent?: number;
  verifyCode?: boolean;
  judge?: boolean;
};

function normalizeTapOpts(cmdOpts: TapCliOpts): TapOptions {
  return {
    deep: cmdOpts.deep,
    expand: cmdOpts.expand,
    semanticOnly: cmdOpts.semanticOnly,
    keywordOnly: cmdOpts.keywordOnly,
    k: cmdOpts.k,
    json: cmdOpts.json,
    compact: cmdOpts.compact,
    files: cmdOpts.files,
    budget: cmdOpts.budget,
    neighbors: cmdOpts.neighbors,
    asOf: cmdOpts.asOf,
    verbose: cmdOpts.verbose,
    listRecent: cmdOpts.listRecent,
    verifyCode: cmdOpts.verifyCode,
    noJudge: cmdOpts.judge === false,
  };
}

const tapCmd = program
  .command('tap')
  .description('Feruchemy - withdraw state. Currently: `tap copper <query>` → vault.');
attachTapFlags(
  tapCmd.command('copper [query]').description('Recall notes from your coppermind (your vault)'),
).action((query: string | undefined, cmdOpts: TapCliOpts) => tap(query, normalizeTapOpts(cmdOpts)));

attachTapFlags(
  program.command('recall [query]').description('Classic alias: recall notes from the vault'),
).action((query: string | undefined, cmdOpts: TapCliOpts) => tap(query, normalizeTapOpts(cmdOpts)));

const burnCmd = program
  .command('burn')
  .description('Allomancy - burn a metal, take an action. steel/zinc/tin/brass live here.');

burnCmd
  .command('iron <symbol>')
  .description('Burn Iron - find where a symbol is declared, in this repo or a forge')
  .option('--forge <name>', 'Search every repo in the named forge')
  .option('--exact', 'Exact name match instead of substring')
  .option('--json', 'Emit machine-readable JSON')
  .action((symbol: string, cmdOpts: { forge?: string; exact?: boolean; json?: boolean }) =>
    burnIron(symbol, cmdOpts),
  );

program
  .command('symbol <symbol>')
  .description('Classic alias: find where a symbol is declared')
  .option('--group <name>', 'Search every repo in the named group')
  .option('--exact', 'Exact name match instead of substring')
  .option('--json', 'Emit machine-readable JSON')
  .action((symbol: string, cmdOpts: { group?: string; exact?: boolean; json?: boolean }) =>
    burnIron(symbol, {
      forge: cmdOpts.group,
      exact: cmdOpts.exact,
      json: cmdOpts.json,
    }),
  );

function attachForgeSubcommands(parent: Command): void {
  const noun = parent.name();
  parent.command('create <name>').description(`Create a new ${noun}`).action(forgeCreate);
  parent.command('delete <name>').description(`Delete a ${noun}`).action(forgeDelete);
  parent
    .command('add <name> <repo>')
    .description(`Add a repo path to the ${noun}`)
    .action(forgeAdd);
  parent
    .command('remove <name> <repo>')
    .description(`Remove a repo path from the ${noun}`)
    .action(forgeRemove);
  parent.command('list').description(`List all ${noun}s`).action(forgeList);
  parent
    .command('query <name> <query>')
    .description('Query the cross-repo graph for a concept, symbol, or route')
    .option(
      '--include-literals',
      'Also match cross-repo URL string literals (Tier 3, lower confidence)',
    )
    .option('--json', 'Emit machine-readable JSON')
    .action((name: string, query: string, cmdOpts: { includeLiterals?: boolean; json?: boolean }) =>
      forgeQuery(name, query, {
        includeLiterals: cmdOpts.includeLiterals,
        json: cmdOpts.json,
      }),
    );
  parent
    .command('capture-spec <repo> <source>')
    .description(
      'Capture an OpenAPI spec (URL or file) into the metalmind spec shelf for cross-repo route matching. Does not touch the target repo.',
    )
    .option('--as <slug>', 'Override shelf slug (defaults to basename(repo))')
    .action((repo: string, source: string, cmdOpts: { as?: string }) =>
      forgeCaptureSpec(repo, source, { as: cmdOpts.as }),
    );
  parent.command('spec-list').description('List OpenAPI specs on the shelf').action(forgeSpecList);
  parent
    .command('spec-remove <slug>')
    .description('Remove an OpenAPI spec from the shelf by slug')
    .action(forgeSpecRemove);
}

const forgeCmd = program.command('forge').description('Cross-repo graph groups');
attachForgeSubcommands(forgeCmd);

const groupCmd = program.command('group').description('Classic alias: cross-repo graph groups');
attachForgeSubcommands(groupCmd);

function attachScribeSubcommands(parent: Command): void {
  const dateFlagDescription =
    'Acknowledge a non-today daily-note date (today | tomorrow | next-workday | YYYY-MM-DD). ' +
    'Required when target is Daily/<date>.md and date ≠ today.';
  parent
    .command('create <title>')
    .description('Create a vault note with frontmatter + MOC linking. Body read from stdin.')
    .requiredOption(
      '--kind <kind>',
      'plan | learning | work | daily | moc | inbox | memory | personal',
    )
    .option('--project <slug>', 'Project slug (drives MOC linking via frontmatter)')
    .option('--tags <csv>', 'Comma-separated tags')
    .option('--slug <slug>', 'Override derived slug')
    .option('--date <date>', dateFlagDescription)
    .option('--body <body>', 'Body inline (otherwise read from stdin)')
    .option('--code <csv>', 'Comma-separated code refs (repo#symbol) this note is about')
    .option('--verify <command>', 'Command that succeeds while this note is still true')
    .option('--verify-cwd <dir>', 'Working directory for --verify')
    .option('--no-moc', 'Skip appending a link to the project MOC')
    .option('--dry-run', 'Preview only')
    .option('--force', 'Create even when the judge says an existing note covers it')
    .action(async (title: string, cmdOpts) => {
      await scribeCreateCmd(title, cmdOpts);
    });
  parent
    .command('update <note>')
    .description('Append body to an existing note and bump updated:. Accepts kind:slug shortcut.')
    .option('--body <body>', 'Body inline (otherwise read from stdin)')
    .option('--code <csv>', 'Re-stamp the code: frontmatter refs (repo#symbol, comma-separated)')
    .option('--verify <command>', 'Set the verify command; empty clears it')
    .option('--verify-cwd <dir>', 'Set the verify working directory; empty clears it')
    .option('--date <date>', dateFlagDescription)
    .option('--dry-run', 'Preview only')
    .option('--force', 'Append even when the judge says an existing note covers it')
    .action((note: string, cmdOpts) => scribeUpdateCmd(note, cmdOpts));
  parent
    .command('patch <note>')
    .description('Replace one ## section, or one literal text block via --find/--replace.')
    .option('--section <heading>', 'Section heading without the ## prefix')
    .option('--body <body>', 'Section body inline (otherwise read from stdin)')
    .option('--find <text>', 'Literal text to replace in the note body (frontmatter untouched)')
    .option('--replace <text>', 'Replacement for --find (empty string deletes)')
    .option(
      '--frontmatter',
      'Apply --find/--replace to the frontmatter instead of the body; refuses a result that is not valid YAML',
    )
    .option(
      '--occurrence <n>',
      '1-indexed occurrence when the section or --find text matches multiple times',
    )
    .option('--verify <command>', 'Set the verify command; empty clears it')
    .option('--verify-cwd <dir>', 'Set the verify working directory; empty clears it')
    .option('--date <date>', dateFlagDescription)
    .option('--dry-run', 'Preview only')
    .action((note: string, cmdOpts) => scribePatchCmd(note, cmdOpts));
  parent
    .command('supersede <old> <new>')
    .description(
      'Mark <old> superseded by <new> (both must exist). Recall downweights <old> and points at <new>.',
    )
    .option('--force', 'Re-point when <old> is already superseded')
    .option('--date <date>', dateFlagDescription)
    .option('--dry-run', 'Preview only')
    .action((oldNote: string, newNote: string, cmdOpts) =>
      scribeSupersedeCmd(oldNote, newNote, cmdOpts),
    );
  parent
    .command('delete <note>')
    .description('Soft-delete (move to .trash/). --hard to actually remove.')
    .option('--hard', 'Hard delete instead of moving to .trash/')
    .option('--date <date>', dateFlagDescription)
    .option('--dry-run', 'Preview only')
    .action((note: string, cmdOpts) => scribeDeleteCmd(note, cmdOpts));
  parent
    .command('archive <note>')
    .description('Move to Archive/ and set status: archived. MOC links preserved.')
    .option('--date <date>', dateFlagDescription)
    .option('--dry-run', 'Preview only')
    .action((note: string, cmdOpts) => scribeArchiveCmd(note, cmdOpts));
  parent
    .command('list')
    .description('List notes, optionally filtered by project or kind.')
    .option('--project <slug>', 'Filter by project frontmatter')
    .option('--kind <kind>', 'Filter by note kind')
    .action((cmdOpts) => scribeListCmd(cmdOpts));
  parent
    .command('show <note>')
    .description('Print a note to stdout. Accepts kind:slug shortcut.')
    .action((note: string) => scribeShowCmd(note));
  parent
    .command('rename <from> <to>')
    .description('Rename a note and rewrite all wikilink backlinks across the vault.')
    .option('--date <date>', dateFlagDescription)
    .option('--dry-run', 'Preview changes without writing')
    .action((from: string, to: string, cmdOpts: { date?: string; dryRun?: boolean }) =>
      scribeRenameCmd(from, to, cmdOpts),
    );
  parent
    .command('backfill-type')
    .description('Add type: (mirrors kind:) to notes missing it, so Tolaria groups them.')
    .option('--dry-run', 'Preview only')
    .option(
      '--from-folder',
      'Also give notes with neither kind: nor type: the kind of their folder (Archive/<folder>/ counts as <folder>/)',
    )
    .action((cmdOpts: { dryRun?: boolean; fromFolder?: boolean }) =>
      scribeBackfillTypeCmd(cmdOpts),
    );
}

const scribeCmd = program
  .command('scribe')
  .description('Write, update, patch, delete, archive vault notes');
attachScribeSubcommands(scribeCmd);

const noteCmd = program.command('note').description('Classic alias: vault note CRUD');
attachScribeSubcommands(noteCmd);

const consolidateCmd = program
  .command('consolidate')
  .description(
    'List duplicate and stale notes and propose merge or supersede; writes only after approve',
  )
  .option('--json', 'Print proposals as JSON')
  .option('--no-judge', 'Skip the judge even when it is enabled')
  .action((opts: { json?: boolean; judge?: boolean }) => consolidateListCmd(opts));
consolidateCmd
  .command('show <id>')
  .description('Print one consolidation proposal')
  .action((id: string) => consolidateShowCmd(id));
consolidateCmd
  .command('approve <id>')
  .description('Apply one proposal after confirm')
  .option('--dry-run', 'Show the note commands and write nothing')
  .option('--yes', 'Confirm without a TTY prompt')
  .action((id: string, opts: { dryRun?: boolean; yes?: boolean }) =>
    consolidateApproveCmd(id, opts),
  );

const captureCmd = program
  .command('capture')
  .description('Decisions captured when Claude Code compacts a conversation');
captureCmd
  .command('on')
  .description('Capture decisions when Claude Code compacts a conversation')
  .action(() => captureSwitchCmd(true));
captureCmd
  .command('off')
  .description('Stop capturing; anything already captured stays waiting')
  .action(() => captureSwitchCmd(false));
captureCmd
  .command('list')
  .description('Show captured decisions waiting for you to keep or drop')
  .option('--json', 'Print as JSON')
  .action((cmdOpts: { json?: boolean }) => captureListCmd(cmdOpts));
captureCmd
  .command('keep <id>')
  .description('Save one captured decision as a note (Inbox unless --kind says otherwise)')
  .option('--kind <kind>', 'Note kind (default inbox)')
  .action((id: string, cmdOpts: { kind?: string }) => captureKeepCmd(id, cmdOpts));
captureCmd
  .command('drop <id>')
  .description('Discard one captured decision')
  .action((id: string) => captureDropCmd(id));
captureCmd
  .command('hook <event>', { hidden: true })
  .description('Claude Code compaction hook entry point (pre | post)')
  .action((event: string) => captureHookCmd(event));

const ingestCmd = program
  .command('ingest')
  .description('Import external memory sources into the vault');
ingestCmd
  .command('auto-memory')
  .description("Import Claude Code's native auto-memory topic files as Memory/ notes")
  .option('--dry-run', 'Preview only')
  .action((cmdOpts: { dryRun?: boolean }) => ingestAutoMemoryCmd(cmdOpts));

function attachAtiumSubcommands(parent: Command): void {
  parent
    .command('new')
    .description(
      'Create a new daily note (defaults to today; --date tomorrow | next-workday | YYYY-MM-DD)',
    )
    .option('--date <date>', 'today | tomorrow | next-workday | YYYY-MM-DD (default: today)')
    .option('--from <date>', 'Carry over unchecked "- [ ]" items from this prior date')
    .option('--dry-run', 'Preview only')
    .action((cmdOpts: { date?: string; from?: string; dryRun?: boolean }) => atiumNewCmd(cmdOpts));
  parent
    .command('add <item>')
    .description('Append a bullet under ## Action Items. Creates the file if missing.')
    .option('--date <date>', 'today | tomorrow | next-workday | YYYY-MM-DD (default: today)')
    .option('--dry-run', 'Preview only')
    .action((item: string, cmdOpts: { date?: string; dryRun?: boolean }) =>
      atiumAddCmd(item, cmdOpts),
    );
}

const atiumCmd = program
  .command('atium')
  .description(
    'Allomancy - burn atium to see future notes. Create or append to Daily/YYYY-MM-DD notes.',
  );
attachAtiumSubcommands(atiumCmd);

const dailyCmd = program.command('daily').description('Classic alias: daily-note ops (new, add)');
attachAtiumSubcommands(dailyCmd);

program
  .command('gold <note>')
  .description(
    'Allomancy - burn gold to see past selves. Move a note to Archive/ and set status: archived.',
  )
  .option('--dry-run', 'Preview only')
  .action((note: string, cmdOpts: { dryRun?: boolean }) => scribeArchiveCmd(note, cmdOpts));

function attachSyncOptions(cmd: Command): Command {
  return cmd
    .option('-m, --message <msg>', 'Commit message (generated from the change counts if omitted)')
    .option('--dry-run', 'Report what would be committed, then reset the index')
    .option('--no-push', 'Commit locally without pushing')
    .option('--force', 'Commit even when a guard flags the change set')
    .option('--vault <path>', 'Override the configured vault path')
    .action((cmdOpts: SyncCmdOptions) => syncCmd(cmdOpts));
}

attachSyncOptions(
  program
    .command('duralumin')
    .description(
      'Feruchemy - store Connection. Commit and push the vault, refusing change sets that look like note loss.',
    ),
);

attachSyncOptions(
  program.command('sync').description('Classic alias: commit and push the vault to its remote'),
);

function attachFlareSubcommands(parent: Command): void {
  parent
    .command('banner <title> <text>')
    .description('Transient notification banner (Notification Center)')
    .action((title: string, text: string) => flareBanner(title, text));
  parent
    .command('dialog <text>')
    .description('Modal dialog - blocks until dismissed')
    .action((text: string) => flareDialog(text));
  parent
    .command('sticky <text>')
    .description('Persistent Stickies.app note on desktop')
    .action((text: string) => flareSticky(text));
}

const flareCmd = program
  .command('flare')
  .description('Flare a metal - amplify a signal. Deliver a desktop notification (macOS only).');
attachFlareSubcommands(flareCmd);

const notifyCmd = program
  .command('notify')
  .description('Classic alias: desktop notifications (banner, dialog, sticky)');
attachFlareSubcommands(notifyCmd);

const routineCmd = program
  .command('routine')
  .description('Install / remove metalmind scheduled routines (macOS launchd).');
routineCmd
  .command('install <name>')
  .description('Install a named routine. Supported: "eod" (carry-forward + archive Mon-Fri).')
  .option('--time <HH:MM>', 'Time to fire (default 17:30)')
  .action((name: string, cmdOpts: { time?: string }) => {
    if (name !== 'eod') {
      log.error(`unknown routine '${name}' (valid: eod)`);
      process.exitCode = 1;
      return;
    }
    return routineInstallEodCmd(cmdOpts);
  });
routineCmd
  .command('remove <name>')
  .description('Remove a named routine.')
  .action((name: string) => {
    if (name !== 'eod') {
      log.error(`unknown routine '${name}' (valid: eod)`);
      process.exitCode = 1;
      return;
    }
    return routineRemoveEodCmd();
  });

program
  .command('release-check', { hidden: true })
  .description(
    'Preflight before tagging a release. Verifies working tree, branch, global install sync with HEAD, tests, build, doctor, and stamped CLAUDE.md block.',
  )
  .option('--skip-tests', 'Skip the test suite (not recommended)')
  .option('--skip-build', 'Skip the build step')
  .action((cmdOpts: { skipTests?: boolean; skipBuild?: boolean }) => releaseCheck(cmdOpts));

burnCmd
  .command('steel <old> <new>')
  .description('Burn Steel - rename a symbol via Serena')
  .action(renameSymbol);

burnCmd
  .command('zinc <bug>')
  .description('Burn Zinc (Rioter) - dispatch team-debug via Claude Code')
  .action(burnZinc);

burnCmd
  .command('tin')
  .description('Burn Tin - toggle verbose output')
  .option('--on', 'Force verbose on')
  .option('--off', 'Force verbose off')
  .action((cmdOpts: { on?: boolean; off?: boolean }) => {
    const state = cmdOpts.on ? true : cmdOpts.off ? false : undefined;
    return toggleVerbose(state);
  });

burnCmd
  .command('aluminum')
  .description('Burn Aluminum - wipe metalmind install (alias for uninstall)')
  .option('-y, --yes', 'Non-interactive: accept defaults')
  .option('--purge', 'Also remove Docker volumes (with --yes)')
  .action((cmdOpts: { yes?: boolean; purge?: boolean }) => aluminumWipe(cmdOpts));

burnCmd
  .command('brass')
  .description('Burn Brass (Soother) - smooth out drift, re-imprint metalmind managed files')
  .option('--skip-watcher', 'Skip refreshing the watcher unit file')
  .option(
    '--host <host>',
    '"claude" | "codex" | "cursor" | "antigravity" | "grok" | "claude-desktop" | "both" | "all" - bypass the host multi-select prompt',
  )
  .option('--no-prompt', 'Use the previously-chosen host set; skip multi-select (CI / scripted)')
  .option('--with-mcp', 'Register metalmind MCP server in Codex (opt-in; off by default)')
  .action(
    (cmdOpts: { skipWatcher?: boolean; host?: string; prompt?: boolean; withMcp?: boolean }) => {
      const hosts = parseHostFlag(cmdOpts.host);
      return stamp({
        skipWatcher: cmdOpts.skipWatcher,
        ...(hosts !== undefined ? { hosts } : {}),
        noPrompt: cmdOpts.prompt === false,
        withMcp: cmdOpts.withMcp,
      });
    },
  );

program
  .command('rename <old> <new>')
  .description('Classic alias: rename a symbol via Serena')
  .action(renameSymbol);

program
  .command('debug <bug>')
  .description('Classic alias: dispatch team-debug via Claude Code')
  .action(burnZinc);

program
  .command('verbose')
  .description('Classic alias: toggle verbose output')
  .option('--on', 'Force verbose on')
  .option('--off', 'Force verbose off')
  .action((cmdOpts: { on?: boolean; off?: boolean }) => {
    const state = cmdOpts.on ? true : cmdOpts.off ? false : undefined;
    return toggleVerbose(state);
  });

program
  .command('stamp')
  .description('Classic alias: smooth out drift, re-imprint metalmind managed files')
  .option('--skip-watcher', 'Skip refreshing the watcher unit file')
  .option(
    '--host <host>',
    '"claude" | "codex" | "cursor" | "antigravity" | "grok" | "claude-desktop" | "both" | "all" - bypass the host multi-select prompt',
  )
  .option('--no-prompt', 'Use the previously-chosen host set; skip multi-select (CI / scripted)')
  .option('--with-mcp', 'Register metalmind MCP server in Codex (opt-in; off by default)')
  .action(
    (cmdOpts: { skipWatcher?: boolean; host?: string; prompt?: boolean; withMcp?: boolean }) => {
      const hosts = parseHostFlag(cmdOpts.host);
      return stamp({
        skipWatcher: cmdOpts.skipWatcher,
        ...(hosts !== undefined ? { hosts } : {}),
        noPrompt: cmdOpts.prompt === false,
        withMcp: cmdOpts.withMcp,
      });
    },
  );

program
  .command('mcp')
  .description(
    'Serve recall and vault writes over MCP stdio, for hosts with no shell (Claude Desktop, the ChatGPT desktop app)',
  )
  .action(mcpCmd);

const decide = program
  .command('decide')
  .description('Locked decisions for plumb: check, draft, save and list, JSON on stdin and stdout');

decide
  .command('list')
  .description('Print decision notes in force as JSON')
  .option('--repo <name>', 'Only decisions that apply to this repo')
  .option('--all', 'Include superseded decisions')
  .action((o: { repo?: string; all?: boolean }) => decideCmd('list', o));

decide
  .command('check')
  .description('Check a change (plumb verifier input on stdin) against locked decisions')
  .option('--judge', 'Ask the Jev judge about decisions that have no deterministic check')
  .action((o: { judge?: boolean }) => decideCmd('check', o));

decide
  .command('draft')
  .description('Draft a decision record from a plumb export on stdin; writes nothing')
  .action(() => decideCmd('draft', {}));

decide
  .command('save')
  .description('Save a decision draft from stdin to the vault (create, update or supersede)')
  .action(() => decideCmd('save', {}));

program.hook('preAction', async (_program, actionCommand) => {
  const commands: string[] = [];
  for (let c: Command | null = actionCommand; c && c !== program; c = c.parent) {
    commands.push(c.name());
  }
  const autoStamp = await runAutoStamp({ current: pkg.version, commands });
  if (autoStamp === 'stamped') {
    process.stderr.write(
      `metalmind: applied ${pkg.version} to this install (re-stamped; log: ~/.metalmind/logs/auto-stamp.log)\n`,
    );
  } else if (autoStamp === 'failed') {
    process.stderr.write(
      `metalmind: could not apply ${pkg.version} automatically - run \`metalmind stamp\` (log: ~/.metalmind/logs/auto-stamp.log)\n`,
    );
  }
  const applied = (await runPendingRepairs()).filter((r) => r.applied);
  for (const r of applied) {
    process.stderr.write(`metalmind: repaired ${r.name} - ${r.detail}\n`);
  }
});

program.parseAsync(process.argv).catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`metalmind: ${message}\n`);
  process.exit(1);
});
