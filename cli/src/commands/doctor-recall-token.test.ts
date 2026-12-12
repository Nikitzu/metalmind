import { afterEach, describe, expect, it, vi } from 'vitest';

const readConfig = vi.hoisted(() => vi.fn());
const writeConfig = vi.hoisted(() => vi.fn(async () => {}));
const installWatcher = vi.hoisted(() => vi.fn(async () => ({})));

vi.mock('../config.js', async (orig) => ({
  ...(await orig<typeof import('../config.js')>()),
  readConfig,
  writeConfig,
}));
vi.mock('../install/watcher.js', async (orig) => ({
  ...(await orig<typeof import('../install/watcher.js')>()),
  installWatcher,
}));
vi.mock('../install/vault-rag.js', async (orig) => ({
  ...(await orig<typeof import('../install/vault-rag.js')>()),
  resolveWatcherBinPath: async () => '/w',
}));

const config = () => ({ vaultPath: '/v', recall: { defaultTier: 'fast', logQueries: false } });

describe('doctor --recall-token', () => {
  afterEach(() => {
    vi.clearAllMocks();
    process.exitCode = undefined;
  });

  it('on records the setting and rewrites the unit with it, restarting the watcher', async () => {
    readConfig.mockResolvedValueOnce(config());
    const { doctor } = await import('./doctor.js');

    await doctor('doctor', { recallToken: 'on' });

    expect(writeConfig).toHaveBeenCalledWith(
      expect.objectContaining({ recall: expect.objectContaining({ requireToken: true }) }),
    );
    expect(installWatcher).toHaveBeenCalledWith(
      expect.objectContaining({ vaultPath: '/v', requireToken: true, forceRestart: true }),
    );
  });

  it('off records false and rewrites the unit without enforcement', async () => {
    readConfig.mockResolvedValueOnce(config());
    const { doctor } = await import('./doctor.js');

    await doctor('doctor', { recallToken: 'off' });

    expect(writeConfig).toHaveBeenCalledWith(
      expect.objectContaining({ recall: expect.objectContaining({ requireToken: false }) }),
    );
    expect(installWatcher).toHaveBeenCalledWith(expect.objectContaining({ requireToken: false }));
  });

  it('without a config it errors and touches nothing', async () => {
    readConfig.mockResolvedValueOnce(null);
    const { doctor } = await import('./doctor.js');

    await doctor('doctor', { recallToken: 'on' });

    expect(process.exitCode).toBe(1);
    expect(installWatcher).not.toHaveBeenCalled();
  });
});
