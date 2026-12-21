import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const readConfig = vi.hoisted(() => vi.fn());

vi.mock('../config.js', () => ({ readConfig }));
vi.mock('@clack/prompts', () => ({
  log: { error: vi.fn(), info: vi.fn() },
}));

const config = () => ({
  vaultPath: '/tmp/vault',
  verbose: false,
  judge: { enabled: false, model: 'jev-1.13.0', logContent: false },
  recall: { defaultTier: 'fast' as const, httpEndpoint: null },
  forge: { groups: {} },
});

describe('tap --as-of', () => {
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    readConfig.mockReset();
    readConfig.mockResolvedValue(config());
    process.exitCode = undefined;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  it('forwards a valid --as-of date on POST /search', async () => {
    const fetchMock = vi.fn(async (url: unknown, _init?: RequestInit) => {
      if (String(url).endsWith('/health')) {
        return new Response(JSON.stringify({ version: '1.2.0' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          hits: [{ file: 'notes/a.md', heading: '(root)', score: 0.9, text: 'then' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { tap } = await import('./tap.js');
    await tap('plan', { asOf: '2026-04-22' });

    const searchCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/search'));
    expect(JSON.parse(String(searchCall?.[1]?.body)).as_of).toBe('2026-04-22');
    expect(process.exitCode).toBeUndefined();
  });

  it('exits non-zero and sends nothing when --as-of is not a real calendar day', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const { log } = await import('@clack/prompts');

    const { tap } = await import('./tap.js');
    await tap('plan', { asOf: '2026-02-30' });

    expect(process.exitCode).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('YYYY-MM-DD'));
  });

  it('exits non-zero and sends nothing when --as-of is combined with --expand', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { tap } = await import('./tap.js');
    await tap('plan', { asOf: '2026-04-22', expand: true });

    expect(process.exitCode).toBe(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts a future --as-of date', async () => {
    const fetchMock = vi.fn(async (url: unknown, _init?: RequestInit) => {
      if (String(url).endsWith('/health')) {
        return new Response(JSON.stringify({ version: '1.2.0' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ hits: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { tap } = await import('./tap.js');
    await tap('plan', { asOf: '2099-01-01' });

    const searchCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/search'));
    expect(JSON.parse(String(searchCall?.[1]?.body)).as_of).toBe('2099-01-01');
    expect(process.exitCode).toBeUndefined();
  });
});
