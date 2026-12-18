import { describe, expect, it } from 'vitest';
import { findVersionClaimDrift, latestChangelogVersion } from './release-check.js';

describe('findVersionClaimDrift', () => {
  it('returns no drift when every claim matches the package version', () => {
    const text = 'Published on npm · current release `v0.10.1`.';
    expect(findVersionClaimDrift(text, '0.10.1')).toEqual([]);
  });

  it('flags a stale current-release claim', () => {
    const text = 'Published on npm · current release `v0.8.0`.';
    expect(findVersionClaimDrift(text, '0.10.1')).toEqual(['v0.8.0']);
  });

  it('flags every stale claim in a document with several', () => {
    const text = 'current release `v0.8.0` ... elsewhere current release `v0.9.0`';
    expect(findVersionClaimDrift(text, '0.10.1')).toEqual(['v0.8.0', 'v0.9.0']);
  });

  it("flags the roadmap's bold Current release line when stale", () => {
    const text = '> **Last updated:** 2026-12-11 · **Current release:** v1.1.0';
    expect(findVersionClaimDrift(text, '1.4.0')).toEqual(['v1.1.0']);
    expect(findVersionClaimDrift(text, '1.1.0')).toEqual([]);
  });

  it('ignores version strings that are not current-release claims', () => {
    const text = 'shipped in v0.5.0, hardened in `v0.8.2`, current release `v0.10.1`';
    expect(findVersionClaimDrift(text, '0.10.1')).toEqual([]);
  });
});

describe('latestChangelogVersion', () => {
  it('reads the first released heading, skipping Unreleased', () => {
    const text = '# Changelog\n\n## Unreleased\n\n## 1.4.0 - 2026-12-17\n\n## 1.3.1 - 2026-12-14\n';
    expect(latestChangelogVersion(text)).toBe('1.4.0');
  });

  it('is null without a released heading', () => {
    expect(latestChangelogVersion('# Changelog\n\n## Unreleased\n')).toBeNull();
  });
});
