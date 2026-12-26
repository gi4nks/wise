import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  runCli,
  updateWiseConfig,
  WiseCliUsageError,
  withWiseConfigLock,
} from './cli.js';
import { createAppToken, hashAppToken, readWiseConfig, WiseConfigError } from './gateway/config.js';
import { createWiseGatewayServer } from './gateway/service.js';
import type { CredentialStore } from './gateway/credential-store.js';

describe('Wise CLI', () => {
  let directory: string;
  let configPath: string;
  const output: string[] = [];
  const write = (text: string) => { output.push(text); };

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'wise-cli-'));
    configPath = join(directory, 'gateway.json');
    output.length = 0;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(directory, { recursive: true, force: true });
  });

  function cli(argv: string[], overrides: Partial<Parameters<typeof runCli>[0]> = {}) {
    return runCli({ argv, configPath, write, env: {}, ...overrides });
  }

  it('rejects --target with a missing or invalid value with a clear usage error', async () => {
    const delegate = vi.fn(() => false);
    await expect(cli(['--target'], { delegate })).rejects.toBeInstanceOf(WiseCliUsageError);
    await expect(cli(['--target'], { delegate })).rejects.toThrow(/--target requires a value: local or aristotele/);
    await expect(cli(['--target', '--help'], { delegate })).rejects.toThrow(/--target requires a value/);
    await expect(cli(['--target', 'unknown', 'target'], { delegate })).rejects.toThrow(/Unknown target "unknown"/);
    expect(delegate).not.toHaveBeenCalled();
    await expect(cli(['unknown-command'])).rejects.toBeInstanceOf(WiseCliUsageError);
  });

  it('delegates to a valid target without forwarding --target in remote arguments', async () => {
    const delegate = vi.fn(() => true);
    await cli(['--target', 'aristotele', 'route', 'list'], { delegate });
    expect(delegate).toHaveBeenCalledWith('aristotele', ['route', 'list']);
  });

  it('mutates config through serialized read-modify-write and removes the lockfile', async () => {
    await cli(['route', 'set', 'writing', 'OpenRouter', 'vendor/model', 'https://api.example/v1', 'primary']);
    const token = await updateWiseConfig(configPath, (config) => {
      const created = createAppToken();
      config.appTokens.homo = { hash: hashAppToken(created), routes: ['writing'] };
      return created;
    });

    const config = await readWiseConfig(configPath);
    expect(config.routes.writing).toEqual({
      provider: 'openrouter',
      model: 'vendor/model',
      baseURL: 'https://api.example/v1',
      credentialAccount: 'primary',
    });
    expect(config.appTokens.homo).toEqual({ hash: hashAppToken(token), routes: ['writing'] });
    expect(await readFile(configPath, 'utf8')).not.toContain(token);
    expect((await stat(configPath)).mode & 0o777).toBe(0o600);
    await expect(stat(`${configPath}.lock`)).rejects.toMatchObject({ code: 'ENOENT' });

    await cli(['app-token', 'create', 'homo', 'writing']).catch((error: Error) => {
      expect(error.message).toMatch(/already exists/);
    });
    await cli(['app-token', 'revoke', 'homo']);
    await cli(['route', 'remove', 'writing']);
    expect(await readWiseConfig(configPath)).toEqual({ version: 2, routes: {}, appTokens: {} });
  });

  it('serializes concurrent config updates without losing writes', async () => {
    const commands = Array.from({ length: 8 }, (_, index) =>
      cli(['route', 'set', `route${index}`, 'openrouter', `model-${index}`, 'https://api.example/v1']),
    );
    await Promise.all(commands);
    const config = await readWiseConfig(configPath);
    expect(Object.keys(config.routes)).toHaveLength(8);
    for (let index = 0; index < 8; index += 1) {
      expect(config.routes[`route${index}`]?.model).toBe(`model-${index}`);
    }
  });

  it('waits for an external lockfile and reclaims stale locks', async () => {
    await cli(['route', 'set', 'writing', 'openrouter', 'vendor/model', 'https://api.example/v1']);
    await writeFile(`${configPath}.lock`, `${process.pid}\n`, { mode: 0o600 });

    let released = false;
    const waiting = withWiseConfigLock(configPath, async () => {
      expect(released).toBe(true);
      return 'acquired';
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    released = true;
    await rm(`${configPath}.lock`);
    await expect(waiting).resolves.toBe('acquired');

    await writeFile(`${configPath}.lock`, '999999\n', { mode: 0o600 });
    const oldDate = new Date(Date.now() - 60_000);
    await (await import('node:fs/promises')).utimes(`${configPath}.lock`, oldDate, oldDate);
    await expect(updateWiseConfig(configPath, (config) => {
      config.routes.stale = { provider: 'openrouter', model: 'm', baseURL: 'https://api.example/v1', credentialAccount: 'default' };
    })).resolves.toBeUndefined();
    expect((await readWiseConfig(configPath)).routes.stale).toBeDefined();
  });

  it('fails fast on malformed config and serves 503 (never 400) from the gateway', async () => {
    const token = createAppToken();
    await writeFile(configPath, JSON.stringify({
      version: 2,
      routes: { writing: { provider: 'openrouter', model: 'vendor/model', baseURL: 'https://api.example/v1', credentialAccount: 'default' } },
      appTokens: { homo: { hash: 'not-a-sha256', routes: ['writing'] } },
    }));
    await expect(cli(['route', 'set', 'other', 'openrouter', 'm', 'https://api.example/v1']))
      .rejects.toBeInstanceOf(WiseConfigError);
    const server = createWiseGatewayServer({
      configPath,
      credentials: { get: vi.fn<CredentialStore['get']>().mockResolvedValue('secret') } as CredentialStore,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Server did not bind to a TCP port.');
      const origin = `http://127.0.0.1:${address.port}`;
      const models = await fetch(`${origin}/v1/models`, { headers: { authorization: `Bearer ${token}` } });
      expect(models.status).toBe(503);
      const completion = await fetch(`${origin}/v1/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'writing', messages: [] }),
      });
      expect(completion.status).toBe(503);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
});
