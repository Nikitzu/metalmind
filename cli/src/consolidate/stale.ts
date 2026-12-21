import { existsSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { type ForgeGroups, verifyCodeRefs } from '../coderefs/coderefs.js';
import type { LiveNote } from './scan.js';

export interface StaleFinding {
  note: string;
  evidence: string[];
}

const BACKTICK = /`([^`\n]+)`/g;
const MD_LINK = /\[[^\]]*\]\(([^)]+)\)/g;
const FILEISH = /[A-Za-z0-9._/-]+\.[A-Za-z0-9]+/;
const EVIDENCE_CAP = 5;

function citedPaths(body: string): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(BACKTICK)) {
    const v = (m[1] ?? '').trim();
    if (isCitedPath(v)) out.add(v);
  }
  for (const m of body.matchAll(MD_LINK)) {
    const v = (m[1] ?? '').trim();
    if (isCitedPath(v) && !v.startsWith('http')) out.add(v);
  }
  return [...out];
}

function isCitedPath(v: string): boolean {
  if (!FILEISH.test(v)) return false;
  if (/\s/.test(v) || v.includes(' --') || v.includes('...')) return false;
  return true;
}

function checkedOutRepos(groups: ForgeGroups): Map<string, string> {
  const map = new Map<string, string>();
  for (const name of Object.keys(groups).sort()) {
    for (const path of groups[name]?.repos ?? []) {
      if (!existsSync(path)) continue;
      const base = basename(path);
      if (!map.has(base)) map.set(base, path);
    }
  }
  return map;
}

function citedFilePath(cited: string): string {
  return cited.replace(/:\d+(?:-\d+)?$/, '').replace(/@[A-Za-z0-9._/-]+$/, '');
}

function missingCitedFile(cited: string, repos: Map<string, string>): string | null {
  const path = citedFilePath(cited);
  if (isAbsolute(path)) {
    const roots = [...repos.values()].filter((root) => {
      const rel = relative(resolve(root), resolve(path));
      return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
    });
    if (roots.length !== 1) return null;
    const root = roots[0];
    if (!root) return null;
    return existsSync(path) ? null : cited;
  }
  const parts = path.split('/');
  const head = parts[0] ?? '';
  const repoPath = repos.get(head);
  if (!repoPath || parts.length < 2) return null;
  const rel = parts.slice(1).join('/');
  if (!rel || rel.includes('..')) return null;
  return existsSync(join(repoPath, rel)) ? null : cited;
}

function capEvidence(evidence: string[]): string[] {
  if (evidence.length <= EVIDENCE_CAP) return evidence;
  return [...evidence.slice(0, EVIDENCE_CAP), `and ${evidence.length - EVIDENCE_CAP} more`];
}

export async function findStale(notes: LiveNote[], groups: ForgeGroups): Promise<StaleFinding[]> {
  const repos = checkedOutRepos(groups);
  const findings: StaleFinding[] = [];
  for (const note of notes) {
    if (note.status === 'superseded' || note.status === 'archived') continue;
    const evidence: string[] = [];
    if (note.code.length > 0) {
      const results = await verifyCodeRefs(note.code, groups);
      for (const r of results) {
        if (r.status === 'missing') evidence.push(`code ref missing: ${r.ref}`);
      }
    }
    for (const cited of citedPaths(note.body)) {
      const missing = missingCitedFile(cited, repos);
      if (missing) evidence.push(`cited file missing: ${missing}`);
    }
    if (evidence.length > 0) findings.push({ note: note.relPath, evidence: capEvidence(evidence) });
  }
  return findings;
}
