import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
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

  it('keeps key status working when one keyring lookup fails', async () => {
    await writeFile(configPath, JSON.stringify({
      version: 2,
      routes: {
        writing: { provider: 'openrouter', model: 'm', baseURL: 'https://api.example/v1', credentialAccount: 'primary' },
        drafting: { provider: 'anthropic', model: 'm', baseURL: 'https://api.example/v1', credentialAccount: 'default' },
      },
      appTokens: {},
    }));
    const credentials = {
      get: vi.fn<CredentialStore['get']>().mockImplementation(async (provider) => {
        if (provider === 'openrouter') throw new Error('keyring locked');
        return 'secret';
      }),
      set: vi.fn<CredentialStore['set']>(),
      delete: vi.fn<CredentialStore['delete']>(),
    } as CredentialStore;

    await cli(['key', 'status'], { credentials });
    expect(output.join('')).toContain('openrouter/primary: unavailable (keyring locked)\n');
    expect(output.join('')).toContain('anthropic/default: configured\n');
  });

  it('removes a stale LaunchAgent plist when launchctl fails during service install', async () => {
    const homeDir = join(directory, 'home');
    const launchAgents = join(homeDir, 'Library', 'LaunchAgents');
    await mkdir(launchAgents, { recursive: true });
    const plist = join(launchAgents, 'com.gi4nks.wise.gateway.plist');
    const spawn = vi.fn<typeof spawnSync>().mockImplementation((_command, args) => ({
      status: String(args?.[0]) === 'bootstrap' ? 1 : 0,
      stderr: String(args?.[0]) === 'bootstrap' ? 'Bootstrap failed: 5' : '',
      stdout: '',
      error: undefined,
    } as ReturnType<typeof spawnSync>));

    await expect(cli(['service', 'install'], { platform: 'darwin', homeDir, spawn }))
      .rejects.toThrow(/LaunchAgent could not start.*Bootstrap failed: 5/);
    await expect(stat(plist)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(spawn).toHaveBeenCalledWith('/bin/launchctl', expect.arrayContaining(['bootstrap']), expect.anything());
  });

  it('removes gateway logs and plist on service uninstall with mocked launchctl', async () => {
    const homeDir = join(directory, 'home');
    const launchAgents = join(homeDir, 'Library', 'LaunchAgents');
    const logs = join(homeDir, 'Library', 'Logs');
    await mkdir(launchAgents, { recursive: true });
    await mkdir(logs, { recursive: true });
    const plist = join(launchAgents, 'com.gi4nks.wise.gateway.plist');
    await writeFile(plist, '<plist/>');
    await writeFile(join(logs, 'wise-gateway.log'), 'out');
    await writeFile(join(logs, 'wise-gateway-error.log'), 'err');
    await writeFile(join(logs, 'unrelated.log'), 'keep');
    const spawn = vi.fn<typeof spawnSync>().mockReturnValue({
      status: 0, stderr: '', stdout: '', error: undefined,
    } as ReturnType<typeof spawnSync>);

    await cli(['service', 'uninstall'], { platform: 'darwin', homeDir, spawn });
    expect(spawn).toHaveBeenCalledWith('/bin/launchctl', expect.arrayContaining(['bootout']), expect.anything());
    await expect(stat(plist)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(join(logs, 'wise-gateway.log'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(join(logs, 'wise-gateway-error.log'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(join(logs, 'unrelated.log'), 'utf8')).toBe('keep');
  });

  it('closes hung connections after the shutdown drain deadline on SIGINT', async () => {
    const server = createServer((request, response) => {
      if (request.url === '/ready') {
        response.writeHead(200).end('ok');
        return;
      }
      // Deliberately leave the request open until closeAllConnections forces it shut.
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Server did not bind to a TCP port.');
    const origin = `http://127.0.0.1:${address.port}`;

    try {
      await cli(['gateway', 'start', '--host', '127.0.0.1'], {
        shutdownTimeoutMs: 30,
        startGateway: vi.fn(async () => server),
      });
      expect((await fetch(`${origin}/ready`)).status).toBe(200);
      const hanging = fetch(`${origin}/hang`).catch(() => undefined);
      const closed = once(server, 'close');
      process.emit('SIGINT');
      await closed;
      await hanging;
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
});
