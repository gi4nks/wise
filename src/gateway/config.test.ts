import { mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const order: string[] = (globalThis as { __wiseWriteOrder?: string[] }).__wiseWriteOrder ??= [];
  return {
    ...actual,
    open: ((...args: Parameters<typeof actual.open>) => actual.open(...args).then((handle) => {
      const originalSync = handle.sync.bind(handle);
      handle.sync = (async () => {
        const info = await handle.stat();
        order.push(info.isDirectory() ? 'sync:dir' : 'sync:file');
        return originalSync();
      }) as typeof handle.sync;
      return handle;
    })) as typeof actual.open,
    rename: ((...args: Parameters<typeof actual.rename>) => {
      order.push('rename');
      return actual.rename(...args);
    }) as typeof actual.rename,
  };
});
import {
  appCanUseRoute,
  appRoutes,
  createAppToken,
  hasAppToken,
  hashAppToken,
  indexAppTokens,
  loadWiseConfigSnapshot,
  readWiseConfig,
  sameWiseConfigStat,
  statWiseConfig,
  validateBaseURL,
  validateRouteId,
  WiseConfigError,
  writeWiseConfig,
} from './config.js';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe('Wise gateway config', () => {
  it('writes restrictive config containing only app-token digests and route metadata', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'wise-config-'));
    directories.push(directory);
    const path = join(directory, 'config', 'gateway.json');
    const token = createAppToken();
    const config = {
      version: 2 as const,
      routes: { writing: { provider: 'openrouter', model: 'vendor/model', baseURL: 'https://api.example/v1', credentialAccount: 'primary' } },
      appTokens: { homo: { hash: hashAppToken(token), routes: ['writing'] } },
    };

    await writeWiseConfig(config, path);

    expect(await readWiseConfig(path)).toEqual(config);
    expect(await readFile(path, 'utf8')).not.toContain(token);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(join(directory, 'config'))).mode & 0o777).toBe(0o700);
    expect(hasAppToken(config, token)).toBe(true);
    expect(hasAppToken(config, 'wrong-token')).toBe(false);
  });

  it('validates route identifiers and rejects embedded URL credentials', () => {
    expect(validateRouteId('writing.default')).toBe('writing.default');
    expect(() => validateRouteId('../provider')).toThrow();
    expect(validateBaseURL('https://api.example/v1')).toBe('https://api.example/v1');
    expect(() => validateBaseURL('https://user:pass@api.example/v1')).toThrow();
  });

  it('deep-validates gateway.json v2 and fails closed on malformed config', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'wise-config-'));
    directories.push(directory);
    const path = join(directory, 'gateway.json');
    const token = createAppToken();
    const valid = {
      version: 2,
      routes: {
        writing: {
          provider: 'openrouter',
          model: 'vendor/model',
          baseURL: 'https://api.example/v1',
          credentialAccount: 'primary',
          requiresCredential: false,
          egress: { httpsOnly: true, allowLoopback: false, allowedHosts: ['api.example'] },
        },
      },
      appTokens: { homo: { hash: hashAppToken(token), routes: ['writing'] } },
    };

    await writeFile(path, JSON.stringify(valid));
    expect(await readWiseConfig(path)).toEqual(valid);

    const invalid: Array<[string, unknown]> = [
      ['wrong version', { ...valid, version: 1 }],
      ['missing provider', { ...valid, routes: { writing: { ...valid.routes.writing, provider: undefined } } }],
      ['embedded URL credentials', { ...valid, routes: { writing: { ...valid.routes.writing, baseURL: 'https://user:pass@api.example/v1' } } }],
      ['invalid hash', { ...valid, appTokens: { homo: { hash: 'not-a-sha256', routes: ['writing'] } } }],
      ['invalid allow-list route ID', { ...valid, appTokens: { homo: { hash: hashAppToken(token), routes: ['../provider'] } } }],
      ['unknown top-level key', { ...valid, extra: true }],
      ['unknown route key', { ...valid, routes: { writing: { ...valid.routes.writing, apiKey: 'secret' } } }],
      ['malformed egress policy', { ...valid, routes: { writing: { ...valid.routes.writing, egress: { allowPrivateHosts: 'yes' } } } }],
    ];
    for (const [label, value] of invalid) {
      await writeFile(path, JSON.stringify(value));
      await expect(loadWiseConfigSnapshot(path), label).rejects.toBeInstanceOf(WiseConfigError);
      await expect(readWiseConfig(path), label).rejects.toBeInstanceOf(WiseConfigError);
    }

    await writeFile(path, '{not json');
    await expect(loadWiseConfigSnapshot(path)).rejects.toThrow(/invalid JSON/);
  });

  it('produces immutable snapshots with stat signatures and O(1) token index', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'wise-config-'));
    directories.push(directory);
    const path = join(directory, 'gateway.json');

    expect(await statWiseConfig(path)).toBeNull();
    const empty = await loadWiseConfigSnapshot(path);
    expect(empty.config).toEqual({ version: 2, routes: {}, appTokens: {} });
    expect(empty.stat).toBeNull();
    expect(empty.appTokensByHash.size).toBe(0);
    expect(Object.isFrozen(empty.config)).toBe(true);

    const token = createAppToken();
    const config = {
      version: 2 as const,
      routes: { writing: { provider: 'openrouter', model: 'vendor/model', baseURL: 'https://api.example/v1', credentialAccount: 'primary' } },
      appTokens: { homo: { hash: hashAppToken(token), routes: ['writing'] } },
    };
    await writeWiseConfig(config, path);

    const snapshot = await loadWiseConfigSnapshot(path);
    expect(snapshot.config).toEqual(config);
    expect(Object.isFrozen(snapshot.config.routes.writing)).toBe(true);
    expect(Object.isFrozen(snapshot.config.appTokens.homo.routes)).toBe(true);
    expect(snapshot.stat).toEqual(await statWiseConfig(path));
    expect(snapshot.appTokensByHash.get(hashAppToken(token))).toBe('homo');
    expect(indexAppTokens(snapshot.config)).toEqual(snapshot.appTokensByHash);
    expect(sameWiseConfigStat(snapshot.stat, await statWiseConfig(path))).toBe(true);
    expect(hasAppToken(snapshot.config, token)).toBe(true);
    expect(appCanUseRoute(snapshot.config, token, 'writing')).toBe(true);
    expect(appRoutes(snapshot.config, token)).toEqual(['writing']);

    await utimes(path, new Date(1_700_000_000_000), new Date(1_700_000_000_000));
    expect(sameWiseConfigStat(snapshot.stat, await statWiseConfig(path))).toBe(false);
  });

  it('indexes duplicate digests deterministically and reloads replaced config', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'wise-config-'));
    directories.push(directory);
    const path = join(directory, 'gateway.json');
    const token = createAppToken();
    const digest = hashAppToken(token);
    const config = {
      version: 2 as const,
      routes: {
        a: { provider: 'openrouter', model: 'vendor/model', baseURL: 'https://api.example/v1', credentialAccount: 'primary' },
        b: { provider: 'openrouter', model: 'vendor/model', baseURL: 'https://api.example/v1', credentialAccount: 'primary' },
      },
      appTokens: {
        first: { hash: digest, routes: ['a'] },
        second: { hash: digest, routes: ['b'] },
      },
    };
    await writeWiseConfig(config, path);
    const snapshot = await loadWiseConfigSnapshot(path);
    expect(snapshot.appTokensByHash.get(digest)).toBe('first');
    expect(appCanUseRoute(snapshot.config, token, 'a')).toBe(true);
    expect(appCanUseRoute(snapshot.config, token, 'b')).toBe(false);

    const rotated = createAppToken();
    await writeWiseConfig({ ...config, appTokens: { first: { hash: hashAppToken(rotated), routes: ['b'] } } }, path);
    const reloaded = await loadWiseConfigSnapshot(path);
    expect(hasAppToken(reloaded.config, token)).toBe(false);
    expect(appCanUseRoute(reloaded.config, rotated, 'b')).toBe(true);
    expect(sameWiseConfigStat(snapshot.stat, reloaded.stat)).toBe(false);
  });

  it('fails closed on unreadable config paths without widening access', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'wise-config-'));
    directories.push(directory);
    await writeFile(join(directory, 'not-a-directory'), '{}');
    const path = join(directory, 'not-a-directory', 'gateway.json');
    await expect(statWiseConfig(path)).rejects.toBeInstanceOf(WiseConfigError);
    await expect(loadWiseConfigSnapshot(path)).rejects.toBeInstanceOf(WiseConfigError);
  });

  it('fsyncs the temp file and parent directory before rename', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'wise-config-'));
    directories.push(directory);
    const path = join(directory, 'gateway.json');
    const order = (globalThis as { __wiseWriteOrder: string[] }).__wiseWriteOrder;
    order.length = 0;

    await writeWiseConfig({ version: 2, routes: {}, appTokens: {} }, path);

    expect(order).toEqual(['sync:file', 'sync:dir', 'rename']);
    expect((await readWiseConfig(path)).version).toBe(2);
  });
});
