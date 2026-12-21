import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { frontmatterList, frontmatterString, parseFrontmatter } from '../scribe/frontmatter.js';
import { kindFromFolder } from '../scribe/scribe.js';

const WIKILINK = /\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g;
const SKIP_TOP = new Set(['Archive', 'Daily', 'node_modules']);
const PAIR_SKIP_TOP = new Set(['Archive', 'Daily', 'Personal', 'node_modules']);
const PAIR_SKIP_FILES = new Set(['CLAUDE.md', 'AGENTS.md']);

export interface LiveNote {
  relPath: string;
  stem: string;
  title: string;
  status: string | null;
  created: string | null;
  updated: string | null;
  kind: string | null;
  body: string;
  raw: string;
  links: string[];
  supersededBy: string | null;
  supersedes: string | null;
  code: string[];
  mtimeMs: number;
}

export type GapKind = 'dangling' | 'one-way' | 'missing-successor' | 'cycle';

export interface Gap {
  kind: GapKind;
  note: string;
  other?: string;
  evidence: string[];
}

export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function dateField(fm: Record<string, unknown>, key: string): string | null {
  const v = fm[key];
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return frontmatterString(fm, key);
}

function parseLinks(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(WIKILINK)) {
    const stem = (m[1] ?? '').trim().split('/').pop() ?? '';
    if (stem) out.push(stem);
  }
  return out;
}

async function walkNotes(
  vaultRoot: string,
  opts: { includeArchive: boolean },
): Promise<LiveNote[]> {
  const out: LiveNote[] = [];
  const walk = async (dir: string): Promise<void> => {
    let items: import('node:fs').Dirent[];
    try {
      items = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (item.name.startsWith('.')) continue;
      const abs = join(dir, item.name);
      if (item.isDirectory()) {
        const rel = relative(vaultRoot, abs);
        const top = rel.split('/')[0] ?? '';
        if (!opts.includeArchive && SKIP_TOP.has(top)) continue;
        if (opts.includeArchive && (top === 'Daily' || item.name === 'node_modules')) continue;
        await walk(abs);
        continue;
      }
      if (!item.isFile() || !item.name.endsWith('.md')) continue;
      const raw = await readFile(abs, 'utf8').catch(() => '');
      const { fm, bodyStart } = parseFrontmatter(raw);
      const st = await stat(abs).catch(() => null);
      const relPath = relative(vaultRoot, abs);
      out.push({
        relPath,
        stem: basename(item.name, '.md'),
        title: frontmatterString(fm, 'title') ?? basename(item.name, '.md'),
        status: frontmatterString(fm, 'status'),
        created: dateField(fm, 'created'),
        updated: dateField(fm, 'updated'),
        kind: frontmatterString(fm, 'kind'),
        body: raw.slice(bodyStart),
        raw,
        links: parseLinks(raw),
        supersededBy: frontmatterString(fm, 'superseded_by'),
        supersedes: frontmatterString(fm, 'supersedes'),
        code: frontmatterList(fm, 'code'),
        mtimeMs: st?.mtimeMs ?? 0,
      });
    }
  };
  await walk(vaultRoot);
  return out;
}

export async function scanVault(vaultRoot: string): Promise<LiveNote[]> {
  return walkNotes(vaultRoot, { includeArchive: false });
}

export async function vaultStems(vaultRoot: string): Promise<Set<string>> {
  const notes = await walkNotes(vaultRoot, { includeArchive: true });
  return new Set(notes.map((n) => n.stem));
}

export function pairable(notes: LiveNote[]): LiveNote[] {
  return notes.filter((n) => n.status !== 'superseded' && n.status !== 'archived');
}

export function pairingKind(note: LiveNote): string | null {
  if (note.kind) return note.kind.toLowerCase();
  return kindFromFolder(note.relPath);
}

export function pairingNotes(notes: LiveNote[]): LiveNote[] {
  return pairable(notes).filter((n) => {
    const top = n.relPath.split('/')[0] ?? '';
    if (PAIR_SKIP_TOP.has(top)) return false;
    if (n.relPath.startsWith('Work/MOCs/')) return false;
    if (PAIR_SKIP_FILES.has(n.relPath)) return false;
    const kind = pairingKind(n);
    return kind !== null && kind !== 'moc' && kind !== 'personal' && kind !== 'daily';
  });
}

export function samePairKind(a: LiveNote, b: LiveNote): boolean {
  const ka = pairingKind(a);
  const kb = pairingKind(b);
  return ka !== null && ka === kb;
}

export function titlePairs(notes: LiveNote[]): Array<{ a: LiveNote; b: LiveNote; title: string }> {
  const live = pairingNotes(notes);
  const byTitle = new Map<string, LiveNote[]>();
  for (const n of live) {
    const key = normalizeTitle(n.title);
    if (!key) continue;
    const list = byTitle.get(key) ?? [];
    list.push(n);
    byTitle.set(key, list);
  }
  const pairs: Array<{ a: LiveNote; b: LiveNote; title: string }> = [];
  for (const [title, group] of byTitle) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i];
        const b = group[j];
        if (a && b && samePairKind(a, b)) pairs.push({ a, b, title });
      }
    }
  }
  return pairs;
}

export function backlinkCounts(notes: LiveNote[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const n of notes) {
    for (const stem of n.links) counts.set(stem, (counts.get(stem) ?? 0) + 1);
  }
  return counts;
}

export function pickSurvivor(a: LiveNote, b: LiveNote, backlinks: Map<string, number>): LiveNote {
  const au = a.updated ?? '';
  const bu = b.updated ?? '';
  if (au !== bu) return au > bu ? a : b;
  const ac = a.created ?? '';
  const bc = b.created ?? '';
  if (ac !== bc) return ac > bc ? a : b;
  const ab = backlinks.get(a.stem) ?? 0;
  const bb = backlinks.get(b.stem) ?? 0;
  if (ab !== bb) return ab > bb ? a : b;
  return a.relPath < b.relPath ? a : b;
}

export function supersedeGaps(notes: LiveNote[], stems: Set<string>): Gap[] {
  const byStem = new Map(notes.map((n) => [n.stem, n]));
  const gaps: Gap[] = [];
  const seenCycle = new Set<string>();

  for (const n of notes) {
    if (n.supersededBy) {
      if (!stems.has(n.supersededBy)) {
        gaps.push({
          kind: 'dangling',
          note: n.relPath,
          evidence: [`superseded_by '${n.supersededBy}' does not resolve`],
        });
      }
    } else if (n.status === 'superseded') {
      gaps.push({
        kind: 'missing-successor',
        note: n.relPath,
        evidence: ['status superseded with no successor stem'],
      });
    }
    if (n.supersedes) {
      const target = byStem.get(n.supersedes);
      if (target && target.supersededBy !== n.stem) {
        gaps.push({
          kind: 'one-way',
          note: n.relPath,
          other: target.relPath,
          evidence: [
            `${n.stem} claims to supersede '${n.supersedes}', but that note points at '${target.supersededBy ?? 'nothing'}'`,
          ],
        });
      }
    }
  }

  for (const start of notes) {
    if (!start.supersededBy) continue;
    const path: string[] = [start.stem];
    let cur = byStem.get(start.supersededBy);
    while (cur?.supersededBy) {
      if (path.includes(cur.stem)) {
        const key = [...path].sort().join('|');
        if (!seenCycle.has(key)) {
          seenCycle.add(key);
          gaps.push({
            kind: 'cycle',
            note: start.relPath,
            evidence: [`supersede cycle through '${cur.stem}'`],
          });
        }
        break;
      }
      path.push(cur.stem);
      cur = byStem.get(cur.supersededBy);
    }
  }
  return gaps;
}
