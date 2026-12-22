import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { MetalmindHost } from '../config.js';

export type { MetalmindHost } from '../config.js';

export interface HostsDetectionResult {
  claude: boolean;
  codex: boolean;
  cursor: boolean;
  antigravity: boolean;
  grok: boolean;
  'claude-desktop': boolean;
}

export interface DetectHostsOptions {
  /** Override $HOME for testing. Defaults to os.homedir(). */
  home?: string;
  /** Override Grok home for testing. Defaults to GROK_HOME or <home>/.grok. */
  grokHome?: string;
}

export const HOST_DIRS: Record<MetalmindHost, string> = {
  claude: '.claude',
  codex: '.codex',
  cursor: '.cursor',
  antigravity: '.gemini',
  grok: '.grok',
  'claude-desktop': join('Library', 'Application Support', 'Claude'),
};

export function detectHosts(opts: DetectHostsOptions = {}): HostsDetectionResult {
  const home = opts.home ?? homedir();
  const grokDir =
    opts.grokHome ??
    (opts.home
      ? join(opts.home, HOST_DIRS.grok)
      : (process.env.GROK_HOME ?? join(home, HOST_DIRS.grok)));
  return {
    claude: existsSync(join(home, HOST_DIRS.claude)),
    codex: existsSync(join(home, HOST_DIRS.codex)),
    cursor: existsSync(join(home, HOST_DIRS.cursor)),
    antigravity:
      existsSync(join(home, HOST_DIRS.antigravity, 'antigravity')) ||
      existsSync(join(home, HOST_DIRS.antigravity, 'antigravity-cli')),
    grok: existsSync(grokDir),
    'claude-desktop': existsSync(join(home, HOST_DIRS['claude-desktop'])),
  };
}

/** Convert detection result to an ordered list of detected hosts. */
export function detectedAsList(detection: HostsDetectionResult): MetalmindHost[] {
  const out: MetalmindHost[] = [];
  if (detection.claude) out.push('claude');
  if (detection.codex) out.push('codex');
  if (detection.cursor) out.push('cursor');
  if (detection.antigravity) out.push('antigravity');
  if (detection.grok) out.push('grok');
  if (detection['claude-desktop']) out.push('claude-desktop');
  return out;
}

export function parseHostFlag(value: string | undefined): MetalmindHost[] | undefined {
  if (value === undefined) return undefined;
  switch (value) {
    case 'claude':
      return ['claude'];
    case 'codex':
      return ['codex'];
    case 'cursor':
      return ['cursor'];
    case 'antigravity':
      return ['antigravity'];
    case 'grok':
      return ['grok'];
    case 'claude-desktop':
      return ['claude-desktop'];
    case 'both':
      return ['claude', 'codex'];
    case 'all':
      return ['claude', 'codex', 'cursor', 'antigravity', 'grok'];
    default:
      throw new Error(
        `--host must be "claude", "codex", "cursor", "antigravity", "grok", "claude-desktop", "both", or "all"; got "${value}"`,
      );
  }
}
