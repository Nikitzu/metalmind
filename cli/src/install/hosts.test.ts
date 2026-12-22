import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectedAsList, detectHosts, parseHostFlag } from './hosts.js';

describe('detectHosts', () => {
  let tmpHome: string;

  beforeEach(async () => {
    tmpHome = await mkdtemp(join(tmpdir(), 'mm-hosts-'));
  });

  afterEach(async () => {
    await rm(tmpHome, { recursive: true, force: true });
  });

  it('returns all false on empty home', () => {
    expect(detectHosts({ home: tmpHome })).toEqual({
      claude: false,
      codex: false,
      cursor: false,
      antigravity: false,
      grok: false,
      'claude-desktop': false,
    });
  });

  it('detects claude only', async () => {
    await mkdir(join(tmpHome, '.claude'), { recursive: true });
    expect(detectHosts({ home: tmpHome })).toEqual({
      claude: true,
      codex: false,
      cursor: false,
      antigravity: false,
      grok: false,
      'claude-desktop': false,
    });
  });

  it('detects codex only', async () => {
    await mkdir(join(tmpHome, '.codex'), { recursive: true });
    expect(detectHosts({ home: tmpHome })).toEqual({
      claude: false,
      codex: true,
      cursor: false,
      antigravity: false,
      grok: false,
      'claude-desktop': false,
    });
  });

  it('detects cursor only', async () => {
    await mkdir(join(tmpHome, '.cursor'), { recursive: true });
    expect(detectHosts({ home: tmpHome })).toEqual({
      claude: false,
      codex: false,
      cursor: true,
      antigravity: false,
      grok: false,
      'claude-desktop': false,
    });
  });

  it('detects antigravity from ~/.gemini/antigravity, not from a bare ~/.gemini', async () => {
    await mkdir(join(tmpHome, '.gemini'), { recursive: true });
    expect(detectHosts({ home: tmpHome }).antigravity).toBe(false);
    await mkdir(join(tmpHome, '.gemini', 'antigravity'), { recursive: true });
    expect(detectHosts({ home: tmpHome }).antigravity).toBe(true);
    expect(detectedAsList(detectHosts({ home: tmpHome }))).toEqual(['antigravity']);
  });

  it('detects antigravity from ~/.gemini/antigravity-cli alone', async () => {
    await mkdir(join(tmpHome, '.gemini', 'antigravity-cli'), { recursive: true });
    expect(detectHosts({ home: tmpHome }).antigravity).toBe(true);
    expect(detectedAsList(detectHosts({ home: tmpHome }))).toEqual(['antigravity']);
  });

  it('detects Claude Desktop from ~/Library/Application Support/Claude', async () => {
    await mkdir(join(tmpHome, 'Library', 'Application Support', 'Claude'), { recursive: true });
    expect(detectedAsList(detectHosts({ home: tmpHome }))).toEqual(['claude-desktop']);
  });

  it('detects all three', async () => {
    await mkdir(join(tmpHome, '.claude'), { recursive: true });
    await mkdir(join(tmpHome, '.codex'), { recursive: true });
    await mkdir(join(tmpHome, '.cursor'), { recursive: true });
    expect(detectHosts({ home: tmpHome })).toEqual({
      claude: true,
      codex: true,
      cursor: true,
      antigravity: false,
      grok: false,
      'claude-desktop': false,
    });
  });

  it('detects grok from ~/.grok', async () => {
    await mkdir(join(tmpHome, '.grok'), { recursive: true });
    expect(detectHosts({ home: tmpHome }).grok).toBe(true);
    expect(detectedAsList(detectHosts({ home: tmpHome }))).toEqual(['grok']);
  });

  it('detects grok from a GROK_HOME override', async () => {
    const grokHome = join(tmpHome, 'custom-grok');
    await mkdir(grokHome, { recursive: true });
    expect(detectHosts({ home: tmpHome }).grok).toBe(false);
    expect(detectHosts({ home: tmpHome, grokHome }).grok).toBe(true);
  });
});

describe('detectedAsList', () => {
  it('preserves claude-then-codex-then-cursor ordering', () => {
    expect(
      detectedAsList({
        claude: true,
        codex: true,
        cursor: true,
        antigravity: false,
        grok: false,
        'claude-desktop': false,
      }),
    ).toEqual(['claude', 'codex', 'cursor']);
    expect(
      detectedAsList({
        claude: false,
        codex: true,
        cursor: false,
        antigravity: false,
        grok: false,
        'claude-desktop': false,
      }),
    ).toEqual(['codex']);
    expect(
      detectedAsList({
        claude: true,
        codex: false,
        cursor: true,
        antigravity: false,
        grok: false,
        'claude-desktop': false,
      }),
    ).toEqual(['claude', 'cursor']);
    expect(
      detectedAsList({
        claude: false,
        codex: false,
        cursor: false,
        antigravity: false,
        grok: false,
        'claude-desktop': false,
      }),
    ).toEqual([]);
  });
});

describe('parseHostFlag', () => {
  it('accepts grok', () => {
    expect(parseHostFlag('grok')).toEqual(['grok']);
  });

  it('includes grok in all', () => {
    expect(parseHostFlag('all')).toEqual(['claude', 'codex', 'cursor', 'antigravity', 'grok']);
  });
});
