import { relative } from 'node:path';
import { log } from '@clack/prompts';
import { readConfig } from '../config.js';
import { judgeEnabled } from '../judge/client.js';
import { markOpenedAfterTap } from '../judge/log.js';
import { supersedeHint } from '../judge/overlap.js';
import { gateDraft, realGateDeps } from '../judge/scribe-gate.js';
import { findOverlappingNotes, formatOverlapWarning } from '../scribe/dedup.js';
import {
  KIND_DIRS,
  resolveNotePath,
  type ScribeKind,
  type ScribeOpts,
  scribeArchive,
  scribeBackfillType,
  scribeCreate,
  scribeDelete,
  scribeList,
  scribePatch,
  scribeRename,
  scribeShow,
  scribeSupersede,
  scribeUpdate,
} from '../scribe/scribe.js';

function fail(message: string): void {
  log.error(message);
  process.exitCode = 1;
}

async function ctx(): Promise<ScribeOpts> {
  const cfg = await readConfig();
  if (!cfg) throw new Error('metalmind not initialized - run `metalmind init` first');
  return { vaultRoot: cfg.vaultPath };
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function assertKind(kind: string): ScribeKind {
  if (!(kind in KIND_DIRS)) {
    throw new Error(`invalid --kind '${kind}' (valid: ${Object.keys(KIND_DIRS).join(', ')})`);
  }
  return kind as ScribeKind;
}

export async function scribeCreateCmd(
  title: string,
  opts: {
    kind: string;
    project?: string;
    tags?: string;
    slug?: string;
    date?: string;
    body?: string;
    moc?: boolean;
    dryRun?: boolean;
    code?: string;
    verify?: string;
    verifyCwd?: string;
    force?: boolean;
  },
): Promise<boolean> {
  try {
    const cfg = await readConfig();
    if (!cfg) throw new Error('metalmind not initialized - run `metalmind init` first');
    const body = opts.body ?? (await readStdin());
    const kind = assertKind(opts.kind);
    const judged = judgeEnabled(cfg.judge) && kind !== 'daily';
    let supersedes: string[] = [];
    if (judged) {
      const gate = await gateDraft({
        draft: {
          title,
          body,
          kind,
          project: opts.project,
          tags: opts.tags
            ?.split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        },
        exclude: [],
        ...realGateDeps({
          vaultRoot: cfg.vaultPath,
          httpEndpoint: cfg.recall.httpEndpoint,
          model: cfg.judge.model,
          command: 'scribe-create',
          forced: opts.force,
          logContent: cfg.judge.logContent,
        }),
      });
      for (const line of gate.lines) log.warn(line);
      if (gate.refuse && !opts.force) {
        fail(`not created: ${gate.refuse} already covers this (--force to create anyway)`);
        return false;
      }
      if (gate.refuse && opts.force) log.warn(`--force: creating despite ${gate.refuse}`);
      supersedes = gate.supersedes;
    }
    const res = await scribeCreate(
      {
        kind,
        title,
        body,
        project: opts.project,
        code: opts.code
          ?.split(',')
          .map((c) => c.trim())
          .filter(Boolean),
        tags: opts.tags
          ?.split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        slug: opts.slug,
        date: opts.date,
        moc: opts.moc,
        dryRun: opts.dryRun,
        verify: opts.verify,
        verifyCwd: opts.verifyCwd,
      },
      { vaultRoot: cfg.vaultPath },
    );
    log.success(`${opts.dryRun ? 'would create' : 'created'} ${res.relPath}`);
    for (const old of supersedes) log.warn(supersedeHint(old, res.relPath));
    if (!judged && res.created && kind !== 'daily') {
      const overlaps = await findOverlappingNotes({
        title,
        body,
        httpEndpoint: cfg.recall.httpEndpoint,
      });
      const others = overlaps.filter((h) => h.file !== res.relPath);
      if (others.length > 0) log.warn(formatOverlapWarning(others));
    }
    return true;
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
    return false;
  }
}

export async function scribeUpdateCmd(
  notePath: string,
  opts: {
    body?: string;
    date?: string;
    dryRun?: boolean;
    code?: string;
    verify?: string;
    verifyCwd?: string;
    force?: boolean;
  },
): Promise<void> {
  try {
    const code =
      opts.code === undefined
        ? undefined
        : opts.code
            .split(',')
            .map((c) => c.trim())
            .filter(Boolean);
    const fieldsOnly =
      code !== undefined || opts.verify !== undefined || opts.verifyCwd !== undefined;
    const body = opts.body ?? (fieldsOnly ? '' : await readStdin());
    if (!body.trim() && !fieldsOnly) {
      throw new Error('empty body - pipe content on stdin or pass --body');
    }
    const cfg = await readConfig();
    if (!cfg) throw new Error('metalmind not initialized - run `metalmind init` first');
    if (judgeEnabled(cfg.judge) && body.trim()) {
      const target = relative(cfg.vaultPath, resolveNotePath(notePath, cfg.vaultPath));
      const gate = await gateDraft({
        draft: { title: notePath, body },
        exclude: [target],
        ...realGateDeps({
          vaultRoot: cfg.vaultPath,
          httpEndpoint: cfg.recall.httpEndpoint,
          model: cfg.judge.model,
          command: 'scribe-update',
          forced: opts.force,
          logContent: cfg.judge.logContent,
        }),
      });
      for (const line of gate.lines) log.warn(line);
      if (gate.refuse && !opts.force) {
        fail(`not updated: ${gate.refuse} already covers this (--force to append anyway)`);
        return;
      }
      for (const old of gate.supersedes) log.warn(supersedeHint(old, target));
      if (gate.refuse && opts.force) log.warn(`--force: appending despite ${gate.refuse}`);
    }
    const res = await scribeUpdate(
      notePath,
      body,
      { vaultRoot: cfg.vaultPath },
      {
        date: opts.date,
        dryRun: opts.dryRun,
        code,
        verify: opts.verify,
        verifyCwd: opts.verifyCwd,
      },
    );
    log.success(`${opts.dryRun ? 'would update' : 'updated'} ${res.path}`);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

export async function scribePatchCmd(
  notePath: string,
  opts: {
    section?: string;
    body?: string;
    find?: string;
    replace?: string;
    occurrence?: string;
    date?: string;
    dryRun?: boolean;
    frontmatter?: boolean;
    verify?: string;
    verifyCwd?: string;
  },
): Promise<void> {
  try {
    const occurrence = opts.occurrence ? Number.parseInt(opts.occurrence, 10) : undefined;
    const findMode = opts.find !== undefined || opts.replace !== undefined;
    if (
      (opts.verify !== undefined || opts.verifyCwd !== undefined) &&
      !findMode &&
      !opts.section &&
      !opts.frontmatter
    ) {
      const res = await scribePatch(
        notePath,
        {
          verify: opts.verify,
          verifyCwd: opts.verifyCwd,
          date: opts.date,
          dryRun: opts.dryRun,
        },
        await ctx(),
      );
      log.success(`${opts.dryRun ? 'would patch' : 'patched'} verify fields in ${res.path}`);
      return;
    }
    if (findMode) {
      const res = await scribePatch(
        notePath,
        {
          find: opts.find,
          replace: opts.replace,
          occurrence,
          date: opts.date,
          dryRun: opts.dryRun,
          frontmatter: opts.frontmatter,
        },
        await ctx(),
      );
      log.success(
        `${opts.dryRun ? 'would replace' : 'replaced'} text in ${opts.frontmatter ? 'frontmatter of ' : ''}${res.path}`,
      );
      return;
    }
    if (!opts.section) throw new Error('pass --section <heading> or --find/--replace');
    const body = opts.body ?? (await readStdin());
    if (!body.trim()) throw new Error('empty body - pipe content on stdin or pass --body');
    const res = await scribePatch(
      notePath,
      {
        section: opts.section,
        body,
        occurrence,
        date: opts.date,
        dryRun: opts.dryRun,
        frontmatter: opts.frontmatter,
      },
      await ctx(),
    );
    log.success(`${opts.dryRun ? 'would patch' : 'patched'} ## ${opts.section} in ${res.path}`);
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

export async function scribeSupersedeCmd(
  oldNote: string,
  newNote: string,
  opts: { force?: boolean; date?: string; dryRun?: boolean },
): Promise<void> {
  try {
    const res = await scribeSupersede(oldNote, newNote, await ctx(), {
      force: opts.force,
      date: opts.date,
      dryRun: opts.dryRun,
    });
    log.success(
      `${opts.dryRun ? 'would supersede' : 'superseded'} ${res.oldStem} → ${res.newStem}`,
    );
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

export async function scribeDeleteCmd(
  notePath: string,
  opts: { hard?: boolean; date?: string; dryRun?: boolean },
): Promise<void> {
  try {
    const res = await scribeDelete(notePath, await ctx(), {
      hard: opts.hard,
      date: opts.date,
      dryRun: opts.dryRun,
    });
    if (opts.hard) log.success(`${opts.dryRun ? 'would hard-delete' : 'hard-deleted'} ${res.path}`);
    else
      log.success(
        `${opts.dryRun ? 'would soft-delete' : 'soft-deleted'} ${res.path}${res.to ? ` → ${res.to}` : ''}`,
      );
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

export async function scribeArchiveCmd(
  notePath: string,
  opts: { date?: string; dryRun?: boolean },
): Promise<void> {
  try {
    const res = await scribeArchive(notePath, await ctx(), {
      date: opts.date,
      dryRun: opts.dryRun,
    });
    log.success(`${opts.dryRun ? 'would archive' : 'archived'} ${res.path} → ${res.to}`);
    if (res.backlinksRewritten > 0) {
      log.info(
        `${opts.dryRun ? 'would rewrite' : 'rewrote'} ${res.backlinksRewritten} wikilink(s) across ${res.filesTouched.length} file(s)`,
      );
    }
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

export async function scribeListCmd(opts: { project?: string; kind?: string }): Promise<void> {
  try {
    const entries = await scribeList(await ctx(), {
      project: opts.project,
      kind: opts.kind ? assertKind(opts.kind) : undefined,
    });
    if (entries.length === 0) {
      log.info('no notes match');
      return;
    }
    for (const e of entries) {
      log.info(
        `  ${e.relPath}${e.title ? ` - ${e.title}` : ''}${e.project ? ` [${e.project}]` : ''}${e.status && e.status !== 'active' ? ` (${e.status})` : ''}`,
      );
    }
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

export async function scribeRenameCmd(
  from: string,
  to: string,
  opts: { date?: string; dryRun?: boolean },
): Promise<void> {
  try {
    const res = await scribeRename(from, to, await ctx(), {
      date: opts.date,
      dryRun: opts.dryRun,
    });
    const verb = opts.dryRun ? 'would rename' : 'renamed';
    log.success(
      `${verb} ${res.from} → ${res.to} (${res.backlinksRewritten} backlink${res.backlinksRewritten === 1 ? '' : 's'} in ${res.filesTouched.length} file${res.filesTouched.length === 1 ? '' : 's'})`,
    );
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

export async function scribeShowCmd(notePath: string): Promise<void> {
  try {
    const opts = await ctx();
    const content = await scribeShow(notePath, opts);
    process.stdout.write(content);
    await markOpenedAfterTap(relative(opts.vaultRoot, resolveNotePath(notePath, opts.vaultRoot)));
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

export async function scribeBackfillTypeCmd(opts: {
  dryRun?: boolean;
  fromFolder?: boolean;
}): Promise<void> {
  try {
    const res = await scribeBackfillType(await ctx(), {
      dryRun: opts.dryRun,
      fromFolder: opts.fromFolder,
    });
    if (opts.dryRun) {
      const inferred = new Map(res.inferred.map((i) => [i.path, i.kind]));
      for (const path of res.changed) {
        const kind = inferred.get(path);
        log.info(`  ${path}${kind ? `  (kind from folder: ${kind})` : ''}`);
      }
    }
    log.success(`${opts.dryRun ? 'would add' : 'added'} type: to ${res.changed.length} note(s)`);
    if (res.inferred.length > 0) {
      log.info(`  ${res.inferred.length} of them also get kind: from their folder`);
    }
    if (res.skipped.length > 0) {
      log.warn(`  skipped ${res.skipped.length} note(s) with no kind: that could not be typed:`);
      for (const path of res.skipped) log.warn(`    ${path}`);
    }
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}
