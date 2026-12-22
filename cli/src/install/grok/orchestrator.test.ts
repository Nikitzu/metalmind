import { existsSync, mkdtempSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { grokReadsClaudeFiles, installGrok, uninstallGrok } from './orchestrator.js';

describe('grokReadsClaudeFiles', () => {
  it('is true only when grok and claude are both chosen', () => {
    expect(grokReadsClaudeFiles(['grok', 'claude'])).toBe(true);
    expect(grokReadsClaudeFiles(['grok'])).toBe(false);
    expect(grokReadsClaudeFiles(['claude'])).toBe(false);
  });
});

describe('installGrok', () => {
  it('writes the rules file and skills when grok is the only chosen host', async () => {
    const grokDir = mkdtempSync(join(tmpdir(), 'mm-grok-'));
    const result = await installGrok({
      vaultPath: '/tmp/v',
      flavor: 'scadrial',
      grokDir,
      hosts: ['grok'],
    });
    expect(result.skipped).toBe(false);
    const rules = await readFile(join(grokDir, 'rules', 'metalmind.md'), 'utf8');
    expect(rules).toContain('<!-- metalmind:managed:begin -->');
    expect(rules).toContain('metalmind tap copper');
    expect(existsSync(join(grokDir, 'skills', 'metalmind-recall', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(grokDir, 'skills', 'writing-vault-notes', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(grokDir, 'skills', 'save', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(grokDir, 'skills', 'metalmind-cli', 'SKILL.md'))).toBe(true);
    const cliSkill = await readFile(join(grokDir, 'skills', 'metalmind-cli', 'SKILL.md'), 'utf8');
    expect(cliSkill).not.toContain('model: sonnet');
  });

  it('does not write Grok files when Claude is also a chosen host', async () => {
    const grokDir = mkdtempSync(join(tmpdir(), 'mm-grok-'));
    await mkdir(join(grokDir, 'rules'), { recursive: true });
    await writeFile(join(grokDir, 'rules', 'metalmind.md'), 'stale\n', 'utf8');
    await mkdir(join(grokDir, 'skills', 'save'), { recursive: true });
    await writeFile(join(grokDir, 'config.toml'), 'keep = true\n', 'utf8');
    const result = await installGrok({
      vaultPath: '/tmp/v',
      flavor: 'classic',
      grokDir,
      hosts: ['claude', 'grok'],
    });
    expect(result.skipped).toBe(true);
    expect(existsSync(join(grokDir, 'rules', 'metalmind.md'))).toBe(false);
    expect(existsSync(join(grokDir, 'skills', 'save'))).toBe(false);
    expect(await readFile(join(grokDir, 'config.toml'), 'utf8')).toBe('keep = true\n');
  });

  it('writes Grok files again when Claude is no longer a chosen host', async () => {
    const grokDir = mkdtempSync(join(tmpdir(), 'mm-grok-'));
    await installGrok({
      vaultPath: '/tmp/v',
      flavor: 'classic',
      grokDir,
      hosts: ['claude', 'grok'],
    });
    expect(existsSync(join(grokDir, 'rules', 'metalmind.md'))).toBe(false);
    const result = await installGrok({
      vaultPath: '/tmp/v',
      flavor: 'classic',
      grokDir,
      hosts: ['grok'],
    });
    expect(result.skipped).toBe(false);
    expect(existsSync(join(grokDir, 'rules', 'metalmind.md'))).toBe(true);
    expect(existsSync(join(grokDir, 'skills', 'metalmind-recall', 'SKILL.md'))).toBe(true);
  });
});

describe('uninstallGrok', () => {
  it('removes the rules file and named skill folders and leaves other Grok files', async () => {
    const grokDir = mkdtempSync(join(tmpdir(), 'mm-grok-'));
    await installGrok({
      vaultPath: '/tmp/v',
      flavor: 'classic',
      grokDir,
      hosts: ['grok'],
    });
    await mkdir(join(grokDir, 'hooks'), { recursive: true });
    await writeFile(join(grokDir, 'hooks', 'user.json'), '{}\n', 'utf8');
    await writeFile(join(grokDir, 'config.toml'), 'keep = true\n', 'utf8');
    await mkdir(join(grokDir, 'skills', 'user-skill'), { recursive: true });
    await writeFile(join(grokDir, 'skills', 'user-skill', 'SKILL.md'), 'mine\n', 'utf8');

    const removed = await uninstallGrok({ grokDir });
    expect(removed.rules).toBe(true);
    expect(removed.skills).toContain('metalmind-recall');
    expect(existsSync(join(grokDir, 'rules', 'metalmind.md'))).toBe(false);
    expect(existsSync(join(grokDir, 'skills', 'save'))).toBe(false);
    expect(existsSync(join(grokDir, 'hooks', 'user.json'))).toBe(true);
    expect(await readFile(join(grokDir, 'config.toml'), 'utf8')).toBe('keep = true\n');
    expect(existsSync(join(grokDir, 'skills', 'user-skill', 'SKILL.md'))).toBe(true);
  });
});
