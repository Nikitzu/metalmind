import { homedir } from 'node:os';
import { join } from 'node:path';
import type { MetalmindHost } from '../../config.js';

export const DEFAULT_GROK_DIR = process.env.GROK_HOME ?? join(homedir(), '.grok');

export const GROK_READS_CLAUDE_FILES = "Grok reads metalmind from Claude Code's files";

export function grokReadsClaudeFiles(hosts: MetalmindHost[]): boolean {
  return hosts.includes('grok') && hosts.includes('claude');
}

export function recallCommand(flavor: 'scadrial' | 'classic'): string {
  return flavor === 'scadrial' ? 'metalmind tap copper' : 'metalmind recall';
}
