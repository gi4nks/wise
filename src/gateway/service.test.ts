import { once } from 'node:events';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CredentialStore } from './credential-store.js';
import { createAppToken, hashAppToken, writeWiseConfig, type WiseGatewayConfig } from './config.js';
import { createWiseGatewayServer, startWiseGateway } from './service.js';

describe('Wise gateway service', () => {
  let server: ReturnType<typeof createWiseGatewayServer> | undefined;
  let configDir: string | undefined;
  let configPath: string;
  let tempFileSeq = 0;

  beforeEach(async () => {
    configDir = await mkdtemp(join(tmpdir(), 'wise-gateway-'));
    configPath = join(configDir, 'gateway.json');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    if (server?.listening) {
      server.close();
      server.closeAllConnections();
      await once(server, 'close');
    }
    server = undefined;
    if (configDir) await rm(configDir, { recursive: true, force: true });
    configDir = undefined;
  });

  const writingRoute = {
    provider: 'openrouter',
    model: 'vendor/model',
    baseURL: 'https://provider.test/v1',
    credentialAccount: 'primary',
  };

  function mockCredentials(): CredentialStore {
    return {
      get: vi.fn().mockResolvedValue('provider-secret'),
      set: vi.fn(),
      delete: vi.fn(),
    };
  }

  function mockUpstreamFetch() {
    return vi.fn<typeof fetch>().mockResolvedValue(new Response('data: [DONE]\n', {
      headers: { 'content-type': 'text/event-stream' },
    }));
  }

  async function writeConfig(config: WiseGatewayConfig): Promise<void> {
    await writeWiseConfig(config, configPath);
  }

  /** Atomically replaces the config so stat-based reload detection always sees a new inode. */
  async function writeRawConfig(raw: string): Promise<void> {
    const temp = join(configDir!, `gateway.test.${++tempFileSeq}.tmp`);
    await writeFile(temp, raw);
    await rename(temp, configPath);
  }

  async function listen(credentials: CredentialStore, upstreamFetch: typeof fetch): Promise<number> {
    server = createWiseGatewayServer({ configPath, credentials, fetch: upstreamFetch });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Server did not bind to a TCP port.');
    return address.port;
  }

  it('serves the OpenAI-compatible route with credentials fetched from the host store', async () => {
    const appToken = createAppToken();
    const config: WiseGatewayConfig = {
      version: 2,
      routes: { writing: writingRoute },
      appTokens: { homo: { hash: hashAppToken(appToken), routes: ['writing'] } },
    };
    await writeConfig(config);
    const credentials = mockCredentials();
    const upstreamFetch = mockUpstreamFetch();
    const port = await listen(credentials, upstreamFetch);

    const models = await fetch(`http://127.0.0.1:${port}/v1/models`, {
      headers: { authorization: `Bearer ${appToken}` },
    });
    expect(await models.json()).toMatchObject({ data: [{ id: 'writing', owned_by: 'wise' }] });

    const completion = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'writing', messages: [{ role: 'user', content: 'hello' }], stream: true }),
    });
    expect(completion.status).toBe(200);
    expect(await completion.text()).toContain('[DONE]');
    expect(credentials.get).toHaveBeenCalledWith('openrouter', 'primary');
    const [url, init] = upstreamFetch.mock.calls[0];
    expect(url).toBe('https://provider.test/v1/chat/completions');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer provider-secret');
    expect(JSON.parse(String(init?.body)).model).toBe('vendor/model');

    const rejected = await fetch(`http://127.0.0.1:${port}/v1/models`, {
      headers: { authorization: 'Bearer invalid' },
    });
    expect(rejected.status).toBe(401);
  });

  it('reloads config live for revoked tokens, removed routes, added routes and invalid JSON', async () => {
    const homoToken = createAppToken();
    const revokedToken = createAppToken();
    const addedToken = createAppToken();
    const draftingRoute = { ...writingRoute, model: 'vendor/draft' };
    const reasoningRoute = { ...writingRoute, model: 'vendor/reasoning' };
    const initialConfig: WiseGatewayConfig = {
      version: 2,
      routes: { writing: writingRoute, drafting: draftingRoute },
      appTokens: {
        homo: { hash: hashAppToken(homoToken), routes: ['writing', 'drafting'] },
        legacy: { hash: hashAppToken(revokedToken), routes: ['drafting'] },
      },
    };
    await writeConfig(initialConfig);
    const credentials = mockCredentials();
    const upstreamFetch = mockUpstreamFetch();
    const port = await listen(credentials, upstreamFetch);
    const base = `http://127.0.0.1:${port}`;

    const initialModels = await fetch(`${base}/v1/models`, {
      headers: { authorization: `Bearer ${homoToken}` },
    });
    expect(await initialModels.json()).toMatchObject({
      data: [{ id: 'writing', owned_by: 'wise' }, { id: 'drafting', owned_by: 'wise' }],
    });

    const updatedConfig: WiseGatewayConfig = {
      version: 2,
      routes: { writing: writingRoute, reasoning: reasoningRoute },
      appTokens: {
        homo: { hash: hashAppToken(homoToken), routes: ['writing'] },
        fresh: { hash: hashAppToken(addedToken), routes: ['reasoning'] },
      },
    };
    await writeConfig(updatedConfig);

    // Revoked app token must immediately lose access.
    const revoked = await fetch(`${base}/v1/models`, {
      headers: { authorization: `Bearer ${revokedToken}` },
    });
    expect(revoked.status).toBe(401);

    // Removed route must be rejected rather than forwarded upstream.
    const upstreamCallsBeforeRemoved = upstreamFetch.mock.calls.length;
    const removedRoute = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${homoToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'drafting', messages: [{ role: 'user', content: 'hello' }], stream: true }),
    });
    expect([403, 404]).toContain(removedRoute.status);
    expect(upstreamFetch.mock.calls.length).toBe(upstreamCallsBeforeRemoved);

    // Added route and app token become usable without restarting the server.
    const addedModels = await fetch(`${base}/v1/models`, {
      headers: { authorization: `Bearer ${addedToken}` },
    });
    expect(await addedModels.json()).toMatchObject({ data: [{ id: 'reasoning', owned_by: 'wise' }] });
    const addedCompletion = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${addedToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'reasoning', messages: [{ role: 'user', content: 'hello' }], stream: true }),
    });
    expect(addedCompletion.status).toBe(200);
    expect(await addedCompletion.text()).toContain('[DONE]');
    expect(JSON.parse(String(upstreamFetch.mock.calls.at(-1)?.[1]?.body)).model).toBe('vendor/reasoning');

    // Corrupt config fails closed: no token grants access and nothing is forwarded upstream.
    const upstreamCallsBeforeInvalid = upstreamFetch.mock.calls.length;
    await writeRawConfig('{ invalid json');
    const invalidModels = await fetch(`${base}/v1/models`, {
      headers: { authorization: `Bearer ${homoToken}` },
    });
    expect(invalidModels.status).toBe(503);
    const invalidCompletion = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${homoToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'writing', messages: [{ role: 'user', content: 'hello' }], stream: true }),
    });
    expect(invalidCompletion.status).toBe(503);
    expect(upstreamFetch.mock.calls.length).toBe(upstreamCallsBeforeInvalid);

    // A valid config restores service.
    await writeConfig(initialConfig);
    const recovered = await fetch(`${base}/v1/models`, {
      headers: { authorization: `Bearer ${homoToken}` },
    });
    expect(recovered.status).toBe(200);
    expect(await recovered.json()).toMatchObject({
      data: [{ id: 'writing', owned_by: 'wise' }, { id: 'drafting', owned_by: 'wise' }],
    });
  });

  it('returns local 503 without forwarding when the provider credential is missing', async () => {
    const appToken = createAppToken();
    await writeConfig({
      version: 2,
      routes: { writing: writingRoute },
      appTokens: { homo: { hash: hashAppToken(appToken), routes: ['writing'] } },
    });
    const credentials = mockCredentials();
    credentials.get.mockResolvedValue(null);
    const upstreamFetch = mockUpstreamFetch();
    const port = await listen(credentials, upstreamFetch);

    const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'writing', messages: [{ role: 'user', content: 'hello' }], stream: true }),
    });

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { message: 'Wise provider credential unavailable' } });
    expect(credentials.get).toHaveBeenCalledWith('openrouter', 'primary');
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it('returns local 503 without forwarding when the credential store throws', async () => {
    const appToken = createAppToken();
    await writeConfig({
      version: 2,
      routes: { writing: writingRoute },
      appTokens: { homo: { hash: hashAppToken(appToken), routes: ['writing'] } },
    });
    const credentials = mockCredentials();
    credentials.get.mockRejectedValue(new Error('keyring unavailable'));
    const upstreamFetch = mockUpstreamFetch();
    const port = await listen(credentials, upstreamFetch);

    const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'writing', messages: [{ role: 'user', content: 'hello' }], stream: true }),
    });

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { message: 'Wise credential store unavailable' } });
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it('allows keyless upstreams only when explicitly opted out with requiresCredential: false', async () => {
    const appToken = createAppToken();
    await writeConfig({
      version: 2,
      routes: {
        local: {
          ...writingRoute,
          provider: 'ollama',
          credentialAccount: '',
          requiresCredential: false,
        },
      },
      appTokens: { homo: { hash: hashAppToken(appToken), routes: ['local'] } },
    });
    const credentials = mockCredentials();
    const upstreamFetch = mockUpstreamFetch();
    const port = await listen(credentials, upstreamFetch);

    const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'local', messages: [{ role: 'user', content: 'hello' }], stream: true }),
    });

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('[DONE]');
    expect(credentials.get).not.toHaveBeenCalled();
    expect(upstreamFetch).toHaveBeenCalledOnce();
    expect(new Headers(upstreamFetch.mock.calls[0][1]?.headers).get('authorization')).toBeNull();
  });

  it('returns 413 for bodies exceeding 10 MiB without forwarding upstream', async () => {
    const appToken = createAppToken();
    await writeConfig({
      version: 2,
      routes: { writing: writingRoute },
      appTokens: { homo: { hash: hashAppToken(appToken), routes: ['writing'] } },
    });
    const credentials = mockCredentials();
    const upstreamFetch = mockUpstreamFetch();
    const port = await listen(credentials, upstreamFetch);

    const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'writing', messages: [{ role: 'user', content: 'x'.repeat(10 * 1024 * 1024 + 1) }] }),
    });

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: { message: 'Request body exceeds 10 MiB' } });
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it('enforces per-route egress policy from the live config', async () => {
    const appToken = createAppToken();
    await writeConfig({
      version: 2,
      routes: {
        metadata: { ...writingRoute, baseURL: 'https://169.254.169.254/v1', egress: { httpsOnly: true } },
        local: {
          ...writingRoute,
          provider: 'ollama',
          credentialAccount: '',
          requiresCredential: false,
          baseURL: 'http://127.0.0.1:11434/v1',
          egress: { allowLoopback: true },
        },
      },
      appTokens: { homo: { hash: hashAppToken(appToken), routes: ['metadata', 'local'] } },
    });
    const upstreamFetch = mockUpstreamFetch();
    const port = await listen(mockCredentials(), upstreamFetch);
    const base = `http://127.0.0.1:${port}`;
    const request = (model: string) => fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model, messages: [], stream: true }),
    });

    const blocked = await request('metadata');
    expect(blocked.status).toBe(403);
    expect(upstreamFetch).not.toHaveBeenCalled();

    const allowed = await request('local');
    expect(allowed.status).toBe(200);
    expect(await allowed.text()).toContain('[DONE]');
    expect(upstreamFetch).toHaveBeenCalledOnce();
  });

  it('cancels the upstream stream when the client aborts mid-response', async () => {
    const appToken = createAppToken();
    await writeConfig({
      version: 2,
      routes: { writing: writingRoute },
      appTokens: { homo: { hash: hashAppToken(appToken), routes: ['writing'] } },
    });
    let upstreamSignal: AbortSignal | undefined;
    const cancelUpstream = vi.fn();
    const encoder = new TextEncoder();
    const upstreamFetch = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      upstreamSignal = init?.signal ?? undefined;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('data: start\n\n'));
          upstreamSignal?.addEventListener('abort', () => {
            try {
              controller.enqueue(encoder.encode('data: late\n\n'));
            } catch {
              // Stream already closed.
            }
          }, { once: true });
        },
        cancel(reason) {
          cancelUpstream(reason);
        },
      });
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    });
    const port = await listen(mockCredentials(), upstreamFetch);
    const controller = new AbortController();

    const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'writing', messages: [], stream: true }),
      signal: controller.signal,
    });
    const reader = response.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('data: start');
    controller.abort();

    await vi.waitFor(() => expect(cancelUpstream).toHaveBeenCalled());
    expect(upstreamSignal?.aborted).toBe(true);
  });

  it('enforces a shutdown drain deadline for in-flight requests', async () => {
    const appToken = createAppToken();
    await writeConfig({
      version: 2,
      routes: { writing: writingRoute },
      appTokens: { homo: { hash: hashAppToken(appToken), routes: ['writing'] } },
    });
    let resolveUpstream: ((response: Response) => void) | undefined;
    const upstreamFetch = vi.fn<typeof fetch>().mockImplementation(() => new Promise<Response>((resolve) => {
      resolveUpstream = resolve;
    }));
    server = await startWiseGateway({
      host: '127.0.0.1',
      port: 0,
      configPath,
      credentials: mockCredentials(),
      fetch: upstreamFetch,
      shutdownTimeoutMs: 50,
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Server did not bind to a TCP port.');

    const pending = fetch(`http://127.0.0.1:${address.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'writing', messages: [], stream: true }),
    }).catch(() => undefined);
    await vi.waitFor(() => expect(upstreamFetch).toHaveBeenCalledOnce());

    const closed = once(server, 'close');
    process.emit('SIGINT');
    await closed;
    resolveUpstream?.(new Response('data: [DONE]\n', { headers: { 'content-type': 'text/event-stream' } }));
    await pending;
  });

  it('rejects invalid WISE_GATEWAY_HOST and WISE_GATEWAY_PORT environment values', async () => {
    vi.stubEnv('WISE_GATEWAY_HOST', 'bad host');
    await expect(startWiseGateway({ configPath, credentials: mockCredentials() }))
      .rejects.toThrow(/WISE_GATEWAY_HOST must be an IP address or simple hostname/);

    vi.stubEnv('WISE_GATEWAY_HOST', '127.0.0.1');
    vi.stubEnv('WISE_GATEWAY_PORT', '70000');
    await expect(startWiseGateway({ configPath, credentials: mockCredentials() }))
      .rejects.toThrow(/WISE_GATEWAY_PORT must be an integer between 1 and 65535/);

    vi.stubEnv('WISE_GATEWAY_PORT', 'abc');
    await expect(startWiseGateway({ configPath, credentials: mockCredentials() }))
      .rejects.toThrow(/WISE_GATEWAY_PORT must be an integer between 1 and 65535/);
  });

  it('accepts a 10 MiB body and returns 413 for one byte over the cap', async () => {
    const appToken = createAppToken();
    await writeConfig({
      version: 2,
      routes: { writing: writingRoute },
      appTokens: { homo: { hash: hashAppToken(appToken), routes: ['writing'] } },
    });
    const upstreamFetch = mockUpstreamFetch();
    const port = await listen(mockCredentials(), upstreamFetch);

    const cap = 10 * 1024 * 1024;
    const overhead = Buffer.byteLength(JSON.stringify({
      model: 'writing', messages: [{ role: 'user', content: '' }], stream: true,
    }));
    const atCap = JSON.stringify({
      model: 'writing',
      messages: [{ role: 'user', content: 'x'.repeat(cap - overhead) }],
      stream: true,
    });
    expect(Buffer.byteLength(atCap)).toBe(cap);

    const request = (body: string) => fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appToken}`, 'content-type': 'application/json' },
      body,
    });

    const allowed = await request(atCap);
    expect(allowed.status).toBe(200);
    expect(await allowed.text()).toContain('[DONE]');
    expect(upstreamFetch).toHaveBeenCalledOnce();

    const tooLarge = await request(`${atCap} `);
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toMatchObject({ error: { message: 'Request body exceeds 10 MiB' } });
    expect(upstreamFetch).toHaveBeenCalledOnce();
  });

  it('returns 404 for unknown paths and routes authorized by a token but absent from routes', async () => {
    const appToken = createAppToken();
    await writeConfig({
      version: 2,
      routes: { writing: writingRoute },
      appTokens: { homo: { hash: hashAppToken(appToken), routes: ['missing'] } },
    });
    const upstreamFetch = mockUpstreamFetch();
    const port = await listen(mockCredentials(), upstreamFetch);
    const base = `http://127.0.0.1:${port}`;

    const unknownPath = await fetch(`${base}/v1/other`, {
      headers: { authorization: `Bearer ${appToken}` },
    });
    expect(unknownPath.status).toBe(404);

    const unknownRoute = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'missing', messages: [], stream: true }),
    });
    expect(unknownRoute.status).toBe(404);
    expect(await unknownRoute.json()).toMatchObject({ error: { message: 'Unknown Wise route: missing' } });
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it('reloads the live config on SIGHUP and invalidates old tokens', async () => {
    const oldToken = createAppToken();
    const newToken = createAppToken();
    await writeConfig({
      version: 2,
      routes: { writing: writingRoute },
      appTokens: { homo: { hash: hashAppToken(oldToken), routes: ['writing'] } },
    });
    const upstreamFetch = mockUpstreamFetch();
    const port = await listen(mockCredentials(), upstreamFetch);
    const base = `http://127.0.0.1:${port}`;
    expect((await fetch(`${base}/v1/models`, { headers: { authorization: `Bearer ${oldToken}` } })).status).toBe(200);

    await writeFile(configPath, JSON.stringify({
      version: 2,
      routes: { writing: writingRoute },
      appTokens: { fresh: { hash: hashAppToken(newToken), routes: ['writing'] } },
    }));
    process.emit('SIGHUP');

    expect((await fetch(`${base}/v1/models`, { headers: { authorization: `Bearer ${oldToken}` } })).status).toBe(401);
    const fresh = await fetch(`${base}/v1/models`, { headers: { authorization: `Bearer ${newToken}` } });
    expect(fresh.status).toBe(200);
    expect(await fresh.json()).toMatchObject({ data: [{ id: 'writing', owned_by: 'wise' }] });
  });

  it('serves concurrent requests across tokens and routes without cross-talk', async () => {
    const writingToken = createAppToken();
    const draftingToken = createAppToken();
    const draftingRoute = { ...writingRoute, provider: 'anthropic', model: 'vendor/draft' };
    await writeConfig({
      version: 2,
      routes: { writing: writingRoute, drafting: draftingRoute },
      appTokens: {
        homo: { hash: hashAppToken(writingToken), routes: ['writing'] },
        scribe: { hash: hashAppToken(draftingToken), routes: ['drafting'] },
      },
    });
    const credentials: CredentialStore = {
      get: vi.fn(async (provider: string) => `${provider}-secret`),
      set: vi.fn(),
      delete: vi.fn(),
    };
    const upstreamFetch = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      return new Response(`data: ${body.model}\n\ndata: [DONE]\n`, {
        headers: { 'content-type': 'text/event-stream' },
      });
    });
    const port = await listen(credentials, upstreamFetch);
    const base = `http://127.0.0.1:${port}`;

    const requests = Array.from({ length: 8 }, (_, index) => {
      const drafting = index % 2 === 1;
      return {
        drafting,
        response: fetch(`${base}/v1/chat/completions`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${drafting ? draftingToken : writingToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ model: drafting ? 'drafting' : 'writing', messages: [], stream: true }),
        }),
      };
    });
    const responses = await Promise.all(requests.map((item) => item.response));
    for (const [index, response] of responses.entries()) {
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(text).toContain(requests[index].drafting ? 'data: vendor/draft' : 'data: vendor/model');
      expect(text).toContain('[DONE]');
    }
    expect(upstreamFetch).toHaveBeenCalledTimes(8);
    const authHeaders = upstreamFetch.mock.calls.map(([, init]) =>
      new Headers(init?.headers).get('authorization'),
    );
    expect(authHeaders.filter((header) => header === 'Bearer openrouter-secret')).toHaveLength(4);
    expect(authHeaders.filter((header) => header === 'Bearer anthropic-secret')).toHaveLength(4);
  });
});
